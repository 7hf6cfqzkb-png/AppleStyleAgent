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

        Uses receive_messages() instead of receive_response() so the
        stream does NOT terminate at the first ResultMessage.  Sub-agents
        (Task tool) produce additional messages after the initial
        ResultMessage — receive_response() would drop them.

        Dynamic idle timeout keyed to stop_reason:
          - tool_use  → 120 s  (a long-running Bash/Read/Write may gap)
          - end_turn  →   5 s  (turn finished; only trailing messages left)
          - (initial) →  30 s  (waiting for the first response)
        This prevents prematurely ending the stream while the model is
        still iterating on tools (e.g. generating Excel files).
        """
        if not self._client:
            raise AgentError("Agent not connected. Use 'async with Agent(cfg) as ...'")
        await self._client.query(prompt)

        import asyncio as _asyncio

        msg_iter = self._client.receive_messages()
        idle_secs: float = 30.0  # initial idle timeout
        while True:
            try:
                msg = await _asyncio.wait_for(
                    msg_iter.__anext__(), timeout=idle_secs,
                )
            except StopAsyncIteration:
                return
            except _asyncio.TimeoutError:
                # No messages for idle_secs — conversation is done
                return
            if isinstance(msg, ResultMessage) and msg.is_error:
                raise AgentError(f"Agent error: {msg.result or msg.subtype}")
            yield msg
            # Dynamic timeout: while the model is still calling tools,
            # give it a long grace period.  Once the turn ends (end_turn
            # or a success ResultMessage), shorten to catch only trailing
            # messages before returning.
            stop_reason = getattr(msg, "stop_reason", None)
            if stop_reason == "tool_use":
                idle_secs = 120.0
            elif stop_reason == "end_turn":
                idle_secs = 60.0
            elif isinstance(msg, ResultMessage) and msg.subtype == "success":
                idle_secs = 5.0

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
