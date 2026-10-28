from __future__ import annotations

import asyncio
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
from your_agent.core.turn_runtime import TurnState
from your_agent.tools.registry import build_options

logger = logging.getLogger(__name__)

# Idle timeout for the streaming message iterator, used when the AgentConfig
# does not declare one. Kept as a named constant so the effective value is
# discoverable and is not hard-coded at the `wait_for` call site.
_DEFAULT_STREAM_IDLE_TIMEOUT_SECS: float = 300.0

# Pump sentinels.  The long-lived pump is the *only* consumer of
# ``client.receive_messages()``; every turn reads from this queue instead.
# Two concurrent generators over the same SDK stream would split the frames
# between them (the second one would keep the first turn's leftovers).
_PUMP_END = object()


class _PumpFailure:
    """Terminal item the pump queues when the SDK stream raises."""

    __slots__ = ("error",)

    def __init__(self, error: BaseException):
        self.error = error


class AgentError(Exception):
    """Base exception for Agent errors."""


class BudgetExhaustedError(AgentError):
    """Raised when the cost or turn budget has been exhausted."""

    def __init__(self, message: str, cost_usd: float | None = None):
        super().__init__(message)
        self.cost_usd = cost_usd


class StreamIdleTimeoutError(AgentError):
    """Raised when the SDK message stream stalls past the idle timeout.

    Lets the caller tell "the turn finished normally" apart from "the stream
    was cut off mid-flight" — the previous silent ``return`` made a truncated
    turn indistinguishable from a completed one.
    """

    def __init__(self, timeout_secs: float, running: str = ""):
        detail = f" Still registered: {running}." if running else ""
        super().__init__(
            "Agent stream idle for more than "
            f"{timeout_secs:g}s — turn aborted, response is incomplete.{detail}"
        )
        self.timeout_secs = timeout_secs
        self.running = running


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
        # Single long-lived reader over the SDK stream.  Started lazily so
        # callers that only use ``context_usage`` / ``set_model`` never spawn
        # a consumer, and so an Agent built against a stub client in tests is
        # unaffected until it actually streams.
        self._queue: asyncio.Queue[object] | None = None
        self._pump_task: asyncio.Task | None = None
        self._pump_error: BaseException | None = None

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
        await self._stop_pump()
        if self._client:
            await self._client.disconnect()

    async def run(self, prompt: str) -> str:
        """Execute a prompt and return the final text result."""
        if not self._client:
            raise AgentError("Agent not connected. Use 'async with Agent(cfg) as ...'")
        result_text = ""
        async for msg in self.stream(prompt):
            if isinstance(msg, ResultMessage) and not msg.is_error:
                result_text = msg.result or ""
        return result_text

    # ── single long-lived pump ─────────────────────────────────────────

    def _ensure_pump(self) -> asyncio.Queue[object]:
        """Start the one reader over ``client.receive_messages()``."""
        if not self._client:
            raise AgentError("Agent not connected. Use 'async with Agent(cfg) as ...'")
        if self._queue is not None and self._pump_task is not None:
            if self._pump_task.done():
                # The SDK stream ended or broke.  Surface it instead of
                # silently handing the caller a queue nothing feeds.
                if self._pump_error is not None:
                    raise AgentError(
                        f"Agent message pump stopped: {self._pump_error}"
                    ) from self._pump_error
                raise AgentError("Agent message pump already finished")
            return self._queue

        self._queue = asyncio.Queue()
        self._pump_error = None
        self._pump_task = asyncio.create_task(
            self._pump(self._queue, self._client),
            name=f"agent-pump-{id(self):x}",
        )
        return self._queue

    async def _pump(self, queue: asyncio.Queue[object], client: ClaudeSDKClient) -> None:
        try:
            async for msg in client.receive_messages():
                await queue.put(msg)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - forwarded to the turn loop
            self._pump_error = exc
            logger.warning("Agent message pump failed: %r", exc)
            await queue.put(_PumpFailure(exc))
            return
        await queue.put(_PUMP_END)

    async def _stop_pump(self) -> None:
        task = self._pump_task
        queue = self._queue
        self._pump_task = None
        self._queue = None
        if task is None or task.done():
            return
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        except Exception:  # pragma: no cover - best effort teardown
            logger.debug("Agent pump raised during teardown", exc_info=True)
        # Wake any turn still blocked on the queue so it observes a normal
        # end instead of sitting until the idle timeout.
        if queue is not None:
            queue.put_nowait(_PUMP_END)

    def _discard_buffered_frames(self) -> None:
        """Drop frames left in the queue by a previous turn or segment.

        Frames already handed to the SDK reader cannot be identified as
        stale, but everything the pump has *already* queued predates this
        segment and must not be answered as if it belonged to it.
        """
        if self._queue is None:
            return
        dropped = 0
        while True:
            try:
                self._queue.get_nowait()
            except asyncio.QueueEmpty:
                break
            dropped += 1
        if dropped:
            logger.warning(
                "Agent dropped %d buffered frame(s) before starting a new segment",
                dropped,
            )

    async def stream(
        self,
        prompt: str,
        state: TurnState | None = None,
    ) -> AsyncIterator[dict]:
        """Execute a prompt, yielding each SDK message as it arrives.

        The stream ends only when :class:`TurnState` says the *turn* is
        over: a ``ResultMessage`` observed while no sub-agent is running.
        A result that arrives while a background sub-agent is still working
        is a segment boundary — the CLI will resume the query when the
        sub-agent finishes, and those continuation frames belong to the same
        turn.

        ``state`` lets the caller share the registry across segments (e.g.
        the ``[QUESTIONS]`` continuation).  When it is omitted a private
        :class:`TurnState` is created, so every caller gets the same
        completion rule.

        An idle timeout — ``AgentConfig.stream_idle_timeout`` — remains as a
        last-resort safety net; its message carries the registry contents so
        a timeout is diagnosable instead of an opaque integer.
        """
        if not self._client:
            raise AgentError("Agent not connected. Use 'async with Agent(cfg) as ...'")

        queue = self._ensure_pump()
        # Drain before sending the new prompt: anything still queued was
        # produced for the previous prompt.
        self._discard_buffered_frames()

        turn_state = state if state is not None else TurnState(
            session_id="", prompt=prompt,
        )
        turn_state.begin_segment()

        await self._client.query(prompt)

        idle_secs: float = float(
            getattr(
                self.config,
                "stream_idle_timeout",
                _DEFAULT_STREAM_IDLE_TIMEOUT_SECS,
            )
        )
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=idle_secs)
            except asyncio.TimeoutError:
                running = turn_state.describe_running()
                # Never return silently here: the caller cannot otherwise tell
                # a stalled turn from a completed one.
                logger.warning(
                    "Agent stream idle timeout after %.0fs "
                    "(turn_id=%s; %s) — aborting turn; downstream sees "
                    "an error, not a normal end.",
                    idle_secs,
                    turn_state.turn_id,
                    running,
                )
                turn_state.abandon_running()
                raise StreamIdleTimeoutError(idle_secs, running=running)

            if item is _PUMP_END:
                return
            if isinstance(item, _PumpFailure):
                raise AgentError(
                    f"Agent message pump failed: {item.error!r}"
                ) from item.error

            msg = item
            belongs_to_segment = turn_state.observe(msg)

            if isinstance(msg, ResultMessage) and msg.is_error:
                if msg.subtype == "error_max_budget_usd":
                    raise BudgetExhaustedError(
                        f"Budget exhausted: {msg.result or msg.subtype}",
                        cost_usd=msg.total_cost_usd,
                    )
                raise AgentError(f"Agent error: {msg.result or msg.subtype}")

            if not belongs_to_segment:
                # A result that arrived before this segment produced any
                # content does not end the turn (see TurnState._observe_result).
                # Swallow it: forwarding would emit a premature ``done`` and
                # persist a bogus zero-usage token row.
                continue

            yield msg

            if turn_state.is_finished():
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
