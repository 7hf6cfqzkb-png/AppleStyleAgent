from unittest.mock import MagicMock

import pytest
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
from your_agent.cli.processor import MessageProcessor


class TestMessageProcessor:
    @pytest.fixture
    def out(self):
        return MagicMock(spec=OutputFormatter)

    @pytest.fixture
    def processor(self):
        return MessageProcessor()

    # ── StreamEvent ──────────────────────────────────────────────────────

    def test_stream_event_text_delta(self, processor, out):
        msg = StreamEvent(
            uuid="ev1",
            session_id="s1",
            event={
                "type": "content_block_delta",
                "delta": {"type": "text_delta", "text": "Hello"},
            },
        )
        processor.process(msg, out)
        out.on_text_delta.assert_called_once_with("Hello")

    def test_stream_event_ignores_non_delta(self, processor, out):
        msg = StreamEvent(uuid="ev1", session_id="s1", event={"type": "ping"})
        processor.process(msg, out)
        out.on_text_delta.assert_not_called()
        out.on_tool_use.assert_not_called()

    def test_stream_event_tool_use_full_flow(self, processor, out):
        """content_block_start + input_json_delta + content_block_stop → on_tool_use."""
        start = StreamEvent(
            uuid="ev1", session_id="s1",
            event={
                "type": "content_block_start",
                "index": 0,
                "content_block": {
                    "type": "tool_use",
                    "id": "toolu_001",
                    "name": "Bash",
                },
            },
        )
        processor.process(start, out)
        # No render yet — input hasn't arrived.
        out.on_tool_use.assert_not_called()

        delta = StreamEvent(
            uuid="ev1", session_id="s1",
            event={
                "type": "content_block_delta",
                "index": 0,
                "delta": {
                    "type": "input_json_delta",
                    "partial_json": '{"command": "ls -la"}',
                },
            },
        )
        processor.process(delta, out)

        stop = StreamEvent(
            uuid="ev1", session_id="s1",
            event={"type": "content_block_stop", "index": 0},
        )
        processor.process(stop, out)
        out.on_tool_use.assert_called_once_with(
            "Bash", {"command": "ls -la"}, tool_use_id="toolu_001"
        )

    # ── AssistantMessage ─────────────────────────────────────────────────

    def test_assistant_message_text_block(self, processor, out):
        msg = AssistantMessage(
            content=[TextBlock(text="Hello world")],
            model="deepseek-v4-pro",
        )
        processor.process(msg, out)
        out.on_text_delta.assert_called_once_with("Hello world")
        out.newline.assert_called_once()

    def test_assistant_message_think_block(self, processor, out):
        msg = AssistantMessage(
            content=[ThinkingBlock(thinking="I should check...", signature="sig1")],
            model="deepseek-v4-pro",
        )
        processor.process(msg, out)
        out.on_thinking.assert_called_once_with("I should check...")

    def test_assistant_message_tool_use_block(self, processor, out):
        msg = AssistantMessage(
            content=[ToolUseBlock(id="tu1", name="Bash", input={"command": "pwd"})],
            model="deepseek-v4-pro",
        )
        processor.process(msg, out)
        out.on_tool_use.assert_called_once_with(
            "Bash", {"command": "pwd"}, tool_use_id="tu1"
        )

    def test_assistant_message_tool_result_block(self, processor, out):
        msg = AssistantMessage(
            content=[
                ToolResultBlock(
                    tool_use_id="tu1",
                    content="file1.txt\nfile2.txt",
                    is_error=False,
                )
            ],
            model="deepseek-v4-pro",
        )
        processor.process(msg, out)
        out.on_tool_result.assert_called_once_with("tu1", "file1.txt\nfile2.txt")

    def test_assistant_message_server_blocks_dont_crash(self, processor, out):
        """ServerToolUseBlock / ServerToolResultBlock should be handled gracefully."""
        from claude_agent_sdk import ServerToolResultBlock, ServerToolUseBlock
        msg = AssistantMessage(
            content=[
                ServerToolUseBlock(id="srv1", name="Skill", input={"skill": "test", "args": "foo"}),
                ServerToolResultBlock(tool_use_id="srv1", content="Skill launched"),
            ],
            model="deepseek-v4-pro",
        )
        # Should not raise — on_server_tool_use / on_server_tool_result called.
        processor.process(msg, out)
        assert out.on_server_tool_use.call_count >= 1

    # ── ResultMessage ────────────────────────────────────────────────────

    def test_result_message_success(self, processor, out):
        msg = ResultMessage(
            subtype="success",
            duration_ms=1000,
            duration_api_ms=800,
            is_error=False,
            num_turns=3,
            session_id="s1",
            result="Task done.",
            total_cost_usd=0.05,
        )
        processor.process(msg, out)
        out.on_result.assert_called_once_with("Task done.", cost=0.05, turns=3)
        out.separator.assert_called_once()

    def test_result_message_error(self, processor, out):
        msg = ResultMessage(
            subtype="error_max_budget_usd",
            duration_ms=500,
            duration_api_ms=400,
            is_error=True,
            num_turns=1,
            session_id="s1",
            result="Budget exceeded",
        )
        processor.process(msg, out)
        out.on_error.assert_called_once_with("Budget exceeded")

    # ── SystemMessage ────────────────────────────────────────────────────

    def test_system_message_task_started(self, processor, out):
        msg = SystemMessage(
            subtype="task_started",
            data={"task_id": "t1", "description": "Reviewing code..."},
        )
        processor.process(msg, out)
        out.on_system.assert_called_once_with(
            "task_started",
            {"task_id": "t1", "description": "Reviewing code..."},
        )

    def test_unknown_message_does_nothing(self, processor, out):
        class UnknownMsg:
            pass
        processor.process(UnknownMsg(), out)
        out.on_text_delta.assert_not_called()
