import pytest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from your_agent.core.config import AgentConfig
from your_agent.core.agent import Agent


class TestAgentInit:
    def test_agent_init_accepts_config(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        agent = Agent(cfg)
        assert agent.config is cfg

    def test_memory_dir_not_writable_raises(self, monkeypatch, tmp_path):
        import stat
        readonly = tmp_path / "readonly"
        readonly.mkdir(mode=0o444)
        # On macOS, the directory is still writable by owner unless we change it
        # after creation. We'll simulate the check directly.
        cfg = AgentConfig(memory_dir=readonly)
        # Force the check to fail by making path.parent not writable
        readonly.chmod(0o444)
        try:
            with pytest.raises((PermissionError, OSError, RuntimeError)):
                # Agent.__init__ validates memory_dir is writable
                agent = Agent(cfg)
        finally:
            readonly.chmod(0o755)

    def test_agent_init_creates_memory_dir_if_missing(self, tmp_path):
        memory_dir = tmp_path / "new_memory"
        cfg = AgentConfig(memory_dir=memory_dir)
        agent = Agent(cfg)
        assert memory_dir.exists()
        assert memory_dir.is_dir()


class TestAgentContextUsage:
    @pytest.mark.asyncio
    async def test_context_usage_delegates_to_client(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        fake_usage = {
            "totalTokens": 5000,
            "maxTokens": 200000,
            "percentage": 2.5,
            "isAutoCompactEnabled": False,
            "autoCompactThreshold": 967000,
            "categories": [],
            "memoryFiles": [],
        }
        with patch("your_agent.core.agent.ClaudeSDKClient") as MockClient:
            mock_client = MockClient.return_value
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client.get_context_usage = AsyncMock(return_value=fake_usage)
            mock_client.connect = AsyncMock()
            mock_client.disconnect = AsyncMock()

            async with Agent(cfg) as agent:
                usage = await agent.context_usage()
                assert usage["totalTokens"] == 5000
                mock_client.get_context_usage.assert_awaited_once()
