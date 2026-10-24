from __future__ import annotations

import asyncio
import logging
import re
import time
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile

from your_agent.core.config import AgentConfig
from your_agent.paths import get_meipass, get_project_root
from your_agent.service.schemas import (
    ConfigPatchRequest,
    ConfigResponse,
    ModelItem,
    ModelListResponse,
    SessionDetailResponse,
    SessionListResponse,
    SessionUpsertRequest,
    SkillItem,
    SkillListResponse,
)
from your_agent.service.session_manager import SessionConflictError, SessionManager

logger = logging.getLogger(__name__)

# In-memory stop flags: session_id -> stop_requested
_stop_flags: dict[str, bool] = {}

# Reference to active agents per session for forceful disconnection on stop
_active_agents: dict[str, object] = {}

# All connected chat WebSockets, for cross-window fan-out (e.g. session_title,
# status). Each window/client opens its own /ws/chat connection; session-level
# events that must be visible everywhere are broadcast over this set.
_ws_connections: set = set()


def register_ws_connection(ws) -> None:
    _ws_connections.add(ws)


def unregister_ws_connection(ws) -> None:
    _ws_connections.discard(ws)


# Per-socket send budget for broadcast_ws_json. A client whose TCP receive
# window is full (backpressure) must never stall the fan-out for every other
# window: the fan-out also runs inside _run_stream's finally, so a hang here
# delays the `done` frame of the originating session too.
_WS_SEND_TIMEOUT = 2.0


async def broadcast_ws_json(data: dict) -> None:
    """Send *data* to every connected WebSocket. Best-effort — a dead socket
    is dropped silently; it will be pruned on its own disconnect.

    Each send is bounded by ``_WS_SEND_TIMEOUT``. A socket that blows the
    budget is discarded from the registry and the fan-out *continues* to the
    remaining sockets instead of blocking on the slow one."""
    for ws in list(_ws_connections):
        try:
            await asyncio.wait_for(ws.send_json(data), timeout=_WS_SEND_TIMEOUT)
        except asyncio.TimeoutError:
            logger.warning(
                "broadcast: dropping slow ws connection (no send within %.1fs)",
                _WS_SEND_TIMEOUT,
            )
            _ws_connections.discard(ws)
        except Exception:
            pass


def set_active_agent(session_id: str, agent: object | None = None) -> None:
    global _active_agents
    if agent is not None:
        _active_agents[session_id] = agent
        logger.info("set_active_agent=%s session=%s", "set", session_id)
    else:
        _active_agents.pop(session_id, None)
        logger.info("set_active_agent=clear session=%s", session_id)


def kill_agent_subprocess(agent: object | None) -> bool:
    """Force-kill the claude.exe subprocess owned by *agent*.

    Returns True if a process was killed, False otherwise.  Reused by
    request_stop and by app shutdown so orphaned claude.exe children
    don't survive an AgentGrap exit.
    """
    if agent is None:
        return False
    try:
        client = getattr(agent, "_client", None)
        transport = getattr(client, "_transport", None) if client else None
        process = getattr(transport, "_process", None) if transport else None
        if process is None:
            return False
        # Liveness check hardened: `returncode` is only refreshed when the
        # process object is reaped, so immediately after a kill it can still
        # read None and we would re-kill a corpse. Cross-check with poll()
        # when the transport exposes one; fall back to returncode alone when
        # it does not (anyio's Process has no poll()).
        alive = process.returncode is None
        if alive:
            poll = getattr(process, "poll", None)
            if callable(poll):
                try:
                    alive = poll() is None
                except Exception:
                    alive = process.returncode is None
        if alive:
            process.kill()
            logger.info("subprocess killed")
            return True
    except Exception:
        pass
    return False


