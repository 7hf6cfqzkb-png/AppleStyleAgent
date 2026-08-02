from __future__ import annotations

import json
import logging
import re
import asyncio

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
from your_agent.service.models_router import is_stop_requested, request_stop, set_active_agent
from your_agent.service.schemas import StreamMessage
from your_agent.service.session_manager import SessionManager

logger = logging.getLogger(__name__)

# Type alias for any SDK message the stream can produce
SdkMessage = (
    AssistantMessage | ResultMessage | StreamEvent | SystemMessage | UserMessage
)

# Pattern to detect [ASK_USER] ... [/ASK_USER] blocks in assistant text
# Matches [ASK_USER] followed by content (possibly multi-line), then [/ASK_USER]
ASK_USER_RE = re.compile(
    r'\[ASK_USER\]\s*(.*?)\s*\[/ASK_USER\]', re.DOTALL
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


def _parse_ask_user(text: str) -> dict | None:
    """Try to extract an [ASK_USER] marker from text. Returns parsed dict or None."""
    m = ASK_USER_RE.search(text)
    if not m:
        return None
    body = m.group(1)
    question = ""
    options = []
    multi_select = False
    for line in body.split("\n"):
        line = line.strip()
        if line.startswith("Question:"):
            question = line[len("Question:"):].strip()
        elif line.startswith("- label:") or line.startswith("- label："):
            # Extract label
            label = line.split(":", 1)[1].strip() if ":" in line else line.split("：", 1)[1].strip()
            options.append({"label": label, "description": ""})
        elif line.startswith("description:") or line.startswith("description："):
            desc = line.split(":", 1)[1].strip() if ":" in line else line.split("：", 1)[1].strip()
            if options:
                options[-1]["description"] = desc
        elif line.startswith("MultiSelect:"):
            val = line.split(":", 1)[1].strip().lower()
            multi_select = val == "true"

    if not question or not options:
        return None

    return {
        "question": question,
        "options": options,
        "multi_select": multi_select,
    }


def _strip_ask_user_markers(text: str) -> str:
    """Remove [ASK_USER] blocks from text, returning clean text for display."""
    return ASK_USER_RE.sub("", text).strip()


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


def create_ws_router(session_manager: SessionManager) -> APIRouter:
    """Create the WebSocket router with SessionManager injected."""

    router = APIRouter()

    @router.websocket("/ws/chat")
    async def ws_chat(websocket: WebSocket):
        await websocket.accept()
        session_id = None
        agent: Agent | None = None

        async def _send_ask_user_and_wait(parsed: dict) -> dict | None:
            """Send ask_user to client and wait for response. Returns selected answers or None."""
            logger.info("ASK_USER sent: question=%r options=%d multi=%s",
                        parsed.get("question"), len(parsed.get("options", [])),
                        parsed.get("multi_select"))
            await websocket.send_json({
                "type": "ask_user",
                "question": parsed["question"],
                "options": parsed["options"],
                "multi_select": parsed.get("multi_select", False),
            })
            try:
                resp = await asyncio.wait_for(websocket.receive_json(), timeout=300.0)
                if resp.get("type") == "ask_user_response":
                    selected = resp.get("selected", [])
                    logger.info("ASK_USER response: selected=%s", selected)
                    return resp
                logger.warning("ASK_USER: unexpected message type=%s", resp.get("type"))
            except asyncio.TimeoutError:
                logger.warning("ASK_USER: timed out waiting for response")
            return None

        async def _stream_and_forward(agent: Agent, prompt_text: str, session_id: str):
            """Stream agent response, handling [ASK_USER] markers inline.

            Uses an iterative loop: each iteration processes one agent turn.
            If the turn contains an [ASK_USER] marker, the user's answer is
            fed back as the prompt for the next iteration, keeping the
            conversation alive until all questions are resolved.

            Returns True if the stream completed normally, False if interrupted."""
            current_prompt = prompt_text
            # Guard against infinite loops (safety limit)
            max_iterations = 20
            iteration = 0

            while iteration < max_iterations:
                iteration += 1
                pending_text = ""
                found_ask_user = False

                async for sdk_msg in agent.stream(current_prompt):
                    if is_stop_requested(session_id):
                        return False
                    ui_msg = format_sdk_message(sdk_msg)
                    if ui_msg is None:
                        continue

                    # Check assistant text for [ASK_USER] markers
                    if ui_msg.type == "assistant" and ui_msg.text:
                        pending_text += ui_msg.text
                        parsed = _parse_ask_user(pending_text)
                        if parsed:
                            # Strip markers and send clean text to client first
                            clean = _strip_ask_user_markers(pending_text)
                            if clean:
                                clean_msg = StreamMessage(type="assistant", text=clean)
                                await websocket.send_json(
                                    clean_msg.model_dump(exclude_none=True)
                                )
                            # Wait for user answer
                            answer = await _send_ask_user_and_wait(parsed)
                            if not answer:
                                # Timeout or unexpected message — treat as cancelled
                                return True
                            selected = answer.get("selected", [])
                            # Build a natural continuation prompt so the model
                            # knows to keep going and ask any remaining questions
                            if selected:
                                current_prompt = (
                                    f"The user answered your question with: {', '.join(selected)}. "
                                    f"Continue with the next step. If you have more questions to ask, "
                                    f"use the [ASK_USER] format now."
                                )
                            else:
                                current_prompt = (
                                    "The user cancelled the selection. Continue with the next step. "
                                    "If you have more questions to ask, use the [ASK_USER] format now."
                                )
                            found_ask_user = True
                            break  # Exit inner async-for, continue outer while loop

                    # Forward message to client
                    await websocket.send_json(ui_msg.model_dump(exclude_none=True))
                    # Persist non-ephemeral messages
                    if ui_msg.type not in ("done",):
                        db_type = "text" if ui_msg.type == "assistant" else ui_msg.type
                        await session_manager.save_message(
                            session_id,
                            "assistant",
                            db_type,
                            json.dumps(ui_msg.model_dump(exclude_none=True)),
                        )

                if not found_ask_user:
                    # Stream completed normally with no more questions
                    return True

            # Hit max_iterations guard
            logger.warning("ASK_USER: max iterations (%d) reached for session %s",
                           max_iterations, session_id)
            return True

        try:
            async for raw in websocket.iter_json():
                msg_type = raw.get("type")

                if msg_type == "prompt":
                    prompt_text = raw.get("text", "")
                    new_session_id = raw.get("session_id") or _generate_session_id()

                    # Dump full WS message for debugging config flow
                    logger.info(
                        "WS prompt received: model=%s base_url=%s api_key=%s session_id=%s",
                        raw.get("model"),
                        raw.get("base_url"),
                        (raw.get("api_key") or "")[-4:] if raw.get("api_key") else None,
                        new_session_id,
                    )

                    # Get model/base_url/api_key from WebSocket message > env config default
                    model = raw.get("model") or AgentConfig().anthropic_model or "deepseek-v4-pro"
                    base_url = raw.get("base_url") or AgentConfig().anthropic_base_url
                    api_key_raw = raw.get("api_key")

                    config_kwargs: dict = {"anthropic_model": model}
                    if base_url:
                        config_kwargs["anthropic_base_url"] = base_url
                    if api_key_raw:
                        config_kwargs["anthropic_api_key"] = SecretStr(api_key_raw)

                    # Apply permission mode from frontend
                    perm_mode = raw.get("permission_mode")
                    if perm_mode:
                        config_kwargs["permission_mode"] = perm_mode

                    config = AgentConfig(**config_kwargs)
                    logger.info(
                        "WS config: model=%s base_url=%s api_key=%s",
                        config.anthropic_model,
                        config.anthropic_base_url,
                        config.anthropic_api_key.get_secret_value()[-4:] if config.anthropic_api_key else None,
                    )

                    # Save user message
                    await session_manager.save_message(
                        new_session_id, "user", "text", prompt_text
                    )

                    # Create new agent when session changes (reuse for same session)
                    if agent is None or new_session_id != session_id:
                        if agent is not None:
                            try:
                                await agent.__aexit__(None, None, None)
                            except Exception:
                                pass
                            set_active_agent(None)
                        agent = Agent(config)
                        await agent.__aenter__()
                        set_active_agent(agent)
                    session_id = new_session_id

                    # Stream agent response (agent stays alive for multi-turn)
                    try:
                        await _stream_and_forward(agent, prompt_text, session_id)
                    except BudgetExhaustedError as e:
                        await websocket.send_json(
                            StreamMessage(
                                type="error",
                                message=(
                                    f"Budget exhausted: ${e.cost_usd:.2f}"
                                    if e.cost_usd
                                    else str(e)
                                ),
                                cost_usd=e.cost_usd,
                            ).model_dump(exclude_none=True)
                        )
                    except AgentError as e:
                        error_msg = StreamMessage(
                            type="error", message=str(e)
                        ).model_dump(exclude_none=True)
                        await websocket.send_json(error_msg)

                    # Send done
                    done_msg = StreamMessage(
                        type="done", session_id=session_id
                    ).model_dump(exclude_none=True)
                    await websocket.send_json(done_msg)
                    await session_manager.set_active(session_id)

                elif msg_type == "stop":
                    if session_id:
                        request_stop(session_id)

        except WebSocketDisconnect:
            pass  # Agent __aexit__ cleans up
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
            set_active_agent(None)
            if agent is not None:
                try:
                    await agent.__aexit__(None, None, None)
                except Exception:
                    pass

    return router
