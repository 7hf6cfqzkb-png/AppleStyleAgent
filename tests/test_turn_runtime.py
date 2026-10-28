"""Turn lifecycle tests: sub-agent registry, long-lived pump, turn boundaries.

The SDK boundary is faked at ``ClaudeSDKClient`` (``query`` +
``receive_messages``); :class:`Agent` and :class:`TurnState` are the real
implementations.
"""

from __future__ import annotations

import asyncio

import pytest
from claude_agent_sdk.types import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
    TaskNotificationMessage,
    TaskStartedMessage,
    TaskUpdatedMessage,
    TextBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

from your_agent.core.agent import Agent, StreamIdleTimeoutError
from your_agent.core.config import AgentConfig
from your_agent.core.turn_runtime import (
    TurnRuntimeRegistry,
    TurnState,
    turn_runtimes,
)

_END = object()


# ── fake SDK boundary ──────────────────────────────────────────────────


class FakeClient:
    """One long-lived ``receive_messages`` generator, fed per ``query``.

    Mirrors the real client: a single consumer stream shared by all turns,
    and each ``query()`` appends that prompt's frames.
    """

    def __init__(self, scripts: list[list[object]]):
        self._scripts = scripts
        self._queue: asyncio.Queue[object] = asyncio.Queue()
        self.queries: list[str] = []

    async def query(self, prompt: str) -> None:
        index = len(self.queries)
        self.queries.append(prompt)
        for msg in self._scripts[index]:
            await self._queue.put(msg)

    async def receive_messages(self):
        while True:
            item = await self._queue.get()
            if item is _END:
                return
            yield item

    def close(self) -> None:
        self._queue.put_nowait(_END)


def _result(subtype: str = "success", *, is_error: bool = False) -> ResultMessage:
    return ResultMessage(
        subtype=subtype,
        duration_ms=1,
        duration_api_ms=1,
        is_error=is_error,
        num_turns=1,
        session_id="sdk-session",
        result="done",
    )


def _text(text: str) -> AssistantMessage:
    return AssistantMessage(content=[TextBlock(text=text)], model="test-model")


def _agent_tool_use(tool_use_id: str = "tu-1", name: str = "Agent") -> AssistantMessage:
    return AssistantMessage(
        content=[ToolUseBlock(id=tool_use_id, name=name, input={})],
        model="test-model",
    )


def _tool_result(tool_use_id: str = "tu-1") -> UserMessage:
    return UserMessage(content=[ToolResultBlock(tool_use_id=tool_use_id, content="ok")])


def _task_started(tool_use_id: str | None = "tu-1", task_id: str = "task-1") -> TaskStartedMessage:
    return TaskStartedMessage(
        subtype="task_started",
        data={},
        task_id=task_id,
        description="sub",
        uuid="uuid-1",
        session_id="sdk-session",
        tool_use_id=tool_use_id,
        task_type="local_agent",
    )


def _task_notification(
    tool_use_id: str | None = "tu-1",
    task_id: str = "task-1",
    status: str = "completed",
) -> TaskNotificationMessage:
    return TaskNotificationMessage(
        subtype="task_notification",
        data={},
        task_id=task_id,
        status=status,  # type: ignore[arg-type]
        output_file="",
        summary="done",
        uuid="uuid-2",
        session_id="sdk-session",
        tool_use_id=tool_use_id,
    )


def _make_agent(tmp_path, scripts: list[list[object]], **cfg) -> Agent:
    config = AgentConfig(memory_dir=tmp_path / "memory", **cfg)
    agent = Agent(config)
    agent._client = FakeClient(scripts)  # type: ignore[assignment]
    return agent


# ── TurnState ──────────────────────────────────────────────────────────


class TestTurnState:
    def test_result_while_subagent_running_does_not_finish(self):
        state = TurnState(session_id="s")
        state.begin_segment()

        state.observe(_agent_tool_use("tu-1"))
        assert len(state.running) == 1

        state.observe(_result())
        assert state.result_seen is False
        assert state.is_finished() is False

        state.observe(_task_notification("tu-1"))
        assert state.running == []
        assert state.is_finished() is False, "continuation result has not arrived yet"

        state.observe(_result())
        assert state.is_finished() is True

    def test_tool_result_in_user_message_retires_subagent(self):
        state = TurnState(session_id="s")
        state.observe(_agent_tool_use("tu-2"))
        state.observe(_result())  # segment result, sub-agent still running
        state.observe(_tool_result("tu-2"))
        assert state.running == []

    def test_task_started_binds_task_id_to_tool_use_id(self):
        state = TurnState(session_id="s")
        state.observe(_task_started(tool_use_id="tu-9", task_id="task-9"))
        assert "tu-9" in state.subagents
        assert state.task_index["task-9"] == "tu-9"

        # Notification carries only the task_id in some CLI versions.
        state.observe(_task_notification(tool_use_id=None, task_id="task-9"))
        assert state.running == []

    def test_task_updated_terminal_status_retires(self):
        state = TurnState(session_id="s")
        state.observe(_task_started(tool_use_id="tu-3", task_id="task-3"))
        state.observe(
            TaskUpdatedMessage(
                subtype="task_updated",
                data={},
                task_id="task-3",
                patch={},
                status="killed",
                session_id="sdk-session",
                uuid="u",
            )
        )
        assert state.running == []

    def test_new_subagent_resets_completion_signal(self):
        state = TurnState(session_id="s")
        state.observe(_text("working"))  # the segment produced content
        state.observe(_result())  # finished-looking
        assert state.is_finished() is True

        state.observe(_agent_tool_use("tu-4"))
        assert state.result_seen is False
        assert state.is_finished() is False

    def test_result_before_any_content_does_not_finish(self):
        state = TurnState(session_id="s", turn_id=42)
        state.begin_segment()

        # Resume handshake: a zero-usage result arrives before the model ran.
        assert state.observe(_result()) is False
        assert state.result_seen is False
        assert state.is_finished() is False

        state.observe(_text("the real answer"))
        assert state.observe(_result()) is True
        assert state.is_finished() is True

    def test_stream_event_counts_as_activity(self):
        state = TurnState(session_id="s")
        state.begin_segment()
        state.observe(
            StreamEvent(
                uuid="u",
                session_id="sdk-session",
                event={"type": "message_start", "message": {}},
            )
        )
        assert state.observe(_result()) is True
        assert state.is_finished() is True

    def test_describe_running_names_the_subagent(self):
        state = TurnState(session_id="s")
        state.observe(_agent_tool_use("tu-5"))
        description = state.describe_running()
        assert "Agent(tu-5)" in description

    def test_unknown_task_notification_is_ignored(self):
        state = TurnState(session_id="s")
        state.observe(_task_notification(tool_use_id="ghost", task_id="ghost-task"))
        assert state.subagents == {}