def request_stop(session_id: str) -> None:
    _stop_flags[session_id] = True
    logger.info("stop requested session=%s", session_id)

    if session_id == "__all__":
        # 2.2 (P5): broadcast stop. The old code fell straight through to
        # `_active_agents.get("__all__", None)` below — a key that is *never*
        # inserted — so it hit the `agent is None: return` guard and killed
        # **nothing**. "Stop everything" could not interrupt a single blocking
        # SDK call; it only set a flag (and, being consumed by the first
        # reader, only one stream ever saw it — see `is_stop_requested`).
        #
        # 2.4 (P5) — the ``"__all__"`` flag's lifecycle, defined explicitly:
        # the broadcast flag is **scoped to this call**. We set it, fan the
        # stop out to every *currently active* session as that session's own
        # flag, kill their agents, then clear it again before returning. It is
        # therefore never left resident, so a later prompt can never start out
        # already-stopped (the "request 2 produces no response" failure mode
        # that `clear_stop_flag`'s docstring describes). The per-session flags
        # — not the global one — are what a stream actually polls, and they
        # are cleared by the normal `is_stop_requested` pop (when the stream
        # consumes it) or by `clear_stop_flag` at that session's next prompt.
        #
        # Rejected alternatives (deliberately, per §4-1):
        #   * clearing ``"__all__"`` inside `clear_stop_flag` — that *is*
        #     defect S-4: any session's new prompt would swallow a live
        #     broadcast while the other sessions kept running;
        #   * a ref-count / TTL — more shared mutable state on the hot path,
        #     and a TTL is time-based, hence flaky under load.
        #
        # `list(...)` snapshot: killing an agent tears down its transport,
        # which can re-enter the registry via `set_active_agent`; mutating
        # the dict mid-iteration would raise RuntimeError.
        targets = list(_active_agents.items())
        logger.info(
            "stop requested broadcast=__all__ active_agents=%d", len(targets)
        )
        for _sid, _agent in targets:
            # Per-session flag: the stream's own poll must still see "stopped"
            # after the global flag is cleared below — this is what makes the
            # abort a *clean* stop (no `error` frame) rather than a reported
            # exception when the kill makes the SDK call raise.
            _stop_flags[_sid] = True
            killed = kill_agent_subprocess(_agent)
            logger.info(
                "stop broadcast session=__all__ target=%s killed=%s", _sid, killed
            )
            if not killed:
                # Same fallback as the single-session path: slower, but still
                # correct when there is no subprocess to kill (e.g. a fake or
                # already-torn-down agent).
                try:
                    asyncio.ensure_future(_agent._client.disconnect())
                except Exception:
                    pass
        _stop_flags.pop("__all__", None)
        return

    # Force-disconnect the active agent to interrupt blocking SDK calls.
    # NB: `get`, not `pop`. The registry entry is the session's *ownership*
    # record, not a one-shot token — popping it made a second /stop for the
    # same session silently no-op (nothing left to kill) while the agent was
    # still running. Removal is now the job of the explicit cleanup paths:
    # set_active_agent(sid, None) on agent teardown, clear_active_agent() on
    # connection close / app shutdown.
    agent = _active_agents.get(session_id, None)
    if agent is None:
        return

    # Bypass the SDK's graceful close() escalation. SubprocessCLITransport.
    #close() waits up to 5s for the subprocess to exit on stdin EOF, then
    # 5s SIGTERM, then 5s SIGKILL — worst case ~15s before the stream
    # actually unblocks. When the subprocess is mid API call (e.g. waiting
    # on a slow model response) it won't honor stdin EOF for the full
    # grace window, so the user sees a 5-10s hang between clicking stop
    # and the next prompt being serviceable. We kill the process directly
    # — synchronous, immediate — and let the agent's __aexit__ handle
    # transport cleanup (which is a no-op once the process is gone).
    if not kill_agent_subprocess(agent):
        # Fall back to scheduling disconnect() — slower but still correct.
        try:
            asyncio.ensure_future(agent._client.disconnect())
        except Exception:
            pass


