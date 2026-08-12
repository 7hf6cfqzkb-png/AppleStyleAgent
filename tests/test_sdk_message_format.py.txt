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

from your_agent.service.ws import format_sdk_message


class TestFormatAssistantMessage:
    def test_text_block(self):
        msg = AssistantMessage(
            content=[TextBlock(text="Hello world")],
            model="claude-fable-5",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "assistant"
        assert result.text == "Hello world"

    def test_thinking_block(self):
        msg = AssistantMessage(
            content=[
                ThinkingBlock(thinking="Let me look at this...", signature="sig123")
            ],
            model="claude-fable-5",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "thinking"
        assert result.text == "Let me look at this..."

    def test_tool_use_block(self):
        msg = AssistantMessage(
            content=[
                ToolUseBlock(
                    id="tu_001", name="Read", input={"file_path": "/tmp/test.py"}
                )
            ],
            model="claude-fable-5",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "tool_call"
        assert result.tool == "Read"
        assert result.input == {"file_path": "/tmp/test.py"}
        assert result.tool_use_id == "tu_001"

    def test_server_tool_use_block(self):
        msg = AssistantMessage(
            content=[
                ServerToolUseBlock(id="stu_001", name="memory_read", input={"key": "x"})
            ],
            model="claude-fable-5",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "tool_call"
        assert result.tool == "memory_read"

    def test_mixed_content_emits_multiple_messages(self):
        """format_sdk_message on mixed content should yield one message per block.
        We test by checking that the first non-None result is correct;
        the full iteration is tested in the WebSocket integration."""
        msg = AssistantMessage(
            content=[
                ThinkingBlock(thinking="Hmm...", signature="sig123"),
                TextBlock(text="The answer is 42."),
            ],
            model="claude-fable-5",
        )
        # format_sdk_message processes the first unconsumed block
        r1 = format_sdk_message(msg)
        assert r1 is not None
        assert r1.type == "thinking"
        assert r1.text == "Hmm..."
        r2 = format_sdk_message(msg)
        assert r2 is not None
        assert r2.type == "assistant"
        assert r2.text == "The answer is 42."
        r3 = format_sdk_message(msg)
        assert r3 is None  # no more blocks

    def test_tool_result_block(self):
        msg = AssistantMessage(
            content=[ToolResultBlock(tool_use_id="tu_001", content="file contents")],
            model="claude-fable-5",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "tool_result"
        assert result.tool_use_id == "tu_001"
        assert result.output == "file contents"

    def test_server_tool_result_block(self):
        msg = AssistantMessage(
            content=[
                ServerToolResultBlock(tool_use_id="stu_001", content="memory data")
            ],
            model="claude-fable-5",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "tool_result"
        assert result.output == "memory data"

    def test_none_for_irrelevant_types(self):
        """SystemMessage, UserMessage, StreamEvent, ResultMessage (non-error)
        should return None — they don't produce UI stream messages."""
        assert format_sdk_message(SystemMessage(subtype="init", data={})) is None
        assert format_sdk_message(UserMessage(content="hello")) is None
        assert (
            format_sdk_message(StreamEvent(uuid="x", session_id="s", event={})) is None
        )
        assert (
            format_sdk_message(
                ResultMessage(
                    subtype="success",
                    duration_ms=100,
                    duration_api_ms=80,
                    is_error=False,
                    num_turns=1,
                    session_id="s",
                )
            )
            is None
        )

    def test_result_message_error(self):
        msg = ResultMessage(
            subtype="error_max_budget_usd",
            duration_ms=100,
            duration_api_ms=80,
            is_error=True,
            num_turns=1,
            session_id="s",
            total_cost_usd=5.50,
            result="Budget exhausted",
        )
        result = format_sdk_message(msg)
        assert result is not None
        assert result.type == "error"
        assert "Budget exhausted" in result.message
        assert result.cost_usd == 5.50
