from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
from pathlib import Path

from claude_agent_sdk.types import (
    AssistantMessage,
    ResultMessage,
    ServerToolResultBlock,
    ServerToolUseBlock,
    StreamEvent,
    SystemMessage,
    TextBlock,
    ThinkingBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)
from pydantic import SecretStr
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from your_agent.core.agent import Agent, AgentError, BudgetExhaustedError
from your_agent.core.config import AgentConfig
from your_agent.core.turn_runtime import TurnState, turn_runtimes
from your_agent.tools.registry import auto_select_model
from your_agent.service.models_router import (
    broadcast_ws_json,
    clear_stop_flag,
    is_stop_requested,
    register_ws_connection,
    request_stop,
    set_active_agent,
    unregister_ws_connection,
)
from your_agent.service.schemas import StreamMessage
from your_agent.service.session_manager import SessionManager

logger = logging.getLogger(__name__)

# Handles for in-flight auto-title tasks, keyed by session_id. Deliberately
# module-level (not per-connection): two windows racing on the *same*
# session's first message would otherwise each spawn a summarizer and the two
# would fight over the same title row. Entries are dropped when the task
# finishes so the table can't grow without bound.
_title_tasks: dict[str, "asyncio.Task"] = {}

# Type alias for any SDK message the stream can produce
SdkMessage = (
    AssistantMessage | ResultMessage | StreamEvent | SystemMessage | UserMessage
)

# Pattern to detect [QUESTIONS] ... [/QUESTIONS] JSON blocks in assistant text
QUESTIONS_RE = re.compile(
    r'\[QUESTIONS\]\s*(.*?)\s*\[/QUESTIONS\]', re.DOTALL
)

# ── Reasoning (thinking) delivery budget ───────────────────────────────
# Production data: 723 thinking rows / 1.26 M chars / one row per block. Each
# block was an INSERT + UPDATE sessions + COMMIT (1,446 transactions) and a
# WebSocket frame. Reasoning is now coalesced on the wire every 100 ms and
# written to the database as ONE row per turn.
REASONING_FLUSH_SECS = 0.1
REASONING_PREVIEW_CHARS = 200
# Aggregate row cap. Beyond this, keep the head and the (larger) tail and
# record the real size in the frame meta.
THINKING_ROW_LIMIT = 64_000
THINKING_ROW_HEAD_CHARS = 2_000


def _thinking_row_content(chunks: list[str]) -> str:
    """Serialise one turn's reasoning into a single message row.

    The stored ``text`` is capped so a runaway reasoning stream cannot bloat
    the row (production maximum before this change: 45,138 chars in one
    block).  ``chars`` always carries the true size, so the UI can say how
    much was elided instead of silently lying about the length.
    """
    text = "".join(chunks)
    total = len(text)
    if total > THINKING_ROW_LIMIT:
        head = text[:THINKING_ROW_HEAD_CHARS]
        tail = text[-(THINKING_ROW_LIMIT - THINKING_ROW_HEAD_CHARS):]
        omitted = total - THINKING_ROW_LIMIT
        body = f"{head}\n\n[... {omitted} chars elided ...]\n\n{tail}"
    else:
        body = text
    return json.dumps(
        {"type": "thinking", "text": body, "chars": total},
        ensure_ascii=False,
    )


def _block_content_to_text(block) -> str:
    """Extract text content from an SDK content block."""
    if hasattr(block, "text"):
        return block.text or ""
    if hasattr(block, "thinking"):
        return block.thinking or ""
    if hasattr(block, "content"):
        c = block.content
        if isinstance(c, str):
            return c
        if isinstance(c, list):
            return "\n".join(str(item) for item in c)
        return str(c) if c else ""
    return ""


def _is_agent_alive(agent) -> bool:
    """Return True if the agent's claude.exe subprocess is still alive.

    When request_stop kills the subprocess but the background
    _run_stream hasn't cleaned up the local agent variable yet,
    this prevents reusing a dead agent (which would crash with
    'Cannot write to terminated process').
    """
    try:
        client = getattr(agent, "_client", None)
        transport = getattr(client, "_transport", None) if client else None
        process = getattr(transport, "_process", None) if transport else None
        return process is not None and process.returncode is None
    except Exception:
        return True  # can't tell — assume alive, let SDK handle errors


def _cred_sig(config: AgentConfig) -> tuple:
    """Return a compact credential signature used to detect api_key / base_url /
    auth_token changes that require rebuilding an agent (model is deliberately
    NOT included — a model change is hot-switched via the existing set_model
    path, whereas a credential change can only be honored by a rebuild).
    Secrets are hashed so raw keys never linger in the agent-creds dict."""
    def _digest(v: str | None) -> str:
        return hashlib.sha256(v.encode("utf-8")).hexdigest()[:16] if v else ""

    return (
        (config.anthropic_base_url or "").rstrip("/"),
        _digest(
            config.anthropic_api_key.get_secret_value()
            if config.anthropic_api_key
            else None
        ),
        _digest(
            config.anthropic_auth_token.get_secret_value()
            if config.anthropic_auth_token
            else None
        ),
    )


def _parse_questions_json(text: str) -> list[dict] | None:
    """Extract a [QUESTIONS] JSON array from text.

    Returns a list of question dicts (each with ``question``, ``options``,
    ``multi_select`` keys), or ``None`` if parsing fails.
    """
    m = QUESTIONS_RE.search(text)
    if not m:
        return None
    body = m.group(1).strip()
    # Strip markdown code fences if present
    body = re.sub(r'^```(?:json)?\s*\n?', '', body)
    body = re.sub(r'\n?\s*```$', '', body)
    body = body.strip()

    # Try multiple parsing strategies (models sometimes produce imperfect JSON)
    data = None
    strategies = [
        ("direct", lambda s: json.loads(s)),
        ("fix_trailing", lambda s: json.loads(re.sub(r',\s*([}\]])', r'\1', s))),
    ]
    for name, strategy in strategies:
        try:
            data = strategy(body)
            if name != "direct":
                logger.info("Parsed [QUESTIONS] JSON via %s strategy", name)
            break
        except (json.JSONDecodeError, ValueError):
            continue

    if data is None:
        logger.warning(
            "Failed to parse [QUESTIONS] JSON (len=%d): %.300s", len(body), body
        )
        return None
    if not isinstance(data, list):
        logger.warning("[QUESTIONS] JSON is not a list: %s", type(data).__name__)
        return None

    questions = []
    for item in data:
        if not isinstance(item, dict):
            continue
        q = item.get("question", "")
        opts = item.get("options", [])
        if not q or not opts:
            continue
        questions.append({
            "question": str(q),
            "options": list(opts),
            "multi_select": bool(item.get("multi_select", False)),
        })
    return questions