def is_stop_requested(session_id: str) -> bool:
    """Return True when *session_id*'s turn must abort.

    2.1 (P5): the broadcast ``"__all__"`` flag is read **non-destructively**
    (``get``, not ``pop``). The old ``pop`` let the *first* stream to poll
    consume the global stop, so with parallel sessions that one stream stopped
    and every other session kept running — "stop everything" stopped exactly
    one stream (and, per 2.2, killed nothing).

    This session's *own* flag is still consumed (``pop``): a stop belongs to
    the one turn it interrupts, and leaving it set would make the session's
    next prompt start out already-stopped.

    ``"__all__"`` is set and cleared solely by ``request_stop("__all__")``
    (2.2/2.4); no other code path may clear it — in particular NOT
    `clear_stop_flag`, which is called on every new prompt (defect S-4).
    """
    if _stop_flags.get("__all__", False):
        return True
    return _stop_flags.pop(session_id, False)


def clear_active_agent():
    """Kill and clear all active agents on app shutdown.

    Prevents orphaned claude.exe children surviving an AgentGrap exit.
    """
    global _active_agents
    for agent in list(_active_agents.values()):
        kill_agent_subprocess(agent)
    _active_agents.clear()


def clear_stop_flag(session_id: str) -> None:
    """Discard any stale stop flag owned by *session_id* — and only by it.

    2.3 (P5): this used to *also* pop the broadcast ``"__all__"`` flag. Since
    every new prompt calls this, any session starting a turn could swallow a
    live broadcast: the user clicks "stop all", some other session begins a
    prompt, and the global stop silently vanished while its streams kept
    running (defect S-4 — the same family as the consuming read in
    ``is_stop_requested``). The broadcast flag's *only* clearer is now
    ``request_stop("__all__")`` itself, which clears it before returning
    (see 2.2/2.4 there).

    A per-session clear is still required: stops are *meaningful* only when
    set during an active stream. If a stop arrived during a turn whose stream
    then raised (disconnect-induced) an exception, the lazy-pop
    ``is_stop_requested`` checks in ``_drain_stream`` never ran, leaving the
    flag sitting in the dict. The next prompt would hit that stale flag on
    its first stream iteration, be wrongly classified as "user stopped",
    return empty, and silently invalidate the agent — exactly the
    "request 2 produces no response" symptom.

    Call this at the start of every new prompt to guarantee a clean slate for
    *that* session.
    """
    _stop_flags.pop(session_id, None)


# ── /preview deny-list (SEC-2, part 2) ─────────────────────────────────────
# Containment (see preview_file's `_within_allowed_roots`) only stops reads
# *outside* the project root. It does NOT make the root itself safe to serve:
# the root also holds agent configuration and logs, and
# `.claude/settings.json` carried a live GitLab PAT that was readable over
# HTTP. These rules therefore deny a small, well-known set of sensitive paths
# that live *inside* the root.
#
# Pure by design (no filesystem access) so it can be exercised directly.
# Component names: the dot-names are agent config / VCS / cloud-credential
# dirs; "logs" is the agent's own log directory (its log files carry prompts,
# absolute paths and tool output). These apply to *every* path component and
# regardless of the file's extension.
_PREVIEW_DENIED_DIR_NAMES: frozenset[str] = frozenset(
    {".claude", ".git", ".ssh", ".aws", ".gnupg", "logs"}
)
_PREVIEW_DENIED_SUFFIXES: tuple[str, ...] = (".key", ".pem", ".p12", ".pfx")
_PREVIEW_DENIED_SUBSTRINGS: tuple[str, ...] = ("token", "secret")
# Markdown is exempt from the *name heuristics* (see `_is_preview_denied`) —
# but never from the component rules. `.txt` is deliberately **not** exempt:
# its "document" convention is much weaker than `.md`'s, and it is a common
# carrier for ad-hoc secret lists (``secrets.txt``, ``credentials.txt``,
# ``id_rsa.txt``), so exempting it would *widen* the surface relative to
# having no exemption at all. Keeping `.txt` inside the heuristics costs
# nothing in practice: ordinary names (``notes.txt``, ``requirements.txt``)
# simply never match them — only suspicious ones do.
_PREVIEW_DOC_SUFFIXES: tuple[str, ...] = (".md",)

