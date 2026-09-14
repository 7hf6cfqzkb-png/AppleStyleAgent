from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator

from claude_agent_sdk import (
    ClaudeSDKClient,
    ContextUsageResponse,
    InMemorySessionStore,
    ResultMessage,
)
from claude_agent_sdk.types import (
    AssistantMessage,
    ToolResultBlock,
    ToolUseBlock,
)

from your_agent.core.config import AgentConfig
from your_agent.tools.registry import build_options

logger = logging.getLogger(__name__)


class AgentError(Exception):
    """Base exception for Agent errors."""


class BudgetExhaustedError(AgentError):
    """Raised when the cost or turn budget has been exhausted."""

    def __init__(self, message: str, cost_usd: float | None = None):
        super().__init__(message)
        self.cost_usd = cost_usd


class Agent:
    """Embeddable agent wrapping claude-agent-sdk's ClaudeSDKClient.

    Usage::

        cfg = AgentConfig()
        async with Agent(cfg) as agent:
            result = await agent.run("Review MR !42 in my-org/my-project")
            print(result)
    """

    def __init__(self, config: AgentConfig):
        self.config = config
        self._client: ClaudeSDKClient | None = None

        # Validate memory directory is writable
        memory_dir = config.memory_dir
        memory_dir.mkdir(parents=True, exist_ok=True)
        if not os.access(str(memory_dir), os.W_OK):
            raise RuntimeError(
                f"Memory directory '{memory_dir}' is not writable. "
                f"Memory writes would be silently lost; refusing to start."
            )

    async def __aenter__(self) -> Agent:
        opts = build_options(
            self.config,
            can_use_tool=getattr(self, "_can_use_tool_callback", None),
        )
        # Apply session store if configured (defaults to InMemorySessionStore)
        opts.session_store = getattr(self.config, "session_store", None) or InMemorySessionStore()

        self._client = ClaudeSDKClient(options=opts)
        await self._client.connect()

        # Check browser MCP health (non-blocking on failure)
        if self.config.browser_enabled:
            try:
                status = await self._client.get_mcp_status()
                for srv in status.get("mcpServers", []):
                    if srv.get("name") == "browser" and srv.get("status") == "failed":
                        logger.warning(
                            "Browser MCP server failed to start: %s. Browser tools unavailable.",
                            srv.get("error", "unknown error"),
                        )
            except Exception as e:
                logger.warning("Could not check MCP status: %s", e)

        return self

    async def __aexit__(self, *exc) -> None:
        if self._client:
            await self._client.disconnect()

    async def run(self, prompt: str) -> str:
        """Execute a prompt and return the final text result."""
        if not self._client:
            raise AgentError("Agent not connected. Use 'async with Agent(cfg) as ...'")
        await self._client.query(prompt)
        async for msg in self._client.receive_response():
            if isinstance(msg, ResultMessage):
                if msg.is_error:
                    if msg.subtype == "error_max_budget_usd":
                        raise BudgetExhaustedError(
                            f"Budget exhausted: {msg.result or msg.subtype}",
                            cost_usd=msg.total_cost_usd,
                        )
                    raise AgentError(f"Agent error: {msg.result or msg.subtype}")
                return msg.result or ""
        return ""

    async def stream(self, prompt: str) -> AsyncIterator[dict]:
        """Execute a prompt, yielding each message as it arrives.

        Tracks sub-agent (Task tool) spawns/completions so the stream
        only ends when ALL sub-agent work is done.  A 300 s idle
        timeout serves as a last-resort safety net (e.g. sub-agent
        crash / transport stall).
        """
        if not self._client:
            raise AgentError("Agent not connected. Use 'async with Agent(cfg) as ...'")
        await self._client.query(prompt)

        import asyncio as _asyncio

        msg_iter = self._client.receive_messages()
        pending_subagents = 0
        idle_secs: float = 300.0
        while True:
            try:
                msg = await _asyncio.wait_for(
                    msg_iter.__anext__(), timeout=idle_secs,
                )
            except StopAsyncIteration:
                return
            except _asyncio.TimeoutError:
                return
            if isinstance(msg, ResultMessage) and msg.is_error:
                raise AgentError(f"Agent error: {msg.result or msg.subtype}")

            # Track sub-agent spawns / completions so we know when all
            # parallel work is finished.
            if isinstance(msg, AssistantMessage) and isinstance(msg.content, list):
                for block in msg.content:
                    if isinstance(block, ToolUseBlock) and block.name == "Task":
                        pending_subagents += 1
                        logger.debug("subagent +1 → pending=%d", pending_subagents)
                    elif isinstance(block, ToolResultBlock):
                        pending_subagents = max(0, pending_subagents - 1)
                        logger.debug("subagent -1 → pending=%d", pending_subagents)

            yield msg

            # Only return when every sub-agent has completed AND the
            # model has delivered its final ResultMessage.
            if isinstance(msg, ResultMessage) and msg.subtype == "success" and pending_subagents == 0:
                return

    async def context_usage(self) -> ContextUsageResponse:
        """Return current context usage statistics."""
        if not self._client:
            raise AgentError("Agent not connected.")
        return await self._client.get_context_usage()

    async def set_model(self, model: str) -> None:
        """Switch the model without restarting the agent. Context is preserved."""
        if not self._client:
            raise AgentError("Agent not connected.")
        await self._client.set_model(model)
        logger.info("agent set_model=%s", model)

    @property
    def client(self) -> ClaudeSDKClient | None:
        """Expose the underlying SDK client for external use."""
        return self._client
