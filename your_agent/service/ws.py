from __future__ import annotations

import json
import logging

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
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from your_agent.core.agent import Agent, AgentError, BudgetExhaustedError
from your_agent.core.config import AgentConfig
from your_agent.service.models_router import is_stop_requested
from your_agent.service.schemas import StreamMessage
from your_agent.service.session_manager import SessionManager

logger = logging.getLogger(__name__)

# Type alias for any SDK message the stream can produce
SdkMessage = (
    AssistantMessage | ResultMessage | StreamEvent | SystemMessage | UserMessage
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
        agent = None
        stop_flag = False

        try:
            async for raw in websocket.iter_json():
                msg_type = raw.get("type")

                if msg_type == "prompt":
                    prompt_text = raw.get("text", "")
                    session_id = raw.get("session_id") or _generate_session_id()

                    # Get model from session or fall back to config default
                    session_detail = await session_manager.get_session(session_id)
                    model = (
                        session_detail.session.model
                        if session_detail
                        else "claude-fable-5"
                    )

                    # Build config for this session
                    config = AgentConfig(anthropic_model=model)

                    # Save user message
                    await session_manager.save_message(
                        session_id, "user", "text", prompt_text
                    )

                    # Stream agent response
                    try:
                        async with Agent(config) as agent_instance:
                            agent = agent_instance
                            async for sdk_msg in agent.stream(prompt_text):
                                if stop_flag or is_stop_requested(session_id):
                                    break
                                ui_msg = format_sdk_message(sdk_msg)
                                if ui_msg is not None:
                                    await websocket.send_json(
                                        ui_msg.model_dump(exclude_none=True)
                                    )
                                    # Persist non-ephemeral messages
                                    if ui_msg.type not in ("done",):
                                        # Map the UI protocol type to the DB's
                                        # allowed CHECK constraint values
                                        # ('text','thinking','tool_call',
                                        #  'tool_result','error').
                                        db_type = (
                                            "text" if ui_msg.type == "assistant" else ui_msg.type
                                        )
                                        await session_manager.save_message(
                                            session_id,
                                            "assistant",
                                            db_type,
                                            json.dumps(
                                                ui_msg.model_dump(exclude_none=True)
                                            ),
                                        )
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
                    stop_flag = True
                    break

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
            if agent is not None:
                try:
                    await agent.__aexit__(None, None, None)
                except Exception:
                    pass

    return router