# ── registry ───────────────────────────────────────────────────────────


class TestTurnRuntimeRegistry:
    def test_second_begin_is_rejected(self):
        registry = TurnRuntimeRegistry()
        first = TurnState(session_id="s")
        second = TurnState(session_id="s")
        assert registry.try_begin(first) is True
        assert registry.try_begin(second) is False
        assert registry.is_busy("s") is True

        registry.end("s", second)  # wrong state: must not release
        assert registry.is_busy("s") is True

        registry.end("s", first)
        assert registry.is_busy("s") is False

    def test_finished_runner_is_reaped(self):
        async def scenario():
            registry = TurnRuntimeRegistry()
            state = TurnState(session_id="s")
            assert registry.try_begin(state) is True
            task = asyncio.create_task(asyncio.sleep(0))
            registry.bind_task("s", task)
            await task
            return registry.is_busy("s")

        assert asyncio.run(scenario()) is False


# ── Agent.stream ───────────────────────────────────────────────────────


class TestAgentStreamLifecycle:
    async def test_stream_waits_for_subagent_before_ending(self, tmp_path):
        scripts = [[
            _agent_tool_use("tu-1"),
            _result(),                      # arrives while the sub-agent runs
            _task_notification("tu-1"),
            _text("continuation"),
            _result(),                      # the continuation's own result
        ]]
        agent = _make_agent(tmp_path, scripts)
        state = TurnState(session_id="s", prompt="q")

        seen = [msg async for msg in agent.stream("q", state=state)]

        assert len(seen) == 5, "the early result must not end the turn"
        assert state.is_finished() is True

    async def test_stream_ignores_resume_handshake_result(self, tmp_path):
        """Installed-build failure: result on submit, answer 62s later.

        The first frame carries no content and no usage; it must neither end
        the turn nor be forwarded (forwarding would emit a premature done).
        """
        scripts = [[
            _result(),                      # resume handshake, zero content
            _text("the real answer"),
            _result(),
        ]]
        agent = _make_agent(tmp_path, scripts)
        state = TurnState(session_id="s", prompt="q")

        seen = [msg async for msg in agent.stream("q", state=state)]

        assert [type(m).__name__ for m in seen] == [
            "AssistantMessage",
            "ResultMessage",
        ]
        assert state.is_finished() is True

    async def test_second_turn_does_not_see_first_turns_frames(self, tmp_path):
        scripts = [
            [_text("answer-one"), _result()],
            [_text("answer-two"), _result()],
        ]
        agent = _make_agent(tmp_path, scripts)

        first = [msg async for msg in agent.stream("q1")]
        second = [msg async for msg in agent.stream("q2")]

        first_text = [b.text for m in first if isinstance(m, AssistantMessage) for b in m.content]
        second_text = [b.text for m in second if isinstance(m, AssistantMessage) for b in m.content]
        assert first_text == ["answer-one"]
        assert second_text == ["answer-two"]

    async def test_idle_timeout_names_running_subagent(self, tmp_path):
        scripts = [[_agent_tool_use("tu-7")]]  # then silence
        agent = _make_agent(tmp_path, scripts, stream_idle_timeout=0.05)
        state = TurnState(session_id="s", prompt="q")

        with pytest.raises(StreamIdleTimeoutError) as excinfo:
            async for _ in agent.stream("q", state=state):
                pass

        assert "tu-7" in str(excinfo.value)
        assert "Agent(tu-7)" in excinfo.value.running
        assert state.running == [], "abandoned sub-agents must not stay 'running'"
        await agent._stop_pump()

    async def test_questions_continuation_reuses_state_and_pump(self, tmp_path):
        """Two segments on one Agent share the registry and the single pump."""
        scripts = [
            [
                _agent_tool_use("tu-8"),
                _task_notification("tu-8"),
                _text("[QUESTIONS]"),
                _result(),
            ],
            [
                _agent_tool_use("tu-9"),
                _result(),               # segment-level result while tu-9 runs
                _task_notification("tu-9"),
                _text("after answers"),
                _result(),
            ],
        ]
        agent = _make_agent(tmp_path, scripts)
        state = TurnState(session_id="s", prompt="q")

        async for _ in agent.stream("phase-1", state=state):
            pass
        assert state.is_finished() is True

        async for _ in agent.stream("phase-3", state=state):
            pass
        assert state.is_finished() is True
        assert state.running == []
        assert [s.status for s in state.subagents.values()] == ["completed", "completed"]


def test_global_registry_exists():
    assert isinstance(turn_runtimes, TurnRuntimeRegistry)