def _strip_questions_markers(text: str) -> str:
    """Remove [QUESTIONS] blocks from text, returning clean text for display."""
    return QUESTIONS_RE.sub("", text).strip()


def format_sdk_message(msg: SdkMessage) -> StreamMessage | None:
    """Convert an SDK stream message to our UI protocol StreamMessage.

    Pure function — no side effects, no async, no I/O.

    For AssistantMessage with multiple content blocks, this processes
    the *first* unconsumed block each call (tracked via _consumed_index
    attached to the message object). Call repeatedly until it returns None.
    """
    # Track consumption state on the AssistantMessage instance
    if isinstance(msg, AssistantMessage):
        idx = getattr(msg, "_consumed_index", 0)
        if idx >= len(msg.content):
            return None
        block = msg.content[idx]
        msg._consumed_index = idx + 1

        if isinstance(block, ThinkingBlock):
            return StreamMessage(type="thinking", text=_block_content_to_text(block))

        if isinstance(block, (ToolUseBlock, ServerToolUseBlock)):
            return StreamMessage(
                type="tool_call",
                tool=getattr(block, "name", "unknown"),
                input=getattr(block, "input", None),
                tool_use_id=getattr(block, "id", None),
            )

        if isinstance(block, (ToolResultBlock, ServerToolResultBlock)):
            return StreamMessage(
                type="tool_result",
                tool=None,
                output=_block_content_to_text(block),
                tool_use_id=getattr(block, "tool_use_id", None),
            )

        if isinstance(block, TextBlock):
            return StreamMessage(type="assistant", text=_block_content_to_text(block))

        # Unknown block type — skip
        return format_sdk_message(msg)

    if isinstance(msg, ResultMessage):
        if msg.is_error:
            return StreamMessage(
                type="error",
                message=msg.result or msg.subtype,
                cost_usd=msg.total_cost_usd,
            )
        # Non-error results don't need forwarding
        return None

    # SystemMessage, UserMessage, StreamEvent — not surfaced to UI
    return None


def _generate_session_id() -> str:
    import uuid

    return f"sess_{uuid.uuid4().hex[:12]}"


def _summarize_title_sync(cfg: AgentConfig, prompt: str) -> str:
    """Ask the (fast) model for a short chat title for the first message.

    Blocking HTTP call — run via asyncio.to_thread. Returns '' when no
    API creds are configured or the call fails (caller falls back to a
    truncated prefix). Uses the same config (base_url/token/model) the
    turn itself uses, so the per-profile credentials apply."""
    import urllib.request

    try:
        base = (cfg.anthropic_base_url or "").rstrip("/")
        token = None
        if cfg.anthropic_auth_token:
            token = cfg.anthropic_auth_token.get_secret_value()
        elif cfg.anthropic_api_key:
            token = cfg.anthropic_api_key.get_secret_value()
        model = cfg.anthropic_fast_model or cfg.anthropic_model
        if not base or not token or not model:
            return ""
        body = json.dumps({
            "model": model,
            "max_tokens": 60,
            "messages": [{
                "role": "user",
                "content": (
                    "用不超过12个字把下面这条用户消息总结成一个聊天标题，"
                    "只输出标题文本本身，不要引号、不要解释：\n"
                    + prompt[:300]
                ),
            }],
        }).encode("utf-8")
        req = urllib.request.Request(
            f"{base}/v1/messages",
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json; charset=utf-8",
                "Authorization": f"Bearer {token}",
                "anthropic-version": "2023-06-01",
            },
        )
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.loads(r.read())
        text = (data.get("content") or [{}])[0].get("text", "").strip()
        # Strip wrapping quotes / whitespace the model may add.
        return text.strip("\"'“”‘’ \n")[:40]
    except Exception as e:
        logger.warning("Title summarization failed, will use prefix: %s", e)
        return ""


async def _auto_title(session_manager, websocket, session_id: str, prompt: str, cfg: AgentConfig) -> None:
    """Summarize the first user message into a chat title, persist it, and tell
    the frontend so the sidebar updates live. Falls back to a truncated
    prefix when the LLM call fails. Best-effort — never breaks the turn."""
    try:
        title = await asyncio.to_thread(_summarize_title_sync, cfg, prompt)
        if not title:
            # Fallback: first ~20 chars of the prompt as the title.
            title = prompt.strip().replace("\n", " ")[:20] or "New Chat"
        await session_manager.rename(session_id, title)
        logger.info("Auto-titled session %s -> %s", session_id, title)
        try:
            # Broadcast so every connected window updates its sidebar live,
            # not just the window that originated the session.
            await broadcast_ws_json(
                {"type": "session_title", "session_id": session_id, "title": title}
            )
        except Exception:
            pass  # client(s) may have disconnected; title is already persisted
    except Exception:
        logger.exception("Auto-title task failed for session %s", session_id)


