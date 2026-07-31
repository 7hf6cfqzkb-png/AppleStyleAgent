from __future__ import annotations

import json
import logging

from claude_agent_sdk import (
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
)

from your_agent.cli.output import OutputFormatter

logger = logging.getLogger(__name__)


class MessageProcessor:
    """Route SDK messages to OutputFormatter display methods.

    Handles two paths:
    - Streaming (include_partial_messages=True): StreamEvent deltas carry text
      and tool-call input as they arrive.  We accumulate input_json_delta into
      a buffer and render the tool-use block once content_block_stop fires for
      that block.
    - Non-streaming: complete AssistantMessage blocks.
    """

    def __init__(self):
        # Track streaming tool-use state: tool_use_id -> (tool_name, accumulated_input_json)
        self._stream_tools: dict[str, tuple[str, str]] = {}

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
    # StreamEvent — raw Anthropic / CLI streaming events
    # ------------------------------------------------------------------

    def _handle_stream_event(self, msg: StreamEvent, out: OutputFormatter) -> None:
        event = msg.event
        event_type = event.get("type", "")

        if event_type == "content_block_delta":
            delta = event.get("delta", {})
            if delta.get("type") == "text_delta":
                out.on_text_delta(delta["text"])
            elif delta.get("type") == "input_json_delta":
                # Tool-use arguments arrive incrementally during streaming.
                partial = delta.get("partial_json", "")
                index = event.get("index", 0)
                # Try to associate with the current tool-use block.
                # The CLI stream sometimes lacks an index → id mapping;
                # we handle the common case of a single tool use.
                if self._stream_tools:
                    tids = list(self._stream_tools.keys())
                    if index < len(tids):
                        tid = tids[index]
                        name, prev = self._stream_tools[tid]
                        self._stream_tools[tid] = (name, prev + partial)

        elif event_type == "content_block_start":
            block = event.get("content_block", {})
            if block.get("type") == "tool_use":
                tid = block.get("id", "")
                name = block.get("name", "?")
                self._stream_tools[tid] = (name, "")
                # Defer rendering until block_stop — input isn't ready yet.

        elif event_type == "content_block_stop":
            # A content block finished — flush any pending tool call.
            index = event.get("index", 0)
            tids = list(self._stream_tools.keys())
            if index < len(tids):
                tid = tids[index]
                name, raw = self._stream_tools.pop(tid)
                try:
                    inp = json.loads(raw) if raw.strip() else {}
                except json.JSONDecodeError:
                    inp = {}
                out.on_tool_use(name, inp, tool_use_id=tid)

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
                out.on_tool_use(block.name, block.input, tool_use_id=block.id)
            elif isinstance(block, ToolResultBlock):
                text = MessageProcessor._extract_text(block.content)
                out.on_tool_result(block.tool_use_id, text)
            elif isinstance(block, ServerToolUseBlock):
                name = block.name.value if hasattr(block.name, "value") else str(block.name)
                out.on_server_tool_use(name, block.input)
            elif isinstance(block, ServerToolResultBlock):
                text = MessageProcessor._extract_text(block.content)
                out.on_server_tool_result("", text)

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

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _extract_text(content) -> str:
        """Extract plain text from a content field that may be list, dict, or str."""
        if isinstance(content, list):
            parts = []
            for c in content:
                if isinstance(c, dict):
                    parts.append(c.get("text", ""))
                elif isinstance(c, str):
                    parts.append(c)
                else:
                    parts.append(str(c))
            return " ".join(parts)
        if isinstance(content, str):
            return content
        return str(content) if content else ""
