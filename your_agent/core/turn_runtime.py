"""Turn identity and lifecycle for a single user question.

A *turn* is one accepted user prompt.  The SDK ends a single query with a
``ResultMessage``, but a query that spawned background sub-agents is resumed
by the CLI when those sub-agents finish: several ResultMessage frames belong
to the same logical turn.  Treating the first ResultMessage as "the turn is
over" is what desynchronised the answer from the question — the continuation
was consumed by the *next* prompt.

This module supplies the missing first-class object:

``SubagentState``
    One spawned sub-agent, keyed by ``tool_use_id`` whenever the protocol
    provides one (``task_id`` is the fallback key).

``TurnState``
    The registry plus the completion rule for one turn: a turn is finished
    only when a ResultMessage has arrived *and* no sub-agent is still
    running.  Observation is synchronous; the class holds no I/O.

``TurnRuntime`` / ``TurnRuntimeRegistry``
    Per-session ownership of the active turn, so the busy check is a
    *session* property rather than a property of whichever WebSocket
    connection happened to send the prompt.

The registry is intentionally synchronous.  Its critical sections contain no
``await``, so under asyncio's single-threaded event loop a
check-then-set is atomic.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from claude_agent_sdk.types import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
    TaskNotificationMessage,
    TaskProgressMessage,
    TaskStartedMessage,
    TaskUpdatedMessage,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

logger = logging.getLogger(__name__)

# Tool names that spawn a sub-agent.  Current CLI releases emit ``Agent``;
# older ones emitted ``Task``.  Both are accepted so the registry does not
# depend on a version-specific spelling.
SUBAGENT_TOOL_NAMES: frozenset[str] = frozenset({"Agent", "Task"})

TERMINAL_TASK_STATUSES: frozenset[str] = frozenset(
    {"completed", "failed", "stopped", "killed"}
)


@dataclass
class SubagentState:
    """One sub-agent spawn, from announcement to terminal notification."""

    key: str
    name: str
    started_at: float = field(default_factory=time.monotonic)
    tool_use_id: str | None = None
    task_id: str | None = None
    parent_tool_use_id: str | None = None
    status: str = "running"

    def describe(self) -> str:
        elapsed = max(0.0, time.monotonic() - self.started_at)
        ident = self.tool_use_id or self.task_id or self.key
        return f"{self.name}({ident}) running {elapsed:.0f}s"


@dataclass
class TurnState:
    """Identity and lifecycle of one accepted user prompt."""

    session_id: str
    prompt: str = ""
    turn_id: int | None = None
    client_msg_id: str | None = None
    started_at: float = field(default_factory=time.monotonic)
    subagents: dict[str, SubagentState] = field(default_factory=dict)
    task_index: dict[str, str] = field(default_factory=dict)
    # True only for a ResultMessage observed while nothing is running.
    # A result that arrives ahead of a still-running sub-agent is a segment
    # boundary, not the end of the turn.
    result_seen: bool = False
    error_seen: bool = False
    # Whether the current segment has produced anything at all.  The CLI can
    # emit a ResultMessage before the submitted prompt has run (observed when
    # an installed app resumes a conversation: a zero-usage result arrives on
    # submit, then the real turn starts seconds later).  Accepting it ends the
    # turn before the user's question was ever answered, so a result only
    # counts once this flag is set.  Reset per segment in begin_segment().
    activity_seen: bool = False
    # Thinking text is accumulated here for the caller to persist once per
    # turn instead of once per block.
    thinking_chunks: list[str] = field(default_factory=list)

    def begin_segment(self) -> None:
        """Start a new SDK query segment (initial prompt or continuation)."""
        self.result_seen = False
        self.activity_seen = False

    @property
    def running(self) -> list[SubagentState]:
        return [s for s in self.subagents.values() if s.status == "running"]

    def is_finished(self) -> bool:
        return self.result_seen and not self.running

    def describe_running(self) -> str:
        running = self.running
        if not running:
            return "no sub-agents running"
        return "; ".join(s.describe() for s in running)

    def abandon_running(self) -> None:
        """Mark every running sub-agent abandoned (used on idle timeout)."""
        for sub in self.running:
            sub.status = "abandoned"

    # ── observation ────────────────────────────────────────────────────

    def observe(self, msg: Any) -> bool:
        """Update the registry from one SDK message.  Never raises.

        Returns ``True`` when the frame belongs to the current segment and
        should be forwarded to the caller, ``False`` for a stale result that
        must neither be yielded nor treated as this turn's completion.
        """
        try:
            if isinstance(msg, AssistantMessage):
                self._observe_assistant(msg)
            elif isinstance(msg, StreamEvent):
                self._observe_stream_event(msg)
            elif isinstance(msg, UserMessage):
                self._observe_user(msg)
            elif isinstance(msg, TaskStartedMessage):
                self._register_task_start(msg)
            elif isinstance(msg, TaskNotificationMessage):
                self._retire(
                    tool_use_id=msg.tool_use_id,
                    task_id=msg.task_id,
                    status=msg.status or "completed",
                )
            elif isinstance(msg, TaskUpdatedMessage):
                key = self.task_index.get(msg.task_id)
                if key is not None and msg.status in TERMINAL_TASK_STATUSES:
                    self._retire(task_id=msg.task_id, status=str(msg.status))
                elif key is not None and msg.status == "running":
                    sub = self.subagents.get(key)
                    if sub is not None:
                        sub.status = "running"
            elif isinstance(msg, TaskProgressMessage):
                key = self.task_index.get(msg.task_id)
                if key is None and msg.tool_use_id:
                    key = self.task_index.get(msg.tool_use_id)
                sub = self.subagents.get(key) if key else None
                if sub is not None and sub.status == "running":
                    # Progress proves the task is alive; nothing else to do.
                    sub.status = "running"
            elif isinstance(msg, ResultMessage):
                return self._observe_result(msg)
        except Exception:  # pragma: no cover - defensive, must never break a turn
            logger.exception("TurnState.observe failed for %s", type(msg).__name__)
        return True

    def _observe_stream_event(self, msg: StreamEvent) -> None:
        """A partial API event proves the submitted prompt reached the model."""
        event = msg.event if isinstance(msg.event, dict) else {}
        kind = event.get("type")
        if isinstance(kind, str) and kind.startswith(("message_", "content_block_")):
            self.activity_seen = True

    def _observe_assistant(self, msg: AssistantMessage) -> None:
        content = msg.content
        if not isinstance(content, list):
            return
        if content:
            self.activity_seen = True
        parent_id = getattr(msg, "parent_tool_use_id", None)
        for block in content:
            if isinstance(block, ToolUseBlock):
                if block.name in SUBAGENT_TOOL_NAMES:
                    self._register(
                        tool_use_id=block.id or None,
                        name=block.name,
                        parent_tool_use_id=parent_id,
                    )
            elif isinstance(block, ToolResultBlock):
                # Defensive: the protocol puts tool_result in user messages,
                # but honour it wherever it appears.
                self._retire(tool_use_id=block.tool_use_id)

    def _observe_user(self, msg: UserMessage) -> None:
        content = msg.content
        if isinstance(content, str):
            return
        if not isinstance(content, list):
            return
        for block in content:
            if isinstance(block, ToolResultBlock):
                self._retire(tool_use_id=block.tool_use_id)
            elif isinstance(block, dict) and block.get("type") == "tool_result":
                self._retire(tool_use_id=block.get("tool_use_id"))

    def _observe_result(self, msg: ResultMessage) -> bool:
        if msg.is_error:
            self.error_seen = True
            self.result_seen = not self.running
            return True
        if not self.activity_seen:
            # Observed on an installed build: after resuming a conversation,
            # the CLI answers the submitted prompt with an empty, zero-usage
            # result before the model has produced anything.  Ending the turn
            # here silently drops the real answer, so such a frame is not a
            # completion signal.  If the CLI never produces content, the idle
            # timeout still surfaces an error frame instead of a silent done.
            usage = msg.usage if isinstance(msg.usage, dict) else {}
            tokens = sum(
                v for v in usage.values() if isinstance(v, (int, float))
            )
            logger.warning(
                "ignoring result before any content in this segment "
                "(turn_id=%s subtype=%s num_turns=%s duration_ms=%s "
                "usage_tokens=%s model_usage=%s); the turn stays open",
                self.turn_id,
                msg.subtype,
                msg.num_turns,
                msg.duration_ms,
                tokens,
                bool(getattr(msg, "model_usage", None)),
            )
            return False
        # A result observed while a sub-agent is still running belongs to a
        # segment, not to the turn.  Waiting for the continuation result is
        # what keeps the stream from ending before the sub-agent's reply.
        self.result_seen = not self.running
        return True

    def _register_task_start(self, msg: TaskStartedMessage) -> None:
        key = self._register(
            tool_use_id=msg.tool_use_id,
            name=msg.task_type or "Task",
            task_id=msg.task_id,
        )
        self.task_index[msg.task_id] = key
        if msg.tool_use_id:
            self.task_index[msg.tool_use_id] = key

    def _register(
        self,
        *,
        tool_use_id: str | None,
        name: str,
        task_id: str | None = None,
        parent_tool_use_id: str | None = None,
    ) -> str:
        key = tool_use_id or task_id or f"subagent-{uuid.uuid4().hex[:12]}"
        existing = self.subagents.get(key)
        if existing is not None:
            if task_id:
                existing.task_id = task_id
            existing.status = "running"
        else:
            self.subagents[key] = SubagentState(
                key=key,
                name=name,
                tool_use_id=tool_use_id,
                task_id=task_id,
                parent_tool_use_id=parent_tool_use_id,
            )
        # New work invalidates any completion signal seen earlier in this
        # segment: the turn must not end until this task reports back.
        self.result_seen = False
        return key

    def _retire(
        self,
        *,
        tool_use_id: str | None = None,
        task_id: str | None = None,
        status: str = "completed",
    ) -> None:
        key: str | None = None
        for candidate in (tool_use_id, task_id):
            if candidate and candidate in self.subagents:
                key = candidate
                break
        if key is None and task_id:
            key = self.task_index.get(task_id)
        if key is None and tool_use_id:
            key = self.task_index.get(tool_use_id)
        if key is None and not self.subagents:
            # Unknown task identity with nothing registered: nothing to do.
            return
        if key is None:
            logger.warning(
                "task notification for unknown sub-agent (tool_use_id=%s task_id=%s); "
                "registry holds %d entries",
                tool_use_id,
                task_id,
                len(self.subagents),
            )
            return
        sub = self.subagents.get(key)
        if sub is None:
            return
        sub.status = status if status in TERMINAL_TASK_STATUSES else "completed"
        if task_id:
            self.task_index.setdefault(task_id, key)
        if tool_use_id:
            self.task_index.setdefault(tool_use_id, key)


class TurnRuntime:
    """Active turn for one session."""

    def __init__(self, session_id: str):
        self.session_id = session_id
        self.active: TurnState | None = None
        self.task: asyncio.Task | None = None

    def is_busy(self) -> bool:
        self._reap_finished_task()
        return self.active is not None

    def begin(self, state: TurnState) -> bool:
        """Claim the session for *state*.  False if a turn is in flight."""
        self._reap_finished_task()
        if self.active is not None:
            return False
        self.active = state
        self.task = None
        return True

    def bind_task(self, task: asyncio.Task | None) -> None:
        self.task = task

    def end(self, state: TurnState | None = None) -> None:
        """Release the session.  No-op if *state* is no longer the active turn."""
        if state is not None and self.active is not state:
            return
        self.active = None
        self.task = None

    def peek(self) -> TurnState | None:
        self._reap_finished_task()
        return self.active

    def _reap_finished_task(self) -> None:
        # A crashed/returned runner must not hold the session busy forever.
        if self.active is None or self.task is None:
            return
        if self.task.done():
            logger.warning(
                "turn runner for session %s finished without releasing the turn "
                "(turn_id=%s) — releasing defensively",
                self.session_id,
                self.active.turn_id,
            )
            self.active = None
            self.task = None


class TurnRuntimeRegistry:
    """Session-indexed runtimes.  One instance per process (see module docs)."""

    def __init__(self) -> None:
        self._runtimes: dict[str, TurnRuntime] = {}

    def get(self, session_id: str) -> TurnRuntime:
        runtime = self._runtimes.get(session_id)
        if runtime is None:
            runtime = TurnRuntime(session_id)
            self._runtimes[session_id] = runtime
        return runtime

    def try_begin(self, state: TurnState) -> bool:
        return self.get(state.session_id).begin(state)

    def bind_task(self, session_id: str, task: asyncio.Task | None) -> None:
        self.get(session_id).bind_task(task)

    def end(self, session_id: str, state: TurnState | None = None) -> None:
        runtime = self._runtimes.get(session_id)
        if runtime is not None:
            runtime.end(state)
            if runtime.active is None:
                self._runtimes.pop(session_id, None)

    def is_busy(self, session_id: str) -> bool:
        runtime = self._runtimes.get(session_id)
        return runtime.is_busy() if runtime is not None else False

    def peek(self, session_id: str) -> TurnState | None:
        runtime = self._runtimes.get(session_id)
        return runtime.peek() if runtime is not None else None


# Process-wide registry: sessions outlive individual WebSocket connections.
turn_runtimes = TurnRuntimeRegistry()