def create_ws_router(session_manager: SessionManager) -> APIRouter:
    """Create the WebSocket router with SessionManager injected."""

    router = APIRouter()

    @router.websocket("/ws/chat")
    async def ws_chat(websocket: WebSocket):
        await websocket.accept()
        register_ws_connection(websocket)
        session_id = None
        agents: dict[str, Agent] = {}          # session_id → agent (parallel sessions)
        agent_models: dict[str, str] = {}      # session_id → model
        agent_creds: dict[str, tuple] = {}     # session_id → credential signature
        # auto mode: model chosen once per session (first message) so the
        # multi-turn context stays on one model / one agent.
        session_auto_model: dict[str, str] = {}
        # Context-pressure warnings to inject into next prompt
        _session_warnings: dict[str, str] = {}
        # Track active streams for same-session serialization
        # Turns claimed by *this* connection, keyed by session. The authoritative
        # busy state lives in the process-wide ``turn_runtimes`` registry (a
        # session is busy regardless of which connection asked); this table only
        # records ownership so a disconnect releases exactly the turns it
        # created and never another connection's.
        _owned_turns: dict[str, TurnState] = {}
        # Pending ask_user waiters, keyed by session_id. This connection has
        # exactly ONE socket reader — the ``async for ... iter_json()`` in the
        # main loop below. The question path used to spin up a SECOND reader
        # (its own direct socket wait) on the same ASGI receive queue; the
        # long-lived main loop always won the race, so the user's answer was
        # consumed by the loop and the asker timed out (prod: 5 asked / 0
        # answered). The loop now routes ``ask_user_response`` frames into the
        # session's queue and the asker awaits that queue instead.
        _ask_queues: dict[str, asyncio.Queue] = {}

        def _wake_ask_waiters(session_id: str | None = None) -> None:
            """Push a ``None`` sentinel so a pending ask_user waiter returns
            immediately instead of hanging until its 300 s deadline.

            Called when the turn is aborted (WS ``stop``) and when the
            connection tears down — the two cases where the answer will never
            arrive. Passing no session_id wakes every waiter on this connection.
            """
            if session_id is None:
                for _q in list(_ask_queues.values()):
                    _q.put_nowait(None)
            else:
                _q = _ask_queues.get(session_id)
                if _q is not None:
                    _q.put_nowait(None)

        async def _send_ask_user_and_wait(parsed: dict, session_id: str,
                                          turn_id: int | None = None) -> dict | None:
            """Send ask_user to client and wait for response. Returns selected answers or None.

            The answer is delivered by the main loop's ``ask_user_response``
            branch; this coroutine never reads the socket itself. The 1 s wait
            timeout keeps ``is_stop_requested`` polling; a WS ``stop`` / a
            ``None`` sentinel both wake the waiter early and return ``None``.
            """
            queue: asyncio.Queue = asyncio.Queue()
            _ask_queues[session_id] = queue
            logger.info("ASK_USER sent: question=%r options=%d multi=%s",
                        parsed.get("question"), len(parsed.get("options", [])),
                        parsed.get("multi_select"))
            try:
                await websocket.send_json({
                    "type": "ask_user",
                    "session_id": session_id,
                    "turn_id": turn_id,
                    "question": parsed["question"],
                    "options": parsed["options"],
                    "multi_select": parsed.get("multi_select", False),
                })
                deadline = time.monotonic() + 300.0
                while time.monotonic() < deadline:
                    try:
                        resp = await asyncio.wait_for(queue.get(), timeout=1.0)
                    except asyncio.TimeoutError:
                        if is_stop_requested(session_id):
                            logger.info("ASK_USER: stop requested while waiting for response")
                            return None
                        continue
                    if resp is None:
                        # Sentinel from _wake_ask_waiters: the turn was
                        # aborted or the connection died — no answer is coming.
                        logger.info("ASK_USER: waiter woken with no answer (session %s)", session_id)
                        return None
                    if resp.get("type") == "ask_user_response":
                        selected = resp.get("selected", [])
                        logger.info("ASK_USER response: selected=%s", selected)
                        return resp
                    if resp.get("type") == "stop":
                        logger.info("ASK_USER: stop received while waiting for response")
                        return None
                    logger.warning("ASK_USER: unexpected message type=%s", resp.get("type"))
                    return None
                logger.warning("ASK_USER: timed out waiting for response")
                return None
            finally:
                # Drop the registration only if it is still ours — a later
                # turn on the same session may already have replaced it.
                if _ask_queues.get(session_id) is queue:
                    _ask_queues.pop(session_id, None)

        async def _drain_stream(agent: Agent, prompt: str, session_id: str,
                                turn: dict | None = None,
                                state: TurnState | None = None,
                                include_reasoning: bool = False
                                ) -> tuple[str, bool]:
            """Stream *prompt* through *agent* to completion.

            Forwards every message to the WebSocket client and persists to the
            session store.  [QUESTIONS] blocks are stripped from what the user
            sees but the raw text is accumulated in the return value.

            ``turn`` is the per-turn bookkeeping dict owned by ``_run_stream``
            (see 2.8): an ``error`` frame emitted here is terminal, so the
            caller must not also emit a ``done`` for the same turn.

            Reasoning (``thinking``) is *not* a chat row any more.  Blocks are
            accumulated in ``state.thinking_chunks`` and persisted once, as a
            single row, when the turn ends (``_run_stream``).  On the wire
            they are coalesced: at most one ``reasoning_delta`` every
            ``REASONING_FLUSH_SECS``.  The frame carries the full text only
            when the client opted in via ``include_reasoning``; otherwise the
            client gets ``chars`` plus a short ``preview``.

            Returns ``(accumulated_text, was_stopped)``.
            """
            full_text = ""
            turn_id = state.turn_id if state is not None else None
            # Owned by the turn, so the aggregate row covers every segment
            # ([QUESTIONS] continuations included) and survives this frame's
            # cancellation.
            thinking_chunks = state.thinking_chunks if state is not None else []
            thinking_chars = sum(len(c) for c in thinking_chunks)
            pending_delta: list[str] = []
            last_flush = 0.0

            async def _flush_reasoning(force: bool = False) -> None:
                """Send accumulated reasoning, throttled to one frame/100 ms."""
                nonlocal pending_delta, last_flush
                if not pending_delta:
                    return
                now = time.monotonic()
                if not force and now - last_flush < REASONING_FLUSH_SECS:
                    return
                delta = "".join(pending_delta)
                pending_delta = []
                last_flush = now
                try:
                    await websocket.send_json(
                        StreamMessage(
                            type="reasoning_delta",
                            session_id=session_id,
                            turn_id=turn_id,
                            text=delta if include_reasoning else None,
                            chars=thinking_chars,
                            preview=delta[-REASONING_PREVIEW_CHARS:],
                        ).model_dump(exclude_none=True)
                    )
                except Exception:
                    # A dropped delta must not abort the turn: the aggregate
                    # row is written from `thinking_chunks` regardless.
                    logger.debug(
                        "reasoning_delta send failed (session %s)", session_id,
                        exc_info=True,
                    )

            async for sdk_msg in agent.stream(prompt, state=state):
                if is_stop_requested(session_id):
                    await _flush_reasoning(force=True)
                    return full_text, True
                # Capture token usage from ResultMessage for stats
                if isinstance(sdk_msg, ResultMessage) and sdk_msg.usage:
                    try:
                        u = sdk_msg.usage
                        # ResultMessage exposes NO per-message model field —
                        # the SDK reports per-model totals in `model_usage`, a
                        # {model_id: ModelUsage} map. The previous code read a
                        # non-existent attribute through a getattr default,
                        # which silently swallowed the miss into "" for every
                        # row (DB: 0/251 non-empty), so take the ids from the
                        # keys instead.
                        model_usage = getattr(sdk_msg, "model_usage", None)
                        model = (
                            ", ".join(str(k) for k in model_usage.keys() if k)
                            if model_usage
                            else ""
                        )
                        if not model:
                            logger.warning(
                                "No model_usage on ResultMessage (session %s) — "
                                "token_usage.model recorded blank",
                                session_id,
                            )
                        await session_manager.save_token_usage(
                            session_id,
                            input_tokens=u.get("input_tokens", 0),
                            output_tokens=u.get("output_tokens", 0),
                            cache_read_tokens=u.get("cache_read_input_tokens", 0),
                            cache_write_tokens=u.get("cache_creation_input_tokens", 0),
                            model=model,
                        )
                        # Send live token usage to frontend
                        stats = await session_manager.get_token_stats(session_id)
                        await websocket.send_json(
                            StreamMessage(
                                type="token_usage",
                                session_id=session_id,
                                turn_id=turn_id,
                                text=json.dumps(stats),
                            ).model_dump(exclude_none=True)
                        )
                    except Exception:
                        logger.exception("Failed to save token usage")
                    # Capture Claude Code session ID for session resume.
                    # ResultMessage.uuid is the API response UUID — NOT the
                    # conversation UUID.  ResultMessage.session_id is the
                    # Claude Code session UUID, which is what --resume needs.
                    if sdk_msg.session_id:
                        try:
                            await session_manager.set_resume_uuid(session_id, sdk_msg.session_id)
                        except Exception:
                            logger.exception("Failed to save resume uuid")
                while True:
                    ui_msg = format_sdk_message(sdk_msg)
                    if ui_msg is None:
                        break
                    if ui_msg.type == "thinking":
                        if ui_msg.text:
                            # Accumulate for the single aggregate row; the
                            # live frame is a coalesced reasoning_delta.
                            thinking_chars += len(ui_msg.text)
                            thinking_chunks.append(ui_msg.text)
                            pending_delta.append(ui_msg.text)
                            await _flush_reasoning()
                        # An empty reasoning block has nothing to show and
                        # nothing to store — never emit a blank frame/row.
                        continue
                    if ui_msg.type == "assistant" and ui_msg.text:
                        full_text += ui_msg.text
                        clean = _strip_questions_markers(ui_msg.text)
                        if clean:
                            clean_msg = StreamMessage(
                                type=ui_msg.type, text=clean,
                                session_id=session_id, turn_id=turn_id,
                            )
                            await websocket.send_json(
                                clean_msg.model_dump(exclude_none=True)
                            )
                    else:
                        ui_msg.session_id = session_id
                        ui_msg.turn_id = turn_id
                        await websocket.send_json(
                            ui_msg.model_dump(exclude_none=True)
                        )
                        if ui_msg.type == "error" and turn is not None:
                            # 2.8: an `error` frame is a terminal frame. Record
                            # it so _run_stream's finally does not append a
                            # second terminal frame (`done`) to this turn.
                            turn["error_sent"] = True
                    if ui_msg.type not in ("done",):
                        db_type = "text" if ui_msg.type == "assistant" else ui_msg.type
                        await session_manager.save_message(
                            session_id,
                            "assistant",
                            db_type,
                            json.dumps(ui_msg.model_dump(exclude_none=True)),
                            turn_id=turn_id,
                        )
            await _flush_reasoning(force=True)
            # A stop may have arrived after the SDK stream exhausted normally
            # but before the next prompt. The disconnect task scheduled by
            # request_stop fires asynchronously and leaves the agent in a
            # half-dead state — the next prompt would hit "ProcessTransport
            # is not ready for writing" or silently hang. Treat any stop
            # flag set during this turn as invalidating.
            if is_stop_requested(session_id):
                return full_text, True
            return full_text, False

        async def _stream_and_forward(agent: Agent, prompt_text: str, session_id: str,
                                      turn: dict | None = None,
                                      state: TurnState | None = None,
                                      include_reasoning: bool = False):
            """Stream agent response, collecting any [QUESTIONS] upfront.

            1. Append a short instruction to the user prompt asking the model
               to list ALL questions in a [QUESTIONS] JSON block before working.
            2. Drain the stream, parsing any [QUESTIONS] block found.
            3. If questions were listed, ask them one at a time via the
               frontend, then feed all answers back in a single continuation.
            4. If no questions, the model's direct output is the final result.

            The backend controls the question cadence — the model only lists
            what it needs; it never drives the dialog loop."""
            # ── Build augmented prompt ──────────────────────────────
            # [QUESTIONS] instruction is in the system prompt (registry.py);
            # only inject context-pressure warning if one was stored.
            augmented_prompt = prompt_text
            # NB: `session_id` (this stream's own parameter), NOT the outer
            # loop's `new_session_id`. Reading the loop variable here stole
            # another session's context-pressure warning (or lost our own)
            # whenever two sessions streamed concurrently.
            stored_warning = _session_warnings.pop(session_id, None)
            if stored_warning:
                augmented_prompt = (
                    f"[System] {stored_warning} "
                    f"请在当前回复中有意识地精简上下文使用。\n\n"
                    f"{prompt_text}"
                )

            # ── Phase 1: stream, looking for [QUESTIONS] ─────────────
            full_text, stopped = await _drain_stream(
                agent, augmented_prompt, session_id, turn, state,
                include_reasoning,
            )
            if stopped:
                return False

            questions = _parse_questions_json(full_text)
            if questions is None:
                logger.info(
                    "No [QUESTIONS] block in response for session %s — "
                    "model worked directly", session_id,
                )
                return True

            if len(questions) == 0:
                logger.info("Model explicitly returned 0 questions for session %s", session_id)
                return True

            logger.info(
                "Parsed %d questions for session %s: %s",
                len(questions), session_id,
                [q["question"][:60] for q in questions],
            )

            # ── Phase 2: ask questions one at a time ─────────────────
            # Cancel semantics: clicking Cancel sends selected=[] and
            # SKIPS this question (continue to the next). A real
            # interruption — stop button, timeout, or unexpected message
            # — returns None from _send_ask_user_and_wait and ends the
            # turn (return True). The distinction: Cancel is a user
            # choice to defer one question; stop is "abort the whole
            # turn".
            answers: list[dict] = []
            for i, q in enumerate(questions):
                logger.info(
                    "Asking question %d/%d for session %s",
                    i + 1, len(questions), session_id,
                )
                answer = await _send_ask_user_and_wait(
                    q, session_id, state.turn_id if state is not None else None,
                )
                if not answer:
                    # None — stop / timeout / protocol error: abort turn.
                    return True
                selected = answer.get("selected", [])
                if not selected:
                    # Cancel — skip this question, continue to the next.
                    logger.info(
                        "Question %d/%d cancelled by user, skipping (session %s)",
                        i + 1, len(questions), session_id,
                    )
                    answers.append({"question": q["question"], "answer": None})
                    continue
                answers.append({"question": q["question"], "answer": selected})

            # ── Phase 3: feed answers back, let model continue ───────
            # Skipped questions are surfaced as "(用户跳过)" so the model
            # knows the user deferred them, not that they didn't apply.
            answers_text = "\n".join(
                f"Q: {a['question']}\nA: {', '.join(a['answer']) if a['answer'] is not None else '(用户跳过)'}"
                for a in answers
            )
            continuation_prompt = (
                f"Here are the user's answers to your questions:\n\n"
                f"{answers_text}\n\n"
                f"Now proceed with the original task using these answers."
            )
            logger.info(
                "Feeding %d answers (%d skipped) back for session %s",
                len(answers),
                sum(1 for a in answers if a["answer"] is None),
                session_id,
            )
            _, stopped = await _drain_stream(
                agent, continuation_prompt, session_id, turn, state,
                include_reasoning,
            )
            return not stopped

        try:
            async for raw in websocket.iter_json():
                msg_type = raw.get("type")

                if msg_type == "prompt":
                    prompt_text = raw.get("text", "")
                    # Embed image attachments as base64 data URLs for vision models
                    image_paths = raw.get("image_paths") or []
                    if image_paths:
                        import base64 as _b64
                        image_blocks: list[str] = []
                        for ip in image_paths:
                            try:
                                p = Path(str(ip))
                                if p.exists() and p.suffix.lower() in ('.png','.jpg','.jpeg','.gif','.webp','.bmp'):
                                    data = _b64.b64encode(p.read_bytes()).decode()
                                    mime = {'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg',
                                            'gif':'image/gif','webp':'image/webp','bmp':'image/bmp'}.get(p.suffix.lower(),'image/png')
                                    image_blocks.append(f"[Image: {p.name}]\ndata:{mime};base64,{data}")
                            except Exception:
                                logger.exception("Failed to embed image: %s", ip)
                        if image_blocks:
                            prompt_text = "\n\n".join(image_blocks) + "\n\n" + prompt_text
                    # Defend against oversized prompts (DoS / memory exhaustion)
                    if len(prompt_text) > 200_000:
                        await websocket.send_json(
                            StreamMessage(
                                type="error",
                                message="Prompt too large (max 200 KB). Please split your request.",
                            ).model_dump(exclude_none=True)
                        )
                        continue
                    new_session_id = raw.get("session_id") or _generate_session_id()

                    # Clear any stale stop flag left over from the previous
                    # turn. If the previous turn's stream raised an
                    # exception during disconnect (the common stop path),
                    # the lazy-pop is_stop_requested checks in _drain_stream
                    # never ran, leaving the flag sitting in the dict. The
                    # next prompt would hit that stale flag on its first
                    # stream iteration, return empty+stopped=True, silently
                    # invalidate the agent, and produce no response —
                    # exactly the "request 2 has no response" symptom.
                    clear_stop_flag(new_session_id)

                    # Dump full WS message for debugging config flow
                    _api_key_raw = raw.get("api_key")
                    _ak_display: str | None = None
                    if _api_key_raw and isinstance(_api_key_raw, str) and len(_api_key_raw) > 8:
                        _ak_display = "*" * (len(_api_key_raw) - 4) + _api_key_raw[-4:]
                    logger.info(
                        "WS prompt received: model=%s base_url=%s api_key=%s session_id=%s",
                        raw.get("model"),
                        raw.get("base_url"),
                        _ak_display,
                        new_session_id,
                    )

                    # Get model/base_url/api_key from WebSocket message > env config default
                    model = raw.get("model") or AgentConfig().anthropic_model or "deepseek-v4-pro"
                    base_url = raw.get("base_url") or AgentConfig().anthropic_base_url
                    api_key_raw = raw.get("api_key")

                    config_kwargs: dict = {"anthropic_model": model}
                    if base_url:
                        config_kwargs["anthropic_base_url"] = base_url

                    # Bearer auth token (endpoints like Aliyun Bailian / Volcano Ark)
                    auth_token_raw = raw.get("auth_token")

                    # Credential precedence: the WebSocket message is the source
                    # of truth. Explicitly clear the credential the frontend did
                    # NOT choose so a stale ANTHROPIC_API_KEY / AUTH_TOKEN from
                    # .env or the process env can never leak into the subprocess
                    # alongside the profile's token (the cause of the wrong-key
                    # auth failure when both were injected).
                    if auth_token_raw:
                        config_kwargs["anthropic_auth_token"] = SecretStr(auth_token_raw)
                        config_kwargs["anthropic_api_key"] = None
                    elif api_key_raw:
                        config_kwargs["anthropic_api_key"] = SecretStr(api_key_raw)
                        config_kwargs["anthropic_auth_token"] = None

                    # Model-tier mappings → forwarded to subprocess env
                    for ws_key, cfg_key in (
                        ("haiku_model", "anthropic_default_haiku_model"),
                        ("sonnet_model", "anthropic_default_sonnet_model"),
                        ("opus_model", "anthropic_default_opus_model"),
                        ("subagent_model", "claude_code_subagent_model"),
                    ):
                        tier_val = raw.get(ws_key)
                        if tier_val:
                            config_kwargs[cfg_key] = str(tier_val)
                    max_ctx = raw.get("max_context_tokens")
                    if max_ctx:
                        config_kwargs["claude_code_max_context_tokens"] = str(max_ctx)

                    # Apply permission mode from frontend
                    perm_mode = raw.get("permission_mode")
                    if perm_mode:
                        config_kwargs["permission_mode"] = perm_mode

                    # Apply thinking mode from frontend
                    thinking_mode = raw.get("thinking_mode")
                    if thinking_mode:
                        config_kwargs["thinking_mode"] = thinking_mode

                    # Apply MCP enable flags from frontend Settings toggle.
                    # They override the .env / env-var defaults so the
                    # Settings panel controls which MCPs are active per-request.
                    for ws_key, cfg_key in (
                        ("browser_enabled", "browser_enabled"),
                        ("gitlab_enabled", "gitlab_enabled"),
                        ("trace32_enabled", "trace32_enabled"),
                    ):
                        v = raw.get(ws_key)
                        if isinstance(v, bool):
                            config_kwargs[cfg_key] = v

                    # Apply workspace path from frontend (session-scoped).
                    # When set, the agent writes files under
                    #   {workspace}/.AgentGrap/{date}-{chat_title}/
                    ws = raw.get("workspace")
                    if ws:
                        config_kwargs["workspace"] = str(ws)

                    config = AgentConfig(**config_kwargs)
                    # 'auto' thinking: pick the model tier from the FIRST
                    # message's complexity, then keep it for the whole
                    # session. Re-picking per message would rebuild the
                    # agent mid-conversation and drop the multi-turn
                    # context (a later "translate the above" would no
                    # longer see the earlier turn).
                    if config.thinking_mode == "auto":
                        cached = session_auto_model.get(new_session_id)
                        if cached:
                            picked = cached
                        else:
                            picked = auto_select_model(config, prompt_text)
                            session_auto_model[new_session_id] = picked
                        # If the prompt contains images, route to the Opus tier
                        # (user's configured multimodal model).  Don't cache
                        # this override — it's per-message, not per-session.
                        if image_paths:
                            opus = config.anthropic_default_opus_model or config.anthropic_model
                            logger.info(
                                "auto mode image detected — routing to opus model=%s (was=%s)",
                                opus, picked,
                            )
                            picked = opus
                        config_kwargs["anthropic_model"] = picked
                        config = AgentConfig(**config_kwargs)
                        logger.info(
                            "auto mode picked model=%s for session %s (session-cached=%s)",
                            picked, new_session_id, bool(cached),
                        )
                    logger.info(
                        "WS config: model=%s base_url=%s api_key=%s",
                        config.anthropic_model,
                        config.anthropic_base_url,
                        (
                            "*" * (len(config.anthropic_api_key.get_secret_value()) - 4)
                            + config.anthropic_api_key.get_secret_value()[-4:]
                        )
                        if config.anthropic_api_key
                        and len(config.anthropic_api_key.get_secret_value()) > 8
                        else None,
                    )

                    # Ensure the session row exists before saving messages,
                    # in case the frontend created the session_id locally
                    # without calling POST /sessions (e.g. via NewChatButton).
                    await session_manager.ensure_session(
                        new_session_id, "New Chat", raw.get("model") or "unknown",
                        str(ws) if ws else "",
                    )

                    # First user message? Decided before the turn is claimed, but the
                    # title task is only spawned once the prompt is *accepted*.
                    prior_user_count = await session_manager.count_messages(
                        new_session_id, "user"
                    )

                    # Same-session serialization (F-2, stop-the-bleeding): a
                    # prompt that lands while this session is already
                    # streaming is *refused*, never killed. Interrupting the
                    # previous stream threw away work the user had already
                    # paid for (prod log: "new prompt while streaming" x13).
                    #
                    # P3-A ordering rule: judge first, persist second.  A
                    # refused prompt is NOT written to the database — the old
                    # order (save, then reject) produced a history row the
                    # model never received and the UI still showed as sent,
                    # and no reload could tell it apart from a real message.
                    #
                    # The guard must sit BEFORE the build/reuse block below:
                    # that block may `__aexit__` the session's current agent
                    # (rebuild path) and would then tear down the very stream
                    # we are trying not to kill.
                    if turn_runtimes.is_busy(new_session_id):
                        logger.info(
                            "new prompt while streaming session=%s — rejecting",
                            new_session_id,
                        )
                        await websocket.send_json(
                            StreamMessage(
                                type="prompt_rejected",
                                session_id=new_session_id,
                                reason="busy",
                                prompt_text=prompt_text,
                                client_msg_id=raw.get("client_msg_id"),
                            ).model_dump(exclude_none=True)
                        )
                        continue

                    # Create / reuse agent keyed by session_id so parallel
                    # sessions each keep their own agent alive.  Switching
                    # sessions no longer destroys the previous agent.
                    current_agent = agents.get(new_session_id)
                    current_model = agent_models.get(new_session_id, "")
                    cred = _cred_sig(config)
                    prev_cred = agent_creds.get(new_session_id)
                    if (
                        current_agent is None
                        or config.anthropic_model != current_model
                        or prev_cred != cred
                        or not _is_agent_alive(current_agent)
                    ):
                        # ── build or rebuild this session's agent ──
                        cred_changed = prev_cred is not None and prev_cred != cred
                        if current_agent is not None:
                            try:
                                await current_agent.__aexit__(None, None, None)
                            except Exception:
                                pass
                            agents.pop(new_session_id, None)
                            agent_models.pop(new_session_id, None)
                            agent_creds.pop(new_session_id, None)
                        # Restore session context from a previous run via
                        # the Claude Code conversation UUID.
                        resume_uuid = await session_manager.get_resume_uuid(new_session_id)
                        if resume_uuid and cred_changed:
                            # New credentials (api_key/base_url/token) — resuming
                            # would load the OLD account's conversation into the
                            # NEW credentials. Drop the stale UUID for a clean start.
                            logger.info(
                                "credential changed for session %s — clearing resume_uuid",
                                new_session_id,
                            )
                            await session_manager.set_resume_uuid(new_session_id, "")
                            resume_uuid = None
                        if resume_uuid:
                            config.resume = resume_uuid
                            logger.info(
                                "agent resume session=%s uuid=%s",
                                new_session_id, resume_uuid,
                            )
                        current_agent = Agent(config)
                        try:
                            await current_agent.__aenter__()
                        except Exception:
                            if resume_uuid:
                                logger.warning(
                                    "agent resume failed for session=%s uuid=%s — retrying without resume",
                                    new_session_id, resume_uuid,
                                )
                                config.resume = None
                                await session_manager.set_resume_uuid(new_session_id, "")
                                current_agent = Agent(config)
                                await current_agent.__aenter__()
                            else:
                                raise
                        set_active_agent(new_session_id, current_agent)
                        agents[new_session_id] = current_agent
                        agent_models[new_session_id] = config.anthropic_model
                        agent_creds[new_session_id] = cred
                        logger.info(
                            "agent create session=%s model=%s",
                            new_session_id, config.anthropic_model,
                        )
                    elif current_agent is not None:
                        # Model switch without session change — use set_model().
                        if config.thinking_mode != "auto":
                            if current_model and model != current_model:
                                try:
                                    await current_agent.set_model(model)
                                    agent_models[new_session_id] = model
                                    logger.info("agent set_model=%s session=%s", model, new_session_id)
                                except Exception as e:
                                    logger.warning("set_model failed: %s", e)

                    # Claimed here, not next to the busy guard above: an
                    # exception while building the agent must not leave the
                    # session marked as streaming forever (it would then be
                    # refused as busy for the rest of the connection's life).
                    # ``try_begin`` is the atomic check-and-set; the earlier
                    # ``is_busy`` check is only an early exit that avoids
                    # tearing down a busy session's agent on the rebuild path.
                    turn_state = TurnState(
                        session_id=new_session_id,
                        prompt=prompt_text,
                        client_msg_id=raw.get("client_msg_id"),
                    )
                    if not turn_runtimes.try_begin(turn_state):
                        logger.info(
                            "session %s claimed by a concurrent prompt — rejecting",
                            new_session_id,
                        )
                        await websocket.send_json(
                            StreamMessage(
                                type="prompt_rejected",
                                session_id=new_session_id,
                                reason="busy",
                                prompt_text=prompt_text,
                                client_msg_id=raw.get("client_msg_id"),
                            ).model_dump(exclude_none=True)
                        )
                        continue
                    _owned_turns[new_session_id] = turn_state

                    # The claim is held now, so persisting is safe.  The
                    # question's row id *is* the turn id — it exists only
                    # after this write, which is why the ack comes after it.
                    turn_state.turn_id = await session_manager.save_user_message(
                        new_session_id, prompt_text,
                    )
                    await websocket.send_json(
                        StreamMessage(
                            type="prompt_accepted",
                            session_id=new_session_id,
                            turn_id=turn_state.turn_id,
                            client_msg_id=raw.get("client_msg_id"),
                        ).model_dump(exclude_none=True)
                    )

                    # Claim the title slot *before* spawning: there is no
                    # await between the membership test and the insert, so in
                    # asyncio's single-threaded model the "decide + create"
                    # pair is atomic, and a second (re)entrant — same window
                    # or another one — sees the claim and skips.
                    if prior_user_count == 0 and new_session_id not in _title_tasks:
                        _title_task = asyncio.create_task(
                            _auto_title(
                                session_manager, websocket, new_session_id,
                                prompt_text, config,
                            )
                        )
                        _title_tasks[new_session_id] = _title_task
                        _title_task.add_done_callback(
                            # Bind the id as a default arg — a bare closure
                            # would late-bind new_session_id to whatever the
                            # outer loop runs next and evict the wrong entry.
                            lambda _t, _sid=new_session_id: _title_tasks.pop(_sid, None)
                        )
                    await broadcast_ws_json(
                        {
                            "type": "status", "session_id": new_session_id,
                            "running": True, "turn_id": turn_state.turn_id,
                        }
                    )
                    # NB (P5 · 2.5): no longer the stop target — a WS `stop`
                    # frame now carries its own `session_id`. Kept because the
                    # disconnect log and the `ask_user_response` legacy
                    # fallback below still read the connection's last active
                    # session.
                    session_id = new_session_id

                    # Stream agent response in a background task.
                    # NB: invalidate_agent / invalidation_reason are *locals*
                    # of _run_stream, NOT outer cells shared through nonlocal.
                    # One _run_stream task per prompt runs concurrently with
                    # the others on this connection, so a shared cell let one
                    # stream's stop verdict decide a *different* session's
                    # teardown — and, since 2.2 deregistered that innocent
                    # session from _active_agents as well.
                    async def _run_stream(session_id: str, prompt_text: str,
                                          state: TurnState,
                                          include_reasoning: bool = False):
                        turn_runtimes.bind_task(
                            session_id, asyncio.current_task()
                        )
                        invalidate_agent = False
                        invalidation_reason: str | None = None
                        # 2.8: per-turn terminal-frame bookkeeping. A *local*
                        # dict (never a shared cell) so concurrent turns on
                        # other sessions cannot read each other's verdict.
                        # An `error` frame ends the turn; `done` must then not
                        # follow, or a client can read a failed turn as a
                        # normal end (and clear its error / persist a stub).
                        turn: dict = {"error_sent": False}
                        _agent = agents.get(session_id)
                        if _agent is None:
                            turn_runtimes.end(session_id, state)
                            _owned_turns.pop(session_id, None)
                            return
                        try:
                            ok = await _stream_and_forward(
                                _agent, prompt_text, session_id, turn, state,
                                include_reasoning,
                            )
                            if not ok:
                                invalidate_agent = True
                                invalidation_reason = "stop"
                        except BudgetExhaustedError as e:
                            invalidation_reason = "budget"
                            turn["error_sent"] = True
                            await websocket.send_json(
                                StreamMessage(
                                    type="error",
                                    message=(f"Budget exhausted: ${e.cost_usd:.2f}" if e.cost_usd else str(e)),
                                    cost_usd=e.cost_usd,
                                    turn_id=state.turn_id,
                                ).model_dump(exclude_none=True)
                            )
                        except AgentError as e:
                            invalidation_reason = "agent_error"
                            turn["error_sent"] = True
                            await websocket.send_json(StreamMessage(
                                type="error", message=str(e),
                                turn_id=state.turn_id,
                            ).model_dump(exclude_none=True))
                        except Exception as e:
                            if is_stop_requested(session_id):
                                # A stop is a deliberate abort, not an error:
                                # no `error` frame is emitted, so the turn keeps
                                # its normal terminal frame (`done`).
                                invalidation_reason = "stop"
                                logger.info("Stream aborted by stop for session %s: %s", session_id, e)
                            else:
                                invalidation_reason = "exception"
                                turn["error_sent"] = True
                                logger.exception("Unexpected stream error for session %s: %s", session_id, e)
                                try:
                                    await websocket.send_json(StreamMessage(
                                        type="error", message=str(e),
                                        turn_id=state.turn_id,
                                    ).model_dump(exclude_none=True))
                                except Exception:
                                    pass
                        finally:
                            turn_runtimes.end(session_id, state)
                            _owned_turns.pop(session_id, None)
                            # Reasoning: ONE row per turn (cap + true char
                            # count inside), written even when the turn was
                            # stopped or failed — the tokens were paid for.
                            if state.thinking_chunks:
                                try:
                                    await session_manager.save_message(
                                        session_id, "assistant", "thinking",
                                        _thinking_row_content(state.thinking_chunks),
                                        turn_id=state.turn_id,
                                    )
                                except Exception:
                                    logger.exception(
                                        "failed to persist reasoning for session %s",
                                        session_id,
                                    )
                            await broadcast_ws_json(
                                {
                                    "type": "status", "session_id": session_id,
                                    "running": False,
                                    "turn_id": state.turn_id,
                                }
                            )
                            if turn["error_sent"]:
                                # 2.8: the turn already ended with an explicit
                                # `error` frame — a `done` here would be a
                                # *second* terminal frame. Skip it.
                                logger.info("WS skip done session=%s reason=error_sent", session_id)
                            else:
                                try:
                                    await websocket.send_json(
                                        StreamMessage(
                                            type="done", session_id=session_id,
                                            turn_id=state.turn_id,
                                        ).model_dump(exclude_none=True)
                                    )
                                    logger.info("WS sent done session=%s", session_id)
                                except Exception:
                                    logger.warning("WS failed to send done session=%s", session_id, exc_info=True)
                            if invalidate_agent:
                                try:
                                    await _agent.__aexit__(None, None, None)
                                except Exception:
                                    pass
                                agents.pop(session_id, None)
                                agent_models.pop(session_id, None)
                                # Keep _active_agents in step with the agent
                                # registry: the stop path no longer pops from
                                # it (2.2), so a finished agent must be removed
                                # here or the process-global table only ever
                                # grows (the F-3 residue).
                                set_active_agent(session_id, None)
                                logger.info("agent destroy session=%s reason=%s", session_id, invalidation_reason)
                            logger.info("stream done session=%s success=%s", session_id, not invalidate_agent)

                    # Read `raw` here, not inside the task: the task body runs
                    # after the `async for` advanced, so a late-bound `raw`
                    # would hand this turn the *next* prompt's flag.
                    _include_reasoning = bool(raw.get("include_reasoning"))
                    asyncio.create_task(_run_stream(
                        new_session_id, prompt_text, turn_state, _include_reasoning
                    ))
                    continue

                elif msg_type == "stop":
                    # 2.5 (P5): the frame names its target *explicitly*. This
                    # branch used to stop `session_id` — the connection's "last
                    # active session" — while the frontend *also* fired
                    # `POST /stop` carrying `streamingSessionId || activeSessionId`.
                    # Two channels, two independent resolutions: with parallel
                    # sessions one click could stop the wrong session, or two
                    # (defect S-6). The implicit target is removed; the frame
                    # must carry `session_id`, and the frontend now uses this
                    # single channel (2.7).
                    # 2.6 (P5): a frame without a `session_id` (older frontend)
                    # is tolerated with an explicit `error` frame — never a
                    # silent no-op, never an exception.
                    stop_sid = raw.get("session_id")
                    if not stop_sid:
                        logger.warning(
                            "WS stop frame without session_id — ignored "
                            "(P5: an explicit target is required)"
                        )
                        await websocket.send_json(
                            StreamMessage(
                                type="error",
                                message="stop frame requires session_id",
                            ).model_dump(exclude_none=True)
                        )
                    else:
                        request_stop(stop_sid)
                        # Wake a pending ask_user waiter right away — the
                        # stop flag alone would only be noticed on the next 1 s
                        # poll, and the user expects the modal wait to end now.
                        _wake_ask_waiters(stop_sid)

                elif msg_type == "ask_user_response":
                    # Single-reader routing: this loop owns the socket, so the
                    # answer is handed to whichever session is waiting for it.
                    # Tolerate a missing session_id (older frontends) by
                    # degrading to the last active session — never raise.
                    _sid = raw.get("session_id") or session_id
                    _queue = _ask_queues.get(_sid) if _sid else None
                    if _queue is not None:
                        _queue.put_nowait(raw)
                    else:
                        logger.warning(
                            "ask_user_response with no waiting asker (session=%s) — ignored",
                            _sid,
                        )

                else:
                    # Never drop a frame silently: an unhandled type is exactly
                    # how the ask_user answer vanished (prod: unexpected=0,
                    # i.e. not even logged). This line is the detector for the
                    # whole class of bug.
                    logger.warning("Unhandled WS frame type=%s", raw.get("type"))

        except WebSocketDisconnect:
            logger.info("ws disconnect session=%s", session_id)
        except Exception as e:
            logger.exception("WebSocket error: %s", e)
            try:
                await websocket.send_json(
                    StreamMessage(type="error", message=str(e)).model_dump(
                        exclude_none=True
                    )
                )
            except Exception:
                pass
        finally:
            # 2.4: unblock any pending ask_user waiter before tearing the
            # agents down — otherwise it would sit until its 300 s deadline
            # (the stream task is being abandoned, no answer can arrive).
            _wake_ask_waiters()
            unregister_ws_connection(websocket)
            # Release the turns this connection claimed.  Passing the state is
            # what keeps this from clearing a turn another connection owns for
            # the same session (the registry is process-wide on purpose).
            for _sid, _state in list(_owned_turns.items()):
                turn_runtimes.end(_sid, _state)
            _owned_turns.clear()
            # Collect this connection's session ids *before* clearing the
            # per-connection tables (never iterate-while-clearing). `agents`
            # alone is not a complete record of what is still registered:
            # `agent_models`' keys are always a subset of `agents`' keys
            # (every pop of `agents` also pops `agent_models`, and
            # `agent_models` is never written for an id absent from `agents`),
            # but `_run_stream`'s invalidation path pops `agents` +
            # `agent_models` and leaves `agent_creds` behind — so `agent_creds`
            # is the table whose keys can outlive `agents`. The
            # union therefore covers every id still present in any of the
            # three; unregistering an id that is already gone is a no-op
            # (`_active_agents.pop(sid, None)`).
            _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
            for _sid, _agent in list(agents.items()):
                try:
                    await _agent.__aexit__(None, None, None)
                except Exception:
                    pass
                logger.info("agent destroy session=%s reason=ws_disconnect", _sid)
            agents.clear()
            agent_models.clear()
            agent_creds.clear()
            # F-3 was: the old single-argument call to the active-agent setter
            # bound None to session_id and left the required agent positional
            # unfilled → TypeError on every disconnect (prod log x21), so the
            # process-global _active_agents table only ever grew.
            #
            # P11: the previous remedy used the *app-shutdown* helper in
            # models_router. It did cure the leak, but its scope is the whole
            # process — it runs kill_agent_subprocess over every agent in the
            # table and then empties it — while this teardown is per-connection.
            # Closing one window therefore killed the agents other windows were
            # still streaming on. The loop below calls set_active_agent(sid,
            # None), which only pops the registration entry and never kills a
            # subprocess: every id this connection still holds a key for is
            # dropped, and nothing outside that set is touched. (Two narrow
            # gaps, both out of scope here: an id already popped from all three
            # tables by a failed rebuild is out of reach, so its stale entry
            # survives the disconnect; and when two connections share one
            # session_id they share the entry, so either teardown pops it — and
            # the agent that entry holds may be the other connection's.)
            for _sid in _owned_sessions:
                set_active_agent(_sid, None)

    return router
