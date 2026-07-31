import pytest
from unittest.mock import MagicMock

from claude_agent_sdk import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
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

    def test_stream_event_tool_use_start(self, processor, out):
        msg = StreamEvent(
            uuid="ev1",
            session_id="s1",
            event={
                "type": "content_block_start",
                "content_block": {
                    "type": "tool_use",
                    "name": "Bash",
                    "input": {"command": "ls"},
                },
            },
        )
        processor.process(msg, out)
        out.on_tool_use.assert_called_once_with("Bash", {})

    def test_stream_event_ignores_non_delta(self, processor, out):
        msg = StreamEvent(
            uuid="ev1",
            session_id="s1",
            event={"type": "ping"},
        )
        processor.process(msg, out)
        out.on_text_delta.assert_not_called()
        out.on_tool_use.assert_not_called()

    def test_assistant_message_text_block(self, processor, out):
        msg = AssistantMessage(
            content=[TextBlock(text="Hello world")],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_text_delta.assert_called_once_with("Hello world")
        out.newline.assert_called_once()

    def test_assistant_message_think_block(self, processor, out):
        msg = AssistantMessage(
            content=[ThinkingBlock(thinking="I should check...", signature="sig1")],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_thinking.assert_called_once_with("I should check...")

    def test_assistant_message_tool_use_block(self, processor, out):
        msg = AssistantMessage(
            content=[ToolUseBlock(id="tu1", name="Bash", input={"command": "pwd"})],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_tool_use.assert_called_once_with("Bash", {"command": "pwd"})

    def test_assistant_message_tool_result_block(self, processor, out):
        msg = AssistantMessage(
            content=[
                ToolResultBlock(
                    tool_use_id="tu1",
                    content="file1.txt\nfile2.txt",
                    is_error=False,
                )
            ],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_tool_result.assert_called_once_with("tu1", "file1.txt\nfile2.txt")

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

    def test_system_message_task_started(self, processor, out):
        from claude_agent_sdk import SystemMessage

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
