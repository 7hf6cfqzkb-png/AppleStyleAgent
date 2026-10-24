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
from your_agent.service.session_manager import SessionManager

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


async def broadcast_ws_json(data: dict) -> None:
    """Send *data* to every connected WebSocket. Best-effort — a dead socket
    is dropped silently; it will be pruned on its own disconnect."""
    for ws in list(_ws_connections):
        try:
            await ws.send_json(data)
        except Exception:
            pass


def set_active_agent(session_id: str, agent: object | None) -> None:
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
        if process is not None and process.returncode is None:
            process.kill()
            logger.info("subprocess killed")
            return True
    except Exception:
        pass
    return False


def request_stop(session_id: str) -> None:
    _stop_flags[session_id] = True
    logger.info("stop requested session=%s", session_id)
    # Force-disconnect the active agent to interrupt blocking SDK calls.
    agent = _active_agents.pop(session_id, None)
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
    if _stop_flags.pop("__all__", False):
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
    """Discard any stale stop flag for *session_id* (and the broadcast ``__all__``).

    Stops are *meaningful* only when set during an active stream. If a stop
    arrived during a turn whose stream then raised (disconnect-induced) an
    exception, the lazy-pop ``is_stop_requested`` checks in ``_drain_stream``
    never ran, leaving the flag sitting in the dict. The next prompt would
    hit that stale flag on its first stream iteration, be wrongly classified
    as "user stopped", return empty, and silently invalidate the agent —
    exactly the "request 2 produces no response" symptom.

    Call this at the start of every new prompt to guarantee a clean slate.
    """
    _stop_flags.pop(session_id, None)
    _stop_flags.pop("__all__", None)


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
        """Create or update a session's metadata (id, title, model).
        Called by the desktop UI when a new chat is created locally, so the
        sidebar list survives reloads. Idempotent upsert."""
        await session_manager.upsert_session(body.id, body.title, body.model, body.workspace)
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
        """Serve a local file for preview in the secondary sidebar."""
        from pathlib import Path as _Path
        from fastapi.responses import HTMLResponse, PlainTextResponse

        p = _Path(path).resolve()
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