# Kept distinct from the other two /preview refusals ("Preview restricted to
# the project directory", "Preview not supported for this file type") so a
# client — and a test — can tell which branch actually fired.
_PREVIEW_DENIED_DETAIL = "Preview denied for sensitive paths"


def _is_preview_denied(rel_path: str) -> bool:
    """Return True when *rel_path* names a sensitive file that ``/preview``
    must never serve.

    *rel_path* is a POSIX-style path **relative to the allowed root that
    contains it** (e.g. ``.claude/settings.json``, ``logs/agent.log``).

    Matching is **case-insensitive** — on Windows ``.CLAUDE/SETTINGS.JSON``
    resolves to the very same file — and is applied **to every path
    component**, not just the first, so ``a/.claude/b.json`` is caught too.

    Denied:

    * **component rules** (any component, whatever the file's extension):
      a component named ``.claude`` / ``.git`` / ``.ssh`` / ``.aws`` /
      ``.gnupg`` (agent config, VCS metadata, cloud / SSH credentials), or a
      component named ``logs``;
    * ``logs`` files: any basename ending in ``.log``;
    * **name heuristics**, applied to the basename *only when it is not
      Markdown* (``.md`` is exempt — see below; ``.txt`` is **not**):
      basenames that are ``.env`` or start with ``.env.`` / ``id_rsa`` /
      ``id_ed25519`` / ``credentials``, basenames ending ``.key`` / ``.pem`` /
      ``.p12`` / ``.pfx``, and basenames *containing* ``token`` or ``secret``.

    Everything else stays previewable — the preview feature serves the user's
    own project files (``docs/*.md``, ``desktop/src/**/*.tsx``,
    ``your_agent/**/*.py``, …), not agent configuration.
    """
    parts = [seg for seg in re.split(r"[\\/]+", rel_path) if seg and seg != "."]
    if not parts:
        return False
    lowered = [seg.lower() for seg in parts]

    # Component rules first: they are extension-agnostic, so a sensitive
    # directory protects everything under it (incl. ``.claude/README.md``).
    if any(seg in _PREVIEW_DENIED_DIR_NAMES for seg in lowered):
        return True

    name = lowered[-1]

    # The agent's own logs — caught by component (``logs/…``) or by extension
    # (``build.log``) wherever they live.
    if name.endswith(".log"):
        return True

    # Markdown is exempt from the *name heuristics* only. ``.md`` is not a
    # credential carrier in practice, and over-blocking it would defeat the
    # feature outright — this sidebar exists to show documents and code, and a
    # filename containing "token" (``tokenizer.md``) is a false positive. A
    # secret actually written into a ``.md`` is covered by the component rules
    # above and by the user's own hygiene, not by filename guessing.
    # ``.txt`` is deliberately NOT exempt (see `_PREVIEW_DOC_SUFFIXES`): it is
    # a common carrier for ad-hoc secret lists, while ordinary ``.txt`` names
    # never match the heuristics below.
    if name.endswith(_PREVIEW_DOC_SUFFIXES):
        return False

    if name == ".env" or name.startswith((".env.", "id_rsa", "id_ed25519", "credentials")):
        return True
    if name.endswith(_PREVIEW_DENIED_SUFFIXES):
        return True
    return any(sub in name for sub in _PREVIEW_DENIED_SUBSTRINGS)


