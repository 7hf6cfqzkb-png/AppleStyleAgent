"""
Integration smoke test — requires ANTHROPIC_API_KEY in the environment.

Run manually with:
    ANTHROPIC_API_KEY=... .venv/bin/pytest tests/test_integration.py -v -m integration
"""

import os

import pytest

from your_agent.core.agent import Agent
from your_agent.core.config import AgentConfig


@pytest.mark.skipif(
    not os.environ.get("ANTHROPIC_API_KEY"),
    reason="ANTHROPIC_API_KEY not set; integration test skipped",
)
@pytest.mark.integration
@pytest.mark.asyncio
async def test_agent_bash_and_remember(tmp_path):
    """Start an Agent, run a Bash command and use remember, verify success."""
    memory_dir = tmp_path / "memory"
    cfg = AgentConfig(
        memory_dir=memory_dir,
        permission_mode="dontAsk",
        max_turns=10,
    )
    async with Agent(cfg) as agent:
        result = await agent.run(
            "Run 'echo hello from agent'. Then remember a fact named 'smoke-test' "
            "with description 'Integration test result' and type 'project' and body "
            "'The integration smoke test passed.' Finally say DONE."
        )
        assert len(result) > 0, "Agent should return non-empty result"
        # Verify the memory was actually written
        mem_file = memory_dir / "smoke-test.md"
        assert mem_file.exists(), "remember tool should have written the memory file"
        content = mem_file.read_text()
        assert "smoke test" in content.lower()
