from __future__ import annotations

import logging

from claude_agent_sdk import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
    SystemMessage,
    TextBlock,
    ThinkingBlock,
    ToolResultBlock,
    ToolUseBlock,
)

from your_agent.cli.output import OutputFormatter

logger = logging.getLogger(__name__)


class MessageProcessor:
    """Route SDK messages to OutputFormatter display methods."""

    def process(self, msg, out: OutputFormatter) -> None:
        """Dispatch a single SDK message to the appropriate output handler."""
        if isinstance(msg, StreamEvent):
            self._handle_stream_event(msg, out)
        elif isinstance(msg, AssistantMessage):
            self._handle_assistant_message(msg, out)
        elif isinstance(msg, ResultMessage):
            self._handle_result_message(msg, out)
        elif isinstance(msg, SystemMessage):
            self._handle_system_message(msg, out)
        # UserMessage, RateLimitEvent, etc. are silently skipped

    # ------------------------------------------------------------------
    # StreamEvent — raw Anthropic streaming events
    # ------------------------------------------------------------------

    @staticmethod
    def _handle_stream_event(msg: StreamEvent, out: OutputFormatter) -> None:
        event = msg.event
        event_type = event.get("type", "")

        if event_type == "content_block_delta":
            delta = event.get("delta", {})
            if delta.get("type") == "text_delta":
                out.on_text_delta(delta["text"])

        elif event_type == "content_block_start":
            block = event.get("content_block", {})
            if block.get("type") == "tool_use":
                out.on_tool_use(block.get("name", "?"), {})

        elif event_type == "content_block_stop":
            pass  # no action needed

    # ------------------------------------------------------------------
    # AssistantMessage — complete message with content blocks
    # ------------------------------------------------------------------

    @staticmethod
    def _handle_assistant_message(msg: AssistantMessage, out: OutputFormatter) -> None:
        for block in msg.content:
            if isinstance(block, TextBlock):
                out.on_text_delta(block.text)
                out.newline()
            elif isinstance(block, ThinkingBlock):
                out.on_thinking(block.thinking)
            elif isinstance(block, ToolUseBlock):
                out.on_tool_use(block.name, block.input)
            elif isinstance(block, ToolResultBlock):
                content = block.content
                if isinstance(content, list):
                    text = " ".join(
                        c.get("text", "") if isinstance(c, dict) else str(c)
                        for c in content
                    )
                else:
                    text = str(content) if content else ""
                out.on_tool_result(block.tool_use_id, text)

    # ------------------------------------------------------------------
    # ResultMessage — end of a conversation turn
    # ------------------------------------------------------------------

    @staticmethod
    def _handle_result_message(msg: ResultMessage, out: OutputFormatter) -> None:
        if msg.is_error:
            out.on_error(msg.result or msg.subtype)
        else:
            out.on_result(
                msg.result or "",
                cost=msg.total_cost_usd,
                turns=msg.num_turns,
            )
        out.separator()

    # ------------------------------------------------------------------
    # SystemMessage — task lifecycle events
    # ------------------------------------------------------------------

    @staticmethod
    def _handle_system_message(msg: SystemMessage, out: OutputFormatter) -> None:
        out.on_system(msg.subtype, msg.data)