def create_rest_router(
    session_manager: SessionManager,
    logs_dir: Path | None = None,
) -> APIRouter:
    router = APIRouter()

    def _parse_skill_frontmatter(md_path: Path) -> dict[str, str]:
        """Parse YAML frontmatter from a SKILL.md file. Returns {name, description}."""
        try:
            text = md_path.read_text(encoding="utf-8")
        except Exception:
            return {}
        if not text.startswith("---"):
            return {}
        end = text.find("---", 3)
        if end == -1:
            return {}
        result: dict[str, str] = {}
        for line in text[3:end].strip().split("\n"):
            line = line.strip()
            if ":" in line:
                key, _, val = line.partition(":")
                result[key.strip()] = val.strip()
        return result

    def _collect_skills() -> list[dict[str, str]]:
        """Scan skill directories and return [{name, description}]."""
        skills: list[dict[str, str]] = []
        seen: set[str] = set()
        for base in (Path(".claude") / "skills",):
            if not base.is_dir():
                continue
            for entry in sorted(base.iterdir()):
                if entry.is_symlink() or entry.suffix == ".lnk" or entry.suffix == ".zip":
                    continue
                if entry.is_dir():
                    md = entry / "SKILL.md"
                    if md.exists():
                        fm = _parse_skill_frontmatter(md)
                        name = fm.get("name", entry.name)
                        if name not in seen:
                            seen.add(name)
                            skills.append({
                                "name": name,
                                "description": fm.get("description", ""),
                            })
        return skills

    @router.get("/sessions", response_model=SessionListResponse)
    async def list_sessions():
        sessions = await session_manager.list_sessions()
        return SessionListResponse(sessions=sessions)

    @router.get("/sessions/{session_id}", response_model=SessionDetailResponse)
    async def get_session(session_id: str):
        detail = await session_manager.get_session(session_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Session not found")
        return detail

    @router.delete("/sessions/{session_id}")
    async def delete_session(session_id: str):
        """Soft-delete a session. The row stays in the DB (for audit / undo)
        but is excluded from GET /sessions. Messages are left in place."""
        await session_manager.soft_delete(session_id)
        # Also clear the SDK's on-disk context (.claude/projects/<id>.jsonl)
        # so deleting a chat truly removes its conversation history.
        await session_manager.delete_session_disk(session_id)
        return {"status": "ok", "id": session_id}

    @router.post("/sessions")
    async def upsert_session(body: SessionUpsertRequest):
        """Create or update a session's metadata (id, title, model, workspace).
        Called by the desktop UI when a new chat is created locally, so the
        sidebar list survives reloads. Idempotent upsert.

        Optimistic lock: when the client supplies ``expected_updated_at``, the
        write is applied only while the stored ``updated_at`` still matches it.
        A mismatch means a concurrent window changed the row first, which is
        reported as **409** so the client can re-read, retry once, and then fail
        loudly instead of silently clobbering the other window. Omitting the
        field keeps the previous unguarded behaviour (used by the create-new-
        local-session path)."""
        try:
            await session_manager.upsert_session(
                body.id,
                body.title,
                body.model,
                body.workspace,
                body.expected_updated_at,
            )
        except SessionConflictError as exc:
            # A version conflict is an expected outcome, not a server fault.
            # Only this exception is translated; anything else must propagate.
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "session_conflict",
                    "id": exc.session_id,
                    "expected_updated_at": exc.expected_updated_at,
                    "actual_updated_at": exc.actual_updated_at,
                },
            ) from exc
        return {"status": "ok", "id": body.id}

    # ── Workspaces (persisted to backend, shared across all clients) ──

    @router.get("/workspaces")
    async def list_workspaces():
        """Return the persisted workspace list. Shared across all clients
        (Tauri, VSCode, browser) regardless of origin."""
        workspaces = await session_manager.get_workspaces()
        return {"workspaces": workspaces}

    @router.put("/workspaces")
    async def save_workspaces(body: dict):
        """Persist the full workspace list. Called whenever the frontend
        adds or removes a workspace."""
        workspaces = body.get("workspaces", [])
        if isinstance(workspaces, list):
            await session_manager.set_workspaces(workspaces)
        return {"status": "ok"}

    @router.get("/token-stats")
    async def get_token_stats(session_id: str = ""):
        """Return token usage stats: last request, session total, daily/weekly/monthly."""
        stats = await session_manager.get_token_stats(session_id)
        return stats

    @router.post("/stop")
    async def stop_session_root(body: dict):
        """Stop the current streaming session. Called by the desktop UI."""
        session_id = body.get("session_id", "")
        if session_id:
            request_stop(session_id)
        else:
            # Broadcast stop to all sessions
            request_stop("__all__")
        return {"status": "stop_requested"}

    @router.get("/models", response_model=ModelListResponse)
    async def list_models():
        try:
            config = AgentConfig()
        except Exception:
            config = AgentConfig()
        model_id = config.anthropic_model or ""
        models: list[ModelItem] = []
        if model_id:
            models.append(ModelItem(id=model_id, name=model_id, available=True))
        return ModelListResponse(models=models, current=model_id)

    @router.get("/config", response_model=ConfigResponse)
    async def get_config():
        try:
            cfg = AgentConfig()
        except Exception:
            cfg = AgentConfig()
        return ConfigResponse(
            anthropic_api_key=(
                cfg.anthropic_api_key.get_secret_value()[-4:]
                if cfg.anthropic_api_key
                else None
            ),
            anthropic_base_url=cfg.anthropic_base_url,
            anthropic_model=cfg.anthropic_model,
            anthropic_fast_model=cfg.anthropic_fast_model,
            max_budget_usd=cfg.max_budget_usd,
            max_turns=cfg.max_turns,
            gitlab_enabled=cfg.gitlab_enabled,
            browser_enabled=cfg.browser_enabled,
            permission_mode=cfg.permission_mode,
            thinking_mode=cfg.thinking_mode,
            project_root=str(get_project_root()),
        )

    @router.patch("/config", response_model=ConfigResponse)
    async def patch_config(patch: ConfigPatchRequest):
        # Config is managed via env vars / .env file by Rust layer.
        # This endpoint is a pass-through for the frontend; actual
        # config writing is done via Tauri commands → Rust → filesystem.
        # For standalone dev (no Tauri), we return the patched values,
        # filling in current values for fields not present in the patch.
        return ConfigResponse(
            anthropic_model=patch.anthropic_model,
            max_budget_usd=patch.max_budget_usd,
            max_turns=patch.max_turns,
            gitlab_enabled=bool(patch.gitlab_enabled),
            browser_enabled=bool(patch.browser_enabled),
        )

    @router.get("/skills", response_model=SkillListResponse)
    async def list_skills():
        return SkillListResponse(skills=_collect_skills())

    @router.get("/tips")
    async def get_tips():
        """Return tips from tips.md (one per line, skip blank/headings)."""
        tips_path = get_project_root() / "tips.md"
        tips: list[str] = []
        if tips_path.exists():
            for line in tips_path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line and not line.startswith("#"):
                    tips.append(line)
        return {"tips": tips}

    @router.get("/diagnostics/logs-path")
    async def get_logs_path():
        """Return the absolute path to the logs directory so the frontend
        can hand it to a Tauri `open_path` command. Returns 503 if logging
        wasn't configured (e.g. startup failed before lifespan finished)."""
        if logs_dir is None:
            raise HTTPException(status_code=503, detail="logs not configured")
        return {"path": str(logs_dir)}

    @router.post("/upload")
    async def upload_file(file: UploadFile = File(...)):
        """Accept any file and persist it under <project_root>/.uploads/.

        Returns the absolute saved path so the chat can reference it in the
        prompt (the agent reads text-based files with its Read tool). Any
        format is accepted; the name is sanitized to avoid path traversal."""
        uploads = get_project_root() / ".uploads"
        uploads.mkdir(parents=True, exist_ok=True)

        raw_name = Path(file.filename or "upload").name  # strip any dir parts
        safe = re.sub(r"[^\w.\-]+", "_", raw_name)[:80] or "upload"
        dest = uploads / f"{int(time.time() * 1000)}_{safe}"

        data = await file.read()
        dest.write_bytes(data)
        logger.info("Uploaded file %s -> %s (%d bytes)", raw_name, dest, len(data))
        return {"path": str(dest), "name": raw_name, "size": len(data)}

    @router.get("/presets")
    async def get_presets():
        """Return the provider presets list. Reads from a user-editable JSON
        file next to the exe (``presets/providerPresets.json``). On first
        launch the built-in copy is seeded there so the user can edit it.

        A corrupt user file is NEVER overwritten — we fall back to the
        built-in presets and leave the user's file intact so they can fix
        their edit (same policy as ``_load_user_mcp_servers``)."""
        import json as _json

        presets_dir = get_project_root() / "presets"
        user_file = presets_dir / "providerPresets.json"
        if user_file.exists():
            try:
                return _json.loads(user_file.read_text(encoding="utf-8"))
            except Exception as e:
                logger.warning(
                    "Invalid providerPresets.json (%s) — using built-in, file left intact", e
                )

        # Seed the built-in copy only when the user file is absent (first
        # launch). Never overwrite an existing file.
        builtin = get_meipass() or get_project_root()
        builtin_file = builtin / "presets" / "providerPresets.json"
        if builtin_file.exists():
            try:
                data = _json.loads(builtin_file.read_text(encoding="utf-8"))
                if not user_file.exists():
                    presets_dir.mkdir(parents=True, exist_ok=True)
                    user_file.write_text(_json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
                return data
            except Exception as e:
                logger.warning("Invalid built-in providerPresets.json (%s)", e)
        return []

    @router.get("/preview")
    async def preview_file(path: str = ""):
        """Serve a local file for preview in the secondary sidebar.

        SEC-2: reads are confined to the engineering root / install root. The
        extension whitelist alone was not a boundary — it happily served
        anything with a code-ish suffix, so ``path`` could exfiltrate
        ``.claude/settings.json``, ``presets/providerPresets.json``,
        ``logs/agent.log``, or files outside the project entirely
        (``C:/Windows/win.ini``). ``resolve()`` also neutralises symlink and
        ``..`` escapes before the containment test.

        SEC-2 (part 2): containment is NOT confidentiality. The project root
        itself holds agent configuration and logs, so "inside the root" was
        never a safety argument — ``.claude/settings.json`` was still served
        (200) and carried live credentials. ``_is_preview_denied`` therefore
        refuses a small set of known-sensitive relative paths *inside* the
        root. It runs **after** the containment test (so the two refusals stay
        distinguishable and an out-of-root path still reads as "restricted")
        and **before** the existence test (so a sensitive 404 never leaks)."""
        from pathlib import Path as _Path
        from fastapi.responses import HTMLResponse, PlainTextResponse

        p = _Path(path).resolve()
        allowed_roots: list[Path] = [get_project_root().resolve()]
        meipass = get_meipass()  # None in dev mode — tolerated
        if meipass is not None:
            allowed_roots.append(Path(meipass).resolve())

        def _within_allowed_roots(target: Path) -> bool:
            for root in allowed_roots:
                try:
                    target.relative_to(root)  # case-insensitive on win32
                    return True
                except ValueError:
                    continue
            return False

        if not _within_allowed_roots(p):
            raise HTTPException(
                status_code=403, detail="Preview restricted to the project directory"
            )
        # Deny-list *after* containment and *before* existence: the relative
        # path is only meaningful once a root matched, and a sensitive path must
        # be refused identically whether or not it happens to exist.
        rel_posix = ""
        for root in allowed_roots:
            try:
                rel_posix = p.relative_to(root).as_posix()
                break
            except ValueError:
                continue
        if _is_preview_denied(rel_posix):
            raise HTTPException(status_code=403, detail=_PREVIEW_DENIED_DETAIL)
        if not p.exists():
            raise HTTPException(status_code=404, detail="File not found")
        suf = p.suffix.lower()
        if suf in (".html", ".htm"):
            return HTMLResponse(p.read_text(encoding="utf-8"))
        if suf in (".txt", ".md", ".json", ".xml", ".svg", ".csv", ".log",
                    ".py", ".js", ".ts", ".tsx", ".jsx", ".css", ".java",
                    ".c", ".cpp", ".h", ".hpp"):
            return PlainTextResponse(p.read_text(encoding="utf-8"))
        raise HTTPException(status_code=403, detail="Preview not supported for this file type")

    return router
