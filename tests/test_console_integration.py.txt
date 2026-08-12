"""
Integration test for the interactive console — requires ANTHROPIC_API_KEY.

Run manually with:
    ANTHROPIC_API_KEY=... .venv/bin/pytest tests/test_console_integration.py -v -m integration
"""

import pytest

from your_agent.cli.config import ConsoleConfig
from your_agent.cli.console import Console
from your_agent.core.agent import Agent
from your_agent.core.config import AgentConfig


@pytest.mark.integration
@pytest.mark.asyncio
async def test_console_send_and_display(tmp_path):
    """Verify that _send_and_display sends a prompt and gets a response."""
    cfg = ConsoleConfig(
        permission_mode="dontAsk",
        max_turns=5,
    )
    agent_cfg = AgentConfig(
        memory_dir=tmp_path / "memory",
        permission_mode="dontAsk",
        max_turns=5,
    )

    console = Console(console_config=cfg, agent_config=agent_cfg)

    async with Agent(agent_cfg) as agent:
        console._agent = agent
        await console._send_and_display(
            "Say 'hello from console' and nothing else."
        )
        assert console._output is not None


@pytest.mark.integration
@pytest.mark.asyncio
async def test_console_with_memory(tmp_path):
    """Verify that the console agent can use the remember tool."""
    cfg = ConsoleConfig(
        permission_mode="dontAsk",
        max_turns=10,
    )
    agent_cfg = AgentConfig(
        memory_dir=tmp_path / "memory",
        permission_mode="dontAsk",
        max_turns=10,
    )

    console = Console(console_config=cfg, agent_config=agent_cfg)

    async with Agent(agent_cfg) as agent:
        console._agent = agent
        await console._send_and_display(
            "Remember a fact named 'console-test' with description "
            "'Console integration test' and type 'project' and body "
            "'The console integration test ran successfully.' "
            "Then say DONE."
        )
        # Verify memory was written
        mem_file = tmp_path / "memory" / "console-test.md"
        assert mem_file.exists()
        content = mem_file.read_text()
        assert "console integration" in content.lower()
