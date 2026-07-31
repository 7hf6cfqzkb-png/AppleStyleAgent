import pytest
from your_agent.memory.tools import build_memory_tools


class TestBuildMemoryTools:
    def test_returns_two_tools(self, tmp_memory_dir):
        tools = build_memory_tools(tmp_memory_dir)
        assert len(tools) == 2

    def test_tool_names_are_remember_and_forget(self, tmp_memory_dir):
        tools = build_memory_tools(tmp_memory_dir)
        names = {t.name for t in tools}
        assert names == {"remember", "forget"}

    def test_remember_tool_accepts_dict_and_returns_content(self, tmp_memory_dir):
        tools = build_memory_tools(tmp_memory_dir)
        remember_tool = next(t for t in tools if t.name == "remember")
        import asyncio
        result = asyncio.run(remember_tool.handler({
            "name": "test-fact",
            "description": "A test fact",
            "type": "reference",
            "body": "Test body content.",
        }))
        assert "content" in result
        assert not result.get("is_error")

    def test_forget_tool_accepts_name_and_removes(self, tmp_memory_dir):
        tools = build_memory_tools(tmp_memory_dir)
        remember_tool = next(t for t in tools if t.name == "remember")
        forget_tool = next(t for t in tools if t.name == "forget")
        import asyncio
        asyncio.run(remember_tool.handler({
            "name": "temporary",
            "description": "Will be removed",
            "type": "reference",
            "body": "Temp.",
        }))
        result = asyncio.run(forget_tool.handler({"name": "temporary"}))
        assert "content" in result
