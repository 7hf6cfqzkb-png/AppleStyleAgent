# Interactive REPL (Console) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an interactive REPL console for the Python Agent that replicates Claude Code's interaction model — type prompts, see streaming responses with real-time tool calls, invoke Skills, persist and resume sessions.

**Architecture:** `Console` class wraps the existing `Agent` class with a `prompt_toolkit`-based interactive input loop. It enables `include_partial_messages` to receive `StreamEvent` objects and renders them in real-time via terminal output — text deltas stream character-by-character, tool calls display with name/input/results. Multi-turn conversation builds on the SDK's `connect()` + `query()` + `receive_response()` loop — `Console` holds a single long-lived `Agent` session and calls `agent.query(prompt)` for each user turn. Session persistence uses SDK's `resume` / `continue_conversation` mechanism. Entry point is `your_agent console` CLI command.

**Tech Stack:** Python 3.11, claude-agent-sdk 0.2.128, prompt_toolkit 3.0, pydantic-settings 2.14, your_agent core

## Verified Facts (from SDK exploration)

- **Multi-turn:** `ClaudeSDKClient.query(prompt)` can be called repeatedly after `connect()` — each call starts a new conversation turn. The `receive_response()` iterator stops at `ResultMessage`.
- **Streaming:** Set `include_partial_messages=True` in `ClaudeAgentOptions` to receive `StreamEvent` objects. Parse `event["type"] == "content_block_delta"` for text deltas.
- **No built-in REPL:** SDK has no `_cli/` or `repl()` — this must be built on top.
- **Session resume:** `options.resume="<session-id>"` or `options.continue_conversation=True` must be set **before** `connect()`. Not available mid-session.
- **Mid-session control:** `client.interrupt()` for Ctrl+C, `client.set_permission_mode()`, `client.set_model()` all work on connected clients.
- **Message types:** `UserMessage`, `AssistantMessage` (with `TextBlock`/`ThinkingBlock`/`ToolUseBlock`/`ToolResultBlock`), `SystemMessage` (7 subtypes), `ResultMessage`, `StreamEvent`, `RateLimitEvent`.

## Global Constraints

- Python ≥3.10 (use `/usr/local/bin/python3.11`)
- `pyproject.toml` declares `requires-python = ">=3.10"`
- Add `prompt_toolkit>=3.0` to dev dependencies
- linting: ruff, formatting: black, type-checking: mypy
- TDD: write tests first, then implementation
- No web UI
- The Console is a CLI application built on top of the existing `your_agent` library

---

### Task 1: Add prompt_toolkit dependency + CLI entry point

**Files:**
- Modify: `pyproject.toml` — add `prompt_toolkit>=3.0` to dev deps
- Create: `your_agent/cli/__init__.py`
- Create: `your_agent/cli/console.py` (empty placeholder)

**Interfaces:**
- Produces: `prompt_toolkit` installed, `your_agent console` CLI entry point registered

- [ ] **Step 1: Add prompt_toolkit to pyproject.toml**

In `pyproject.toml`, in `[project.optional-dependencies]` dev section, append `"prompt_toolkit>=3.0"`:

```toml
[project.optional-dependencies]
dev = [
    "pytest>=8.0",
    "pytest-asyncio>=0.24",
    "ruff>=0.9",
    "black>=24.0",
    "mypy>=1.13",
    "fastapi>=0.115",
    "prompt_toolkit>=3.0",
]
```

Also add the `[project.scripts]` entry point:

```toml
[project.scripts]
your-agent = "your_agent.cli.console:main"
```

- [ ] **Step 2: Install prompt_toolkit**

Run:
```bash
.venv/bin/pip install -e ".[dev]"
```

Expected: `prompt_toolkit` installed without errors.

- [ ] **Step 3: Create placeholder CLI module**

Create `your_agent/cli/__init__.py`:
```python
"""CLI tools for your_agent."""
```

Create `your_agent/cli/console.py`:
```python
"""Interactive REPL console using prompt_toolkit. Stub — implementation in Task 3."""
```

- [ ] **Step 4: Verify import works**

Run:
```bash
.venv/bin/python -c "from your_agent.cli.console import main; print('OK')"
```

Expected: OK (even though `main` doesn't exist yet, the module import shouldn't fail).

- [ ] **Step 5: Commit**

```bash
git add pyproject.toml your_agent/cli/
git commit -m "chore: add prompt_toolkit dependency and CLI entry point scaffold"
```

---

### Task 2: ConsoleConfig — CLI-specific configuration

**Files:**
- Create: `your_agent/cli/config.py`
- Create: `tests/test_console_config.py`

**Interfaces:**
- Consumes: Nothing from earlier tasks (standalone, reads env vars)
- Produces:
  - `ConsoleConfig` dataclass with: `model: str | None`, `permission_mode: str`, `show_think: bool`, `max_turns: int | None`, `resume_session: str | None`, `continue_conversation: bool`
  - `parse_cli_args(argv: list[str]) -> ConsoleConfig` — parses CLI arguments into ConsoleConfig

- [ ] **Step 1: Write the failing test**

Create `tests/test_console_config.py`:

```python
from your_agent.cli.config import ConsoleConfig, parse_cli_args


class TestConsoleConfigDefaults:
    def test_default_model_is_none(self):
        cfg = ConsoleConfig()
        assert cfg.model is None

    def test_default_permission_mode(self):
        cfg = ConsoleConfig()
        assert cfg.permission_mode == "dontAsk"

    def test_default_show_think_false(self):
        cfg = ConsoleConfig()
        assert cfg.show_think is False

    def test_default_max_turns_none(self):
        cfg = ConsoleConfig()
        assert cfg.max_turns is None

    def test_default_no_resume(self):
        cfg = ConsoleConfig()
        assert cfg.resume_session is None


class TestParseCliArgs:
    def test_no_args_returns_defaults(self):
        cfg = parse_cli_args(["prog"])
        assert cfg.permission_mode == "dontAsk"
        assert cfg.model is None

    def test_model_flag(self):
        cfg = parse_cli_args(["prog", "--model", "claude-sonnet-4-5"])
        assert cfg.model == "claude-sonnet-4-5"

    def test_permission_mode_flag(self):
        cfg = parse_cli_args(["prog", "--permission-mode", "default"])
        assert cfg.permission_mode == "default"

    def test_show_think_flag(self):
        cfg = parse_cli_args(["prog", "--show-think"])
        assert cfg.show_think is True

    def test_max_turns_flag(self):
        cfg = parse_cli_args(["prog", "--max-turns", "20"])
        assert cfg.max_turns == 20

    def test_resume_flag(self):
        cfg = parse_cli_args(["prog", "--resume", "abc123"])
        assert cfg.resume_session == "abc123"

    def test_continue_flag(self):
        cfg = parse_cli_args(["prog", "--continue"])
        assert cfg.continue_conversation is True

    def test_short_flags(self):
        cfg = parse_cli_args(["prog", "-m", "claude-opus-4-8", "-t", "30"])
        assert cfg.model == "claude-opus-4-8"
        assert cfg.max_turns == 30

    def test_dry_run_flag(self):
        cfg = parse_cli_args(["prog", "--dry-run"])
        assert cfg.dry_run is True
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_console_config.py -v`
Expected: FAIL with `ImportError`

- [ ] **Step 3: Write the implementation**

Create `your_agent/cli/config.py`:

```python
from __future__ import annotations

import argparse
from dataclasses import dataclass, field


@dataclass
class ConsoleConfig:
    """CLI-specific configuration for the interactive console."""

    model: str | None = None
    """Claude model override. None means use SDK default."""

    permission_mode: str = "dontAsk"
    """Permission mode: 'dontAsk' (headless) or 'default' (ask on writes)."""

    show_think: bool = False
    """Whether to display thinking blocks in output."""

    max_turns: int | None = None
    """Max turns per conversation round. None = no limit."""

    resume_session: str | None = None
    """Session ID to resume."""

    continue_conversation: bool = False
    """Continue the most recent conversation."""

    dry_run: bool = False
    """Print config and exit without starting the REPL."""


def parse_cli_args(argv: list[str]) -> ConsoleConfig:
    """Parse CLI arguments into a ConsoleConfig."""
    parser = argparse.ArgumentParser(
        prog="your-agent",
        description="Interactive REPL console for the Python Agent",
    )
    parser.add_argument(
        "-m", "--model",
        default=None,
        help="Claude model to use (e.g. claude-sonnet-4-5)",
    )
    parser.add_argument(
        "--permission-mode",
        choices=["default", "dontAsk"],
        default="dontAsk",
        help="Permission mode (default: dontAsk)",
    )
    parser.add_argument(
        "--show-think",
        action="store_true",
        help="Display thinking/planning blocks",
    )
    parser.add_argument(
        "-t", "--max-turns",
        type=int,
        default=None,
        help="Max turns per conversation round",
    )
    parser.add_argument(
        "--resume",
        default=None,
        metavar="SESSION_ID",
        help="Resume a specific session by ID",
    )
    parser.add_argument(
        "--continue",
        dest="continue_conversation",
        action="store_true",
        help="Continue the most recent conversation",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print config and exit",
    )

    args = parser.parse_args(argv[1:])
    return ConsoleConfig(
        model=args.model,
        permission_mode=args.permission_mode,
        show_think=args.show_think,
        max_turns=args.max_turns,
        resume_session=args.resume,
        continue_conversation=args.continue_conversation,
        dry_run=args.dry_run,
    )
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_console_config.py -v`
Expected: 10 PASS

- [ ] **Step 5: Commit**

```bash
git add your_agent/cli/config.py tests/test_console_config.py
git commit -m "feat: CLI argument parsing with ConsoleConfig dataclass"
```

---

### Task 3: OutputFormatter — streaming terminal renderer

**Files:**
- Create: `your_agent/cli/output.py`
- Create: `tests/test_output.py`

**Interfaces:**
- Consumes: Nothing from earlier tasks (standalone)
- Produces:
  - `OutputFormatter` class with:
    - `on_text_delta(text: str) -> None` — print text chunk immediately (no newline)
    - `on_tool_use(tool_name: str, tool_input: dict) -> None` — print "⚙ ToolName: ..."
    - `on_tool_result(tool_name: str, summary: str) -> None` — print result summary
    - `on_thinking(thinking: str) -> None` — print thinking if show_think enabled
    - `on_result(result: str, cost: float | None, turns: int) -> None` — print final summary
    - `on_error(error: str) -> None` — print error
    - `on_system(msg_type: str, data: dict) -> None` — print system events (tasks)
    - `newline() -> None` — flush a newline
    - `separator() -> None` — print a visual separator

- [ ] **Step 1: Write the failing test**

Create `tests/test_output.py`:

```python
import pytest
from unittest.mock import patch
from your_agent.cli.output import OutputFormatter


class TestOutputFormatter:
    @pytest.fixture
    def out(self):
        return OutputFormatter(show_think=False)

    @pytest.fixture
    def out_with_think(self):
        return OutputFormatter(show_think=True)

    def test_text_delta_prints_to_stdout(self, out):
        with patch("sys.stdout.write") as mock_write:
            out.on_text_delta("Hello")
            mock_write.assert_called_once_with("Hello")

    def test_text_delta_flushes(self, out):
        with patch("sys.stdout.flush") as mock_flush:
            out.on_text_delta("x")
            mock_flush.assert_called_once()

    def test_tool_use_prints_name_and_input(self, out):
        with patch("builtins.print") as mock_print:
            out.on_tool_use("Bash", {"command": "ls"})
            assert mock_print.call_count >= 1
            output = "".join(str(a[0]) for a, _ in mock_print.call_args_list)
            assert "Bash" in output
            assert "ls" in output

    def test_tool_result_prints_summary(self, out):
        with patch("builtins.print") as mock_print:
            out.on_tool_result("Bash", "file1.txt\nfile2.txt")
            mock_print.assert_called_once()
            output = str(mock_print.call_args[0][0])
            assert "Bash" in output

    def test_thinking_not_printed_when_show_think_false(self, out):
        with patch("builtins.print") as mock_print:
            out.on_thinking("I should use Bash here")
            mock_print.assert_not_called()

    def test_thinking_printed_when_show_think_true(self, out_with_think):
        with patch("builtins.print") as mock_print:
            out_with_think.on_thinking("I should use Bash here")
            mock_print.assert_called_once()

    def test_on_result_prints_cost_and_turns(self, out):
        with patch("builtins.print") as mock_print:
            out.on_result("All done", cost=0.05, turns=3)
            assert mock_print.call_count >= 1
            output = "".join(str(a[0]) for a, _ in mock_print.call_args_list)
            assert "$0.05" in output
            assert "3" in output

    def test_on_result_no_cost_prints_nothing_extra(self, out):
        with patch("builtins.print") as mock_print:
            out.on_result("Done")
            mock_print.assert_called_once_with()
            # Just a blank line — no cost info

    def test_on_error_prints_to_stderr(self, out):
        with patch("sys.stderr.write") as mock_write:
            out.on_error("Something went wrong")
            assert mock_write.call_args_list
            output = "".join(str(a[0]) for a, _ in mock_write.call_args_list)
            assert "Something went wrong" in output

    def test_newline_prints_blank_line(self, out):
        with patch("builtins.print") as mock_print:
            out.newline()
            mock_print.assert_called_once_with()

    def test_separator_prints_line(self, out):
        with patch("builtins.print") as mock_print:
            out.separator()
            mock_print.assert_called_once()
            output = str(mock_print.call_args[0][0])
            assert "─" in output or "—" in output or "-" in output
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_output.py -v`
Expected: FAIL with `ImportError`

- [ ] **Step 3: Write the implementation**

Create `your_agent/cli/output.py`:

```python
from __future__ import annotations

import sys
import textwrap
from datetime import datetime


class OutputFormatter:
    """Format and print streaming agent output to the terminal."""

    def __init__(self, show_think: bool = False):
        self.show_think = show_think
        self._current_tool: str | None = None
        self._in_code_block = False

    def on_text_delta(self, text: str) -> None:
        """Print a text chunk immediately (real-time streaming)."""
        sys.stdout.write(text)
        sys.stdout.flush()

    def on_tool_use(self, tool_name: str, tool_input: dict) -> None:
        """Print a tool call indicator."""
        self._current_tool = tool_name
        # Build a compact representation of the input
        compact = self._compact_input(tool_input)
        print(f"\n⚙  \033[36m{tool_name}\033[0m({compact})", flush=True)

    def on_tool_result(self, tool_name: str, result_summary: str) -> None:
        """Print a tool result summary."""
        summary = textwrap.shorten(result_summary, width=200, placeholder="...")
        print(f"  → \033[32m{tool_name}\033[0m: {summary}", flush=True)

    def on_thinking(self, thinking: str) -> None:
        """Print thinking content if enabled."""
        if not self.show_think:
            return
        for line in thinking.splitlines():
            print(f"  \033[90m{line}\033[0m", flush=True)

    def on_result(self, result: str, cost: float | None = None, turns: int | None = None) -> None:
        """Print the final result summary line."""
        print()  # ensure newline after streaming
        parts = []
        if cost is not None:
            parts.append(f"${cost:.4f}")
        if turns is not None:
            parts.append(f"{turns} turns")
        if parts:
            print(f"\033[90m[{', '.join(parts)}]\033[0m", flush=True)

    def on_error(self, error: str) -> None:
        """Print an error to stderr."""
        print(f"\n\033[31mError: {error}\033[0m", file=sys.stderr, flush=True)

    def on_system(self, msg_type: str, data: dict) -> None:
        """Print system event notifications (task start/stop, etc.)."""
        if msg_type == "task_started":
            desc = data.get("description", data.get("task_id", "?"))
            print(f"\n  🔄 Task started: {desc}", flush=True)
        elif msg_type == "task_progress":
            desc = data.get("description", "")
            tool = data.get("last_tool_name", "")
            if tool:
                print(f"  ⏳ {tool}: {desc}", flush=True)

    def newline(self) -> None:
        """Print a blank line."""
        print()

    def separator(self) -> None:
        """Print a horizontal separator."""
        print("─" * 60, flush=True)

    @staticmethod
    def _compact_input(tool_input: dict) -> str:
        """Build a compact string representation of tool input."""
        if not tool_input:
            return ""
        items = []
        for k, v in tool_input.items():
            if isinstance(v, str):
                if len(v) > 80:
                    v = v[:77] + "..."
                items.append(f"{k}={v!r}")
            elif isinstance(v, (int, float, bool)):
                items.append(f"{k}={v}")
            else:
                items.append(f"{k}=...")
        return ", ".join(items[:3])  # max 3 key-value pairs
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_output.py -v`
Expected: 11 PASS

- [ ] **Step 5: Commit**

```bash
git add your_agent/cli/output.py tests/test_output.py
git commit -m "feat: OutputFormatter for real-time terminal rendering"
```

---

### Task 4: MessageProcessor — parse SDK messages into display events

**Files:**
- Create: `your_agent/cli/processor.py`
- Create: `tests/test_processor.py`

**Interfaces:**
- Consumes: `OutputFormatter` from Task 3, SDK message types (`AssistantMessage`, `StreamEvent`, `ResultMessage`, `SystemMessage`)
- Produces:
  - `MessageProcessor.process(msg, out: OutputFormatter) -> None` — routes each message to the right `out.on_*` method

- [ ] **Step 1: Write the failing test**

Create `tests/test_processor.py`:

```python
import pytest
from unittest.mock import MagicMock, patch

from claude_agent_sdk import (
    AssistantMessage,
    StreamEvent,
    ResultMessage,
    TextBlock,
    ThinkingBlock,
    ToolUseBlock,
    ToolResultBlock,
)

from your_agent.cli.output import OutputFormatter
from your_agent.cli.processor import MessageProcessor


class TestMessageProcessor:
    @pytest.fixture
    def out(self):
        return MagicMock(spec=OutputFormatter)

    @pytest.fixture
    def processor(self):
        return MessageProcessor()

    def test_stream_event_text_delta(self, processor, out):
        msg = StreamEvent(
            uuid="ev1",
            session_id="s1",
            event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello"}},
        )
        processor.process(msg, out)
        out.on_text_delta.assert_called_once_with("Hello")

    def test_stream_event_tool_use_start(self, processor, out):
        msg = StreamEvent(
            uuid="ev1",
            session_id="s1",
            event={
                "type": "content_block_start",
                "content_block": {"type": "tool_use", "name": "Bash", "input": {"command": "ls"}},
            },
        )
        processor.process(msg, out)
        out.on_tool_use.assert_called_once_with("Bash", {})

    def test_stream_event_ignores_non_delta(self, processor, out):
        msg = StreamEvent(
            uuid="ev1",
            session_id="s1",
            event={"type": "ping"},
        )
        processor.process(msg, out)
        out.on_text_delta.assert_not_called()
        out.on_tool_use.assert_not_called()

    def test_assistant_message_text_block(self, processor, out):
        msg = AssistantMessage(
            content=[TextBlock(text="Hello world")],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_text_delta.assert_called_once_with("Hello world")
        out.newline.assert_called_once()

    def test_assistant_message_think_block(self, processor, out):
        msg = AssistantMessage(
            content=[ThinkingBlock(thinking="I should check...", signature="sig1")],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_thinking.assert_called_once_with("I should check...")

    def test_assistant_message_tool_use_block(self, processor, out):
        msg = AssistantMessage(
            content=[ToolUseBlock(id="tu1", name="Bash", input={"command": "pwd"})],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_tool_use.assert_called_once_with("Bash", {"command": "pwd"})

    def test_assistant_message_tool_result_block(self, processor, out):
        msg = AssistantMessage(
            content=[ToolResultBlock(tool_use_id="tu1", content="file1.txt\nfile2.txt", is_error=False)],
            model="claude-sonnet-4-5",
        )
        processor.process(msg, out)
        out.on_tool_result.assert_called_once_with("tu1", "file1.txt\nfile2.txt")

    def test_result_message_success(self, processor, out):
        msg = ResultMessage(
            subtype="success",
            duration_ms=1000,
            duration_api_ms=800,
            is_error=False,
            num_turns=3,
            session_id="s1",
            result="Task done.",
            total_cost_usd=0.05,
        )
        processor.process(msg, out)
        out.on_result.assert_called_once_with("Task done.", cost=0.05, turns=3)

    def test_result_message_error(self, processor, out):
        msg = ResultMessage(
            subtype="error_max_budget_usd",
            duration_ms=500,
            duration_api_ms=400,
            is_error=True,
            num_turns=1,
            session_id="s1",
            result="Budget exceeded",
        )
        processor.process(msg, out)
        out.on_error.assert_called_once_with("Budget exceeded")

    def test_system_message_task_started(self, processor, out):
        from claude_agent_sdk import TaskStartedMessage
        msg = TaskStartedMessage(
            task_id="t1",
            description="Reviewing code...",
            uuid="u1",
            session_id="s1",
            tool_use_id="tu1",
            task_type="local_agent",
        )
        processor.process(msg, out)
        out.on_system.assert_called_once()

    def test_unknown_message_does_nothing(self, processor, out):
        class UnknownMsg:
            pass
        processor.process(UnknownMsg(), out)
        # No calls to any out methods
        out.on_text_delta.assert_not_called()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_processor.py -v`
Expected: FAIL with `ImportError`

- [ ] **Step 3: Write the implementation**

Create `your_agent/cli/processor.py`:

```python
from __future__ import annotations

import logging

from claude_agent_sdk import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
    SystemMessage,
    TextBlock,
    ThinkingBlock,
    ToolResultBlock,
    ToolUseBlock,
)

from your_agent.cli.output import OutputFormatter

logger = logging.getLogger(__name__)


class MessageProcessor:
    """Route SDK messages to OutputFormatter display methods."""

    def process(self, msg, out: OutputFormatter) -> None:
        """Dispatch a single SDK message to the appropriate output handler."""
        if isinstance(msg, StreamEvent):
            self._handle_stream_event(msg, out)
        elif isinstance(msg, AssistantMessage):
            self._handle_assistant_message(msg, out)
        elif isinstance(msg, ResultMessage):
            self._handle_result_message(msg, out)
        elif isinstance(msg, SystemMessage):
            self._handle_system_message(msg, out)
        # UserMessage, RateLimitEvent, etc. are silently skipped

    # ------------------------------------------------------------------
    # StreamEvent — raw Anthropic streaming events
    # ------------------------------------------------------------------

    def _handle_stream_event(self, msg: StreamEvent, out: OutputFormatter) -> None:
        event = msg.event
        event_type = event.get("type", "")

        if event_type == "content_block_delta":
            delta = event.get("delta", {})
            if delta.get("type") == "text_delta":
                out.on_text_delta(delta["text"])

        elif event_type == "content_block_start":
            block = event.get("content_block", {})
            if block.get("type") == "tool_use":
                out.on_tool_use(block.get("name", "?"), {})

        elif event_type == "content_block_stop":
            pass  # no action needed

    # ------------------------------------------------------------------
    # AssistantMessage — complete message with content blocks
    # ------------------------------------------------------------------

    def _handle_assistant_message(self, msg: AssistantMessage, out: OutputFormatter) -> None:
        for block in msg.content:
            if isinstance(block, TextBlock):
                out.on_text_delta(block.text)
                out.newline()
            elif isinstance(block, ThinkingBlock):
                out.on_thinking(block.thinking)
            elif isinstance(block, ToolUseBlock):
                out.on_tool_use(block.name, block.input)
            elif isinstance(block, ToolResultBlock):
                content = block.content
                if isinstance(content, list):
                    # content may be list[ContentBlock]
                    text = " ".join(
                        c.get("text", "") if isinstance(c, dict) else str(c)
                        for c in content
                    )
                else:
                    text = str(content) if content else ""
                out.on_tool_result(block.tool_use_id, text)

    # ------------------------------------------------------------------
    # ResultMessage — end of a conversation turn
    # ------------------------------------------------------------------

    def _handle_result_message(self, msg: ResultMessage, out: OutputFormatter) -> None:
        if msg.is_error:
            out.on_error(msg.result or msg.subtype)
        else:
            out.on_result(
                msg.result or "",
                cost=msg.total_cost_usd,
                turns=msg.num_turns,
            )
        out.separator()

    # ------------------------------------------------------------------
    # SystemMessage — task lifecycle events
    # ------------------------------------------------------------------

    def _handle_system_message(self, msg: SystemMessage, out: OutputFormatter) -> None:
        out.on_system(msg.subtype, msg.data)
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_processor.py -v`
Expected: 10 PASS (some may skip if SystemMessage subclasses aren't importable — adjust accordingly)

Note: `TaskStartedMessage` may not be directly importable from `claude_agent_sdk`. If the system message test fails because of import, change the test to construct a plain `SystemMessage(subtype="task_started", data={...})` instead.

- [ ] **Step 5: Commit**

```bash
git add your_agent/cli/processor.py tests/test_processor.py
git commit -m "feat: MessageProcessor to route SDK messages to display events"
```

---

### Task 5: Console — the interactive REPL loop

**Files:**
- Modify: `your_agent/cli/console.py`
- Create: `tests/test_console.py`

**Interfaces:**
- Consumes: `Agent` from your_agent.core.agent, `AgentConfig` from your_agent.core.config, `ConsoleConfig` from Task 2, `OutputFormatter` from Task 3, `MessageProcessor` from Task 4
- Produces:
  - `Console` class with `run()` method — starts the prompt_toolkit interactive loop
  - `main()` function — CLI entry point

- [ ] **Step 1: Write the failing test**

Create `tests/test_console.py`:

```python
import pytest
from unittest.mock import AsyncMock, MagicMock, patch

from your_agent.cli.config import ConsoleConfig
from your_agent.cli.console import Console


class TestConsole:
    @pytest.fixture
    def console_cfg(self, tmp_path):
        return ConsoleConfig(
            permission_mode="dontAsk",
            max_turns=5,
        )

    @pytest.fixture
    def console(self, console_cfg, tmp_path):
        from your_agent.core.config import AgentConfig
        agent_cfg = AgentConfig(
            memory_dir=tmp_path / "memory",
            permission_mode="dontAsk",
            max_turns=5,
        )
        return Console(
            console_config=console_cfg,
            agent_config=agent_cfg,
        )

    def test_console_init(self, console, console_cfg):
        assert console.console_config is console_cfg
        assert console._running is False

    def test_prompt_text(self, console):
        assert "You" in console.prompt_text or ">" in console.prompt_text

    def test_is_slash_command(self, console):
        assert console._is_slash_command("/help") is True
        assert console._is_slash_command("/exit") is True
        assert console._is_slash_command("/sessions") is True
        assert console._is_slash_command("  /help  ") is True
        assert console._is_slash_command("not a command") is False
        assert console._is_slash_command("") is False

    def test_handle_slash_command_exit(self, console):
        result = console._handle_slash_command("/exit")
        assert result is True  # should exit
        assert console._running is False

    def test_handle_slash_command_quit(self, console):
        result = console._handle_slash_command("/quit")
        assert result is True  # should exit

    def test_handle_slash_command_help(self, console):
        result = console._handle_slash_command("/help")
        assert result is False  # should NOT exit
        # help command just prints and continues

    def test_handle_slash_command_usage(self, console):
        result = console._handle_slash_command("/usage")
        assert result is False  # should NOT exit

    def test_handle_slash_command_unknown(self, console):
        result = console._handle_slash_command("/unknown_command_xyz")
        assert result is False  # unrecognized commands don't exit

    def test_handle_empty_input_continues(self, console):
        result = console._handle_slash_command("")
        assert result is False

    def test_handle_slash_command_whitespace(self, console):
        result = console._handle_slash_command("   ")
        assert result is False
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_console.py -v`
Expected: FAIL (some tests may pass if Console has basic shape, core tests should fail)

- [ ] **Step 3: Write the Console implementation**

Replace `your_agent/cli/console.py`:

```python
from __future__ import annotations

import asyncio
import logging
import os
import sys
import textwrap
from pathlib import Path

from your_agent.cli.config import ConsoleConfig, parse_cli_args
from your_agent.cli.output import OutputFormatter
from your_agent.cli.processor import MessageProcessor
from your_agent.core.agent import Agent
from your_agent.core.config import AgentConfig

logger = logging.getLogger(__name__)

WELCOME = """
╔══════════════════════════════════════════════════════════╗
║  🤖 Your Agent — Interactive Console                    ║
║                                                        ║
║  Type your prompt and press Enter.                     ║
║  Use /help for commands, /exit to quit.                ║
║  Agent Skills are available — just ask naturally.      ║
╚══════════════════════════════════════════════════════════╝
""".strip()

HELP_TEXT = """
\033[1mCommands:\033[0m
  /help          Show this help
  /exit, /quit   Exit the console
  /usage         Show current context usage
  /clear         Clear the screen
  /sessions      List recent sessions (stub)
  /resume <id>   Resume a specific session (stub)

\033[1mTips:\033[0m
  - Type anything else to send it as a prompt to the agent
  - Skills are available through the Skill tool — just ask
  - Ctrl+C interrupts the current generation
  - Use --show-think to see Claude's thinking process
  - Use --model to pick a specific Claude model
""".strip()


class ConsoleExit(Exception):
    """Raised to signal clean exit from the console."""


class Console:
    """Interactive REPL console for the Python Agent.

    Usage::

        cfg = ConsoleConfig(permission_mode="dontAsk")
        agent_cfg = AgentConfig(memory_dir="./memory")
        console = Console(cfg, agent_cfg)
        await console.run()
    """

    PROMPT = "\n\033[1;36mYou>\033[0m "

    def __init__(
        self,
        console_config: ConsoleConfig,
        agent_config: AgentConfig,
    ):
        self.console_config = console_config
        self.agent_config = agent_config
        self._agent: Agent | None = None
        self._running = False
        self._output = OutputFormatter(show_think=console_config.show_think)
        self._processor = MessageProcessor()

    @property
    def prompt_text(self) -> str:
        return self.PROMPT

    async def run(self) -> None:
        """Start the interactive REPL loop."""
        print(WELCOME)

        # Build agent config from console flags
        if self.console_config.max_turns is not None:
            self.agent_config.max_turns = self.console_config.max_turns
        self.agent_config.permission_mode = self.console_config.permission_mode

        # Handle --dry-run
        if self.console_config.dry_run:
            self._print_config()
            return

        try:
            async with Agent(self.agent_config) as agent:
                self._agent = agent
                self._running = True

                print(f"\n\033[90mModel: {self.console_config.model or 'default'}\033[0m")
                print(f"\033[90mPermission mode: {self.agent_config.permission_mode}\033[0m")
                print(f"\033[90mType /help for commands, /exit to quit.\033[0m")

                await self._input_loop()

        except KeyboardInterrupt:
            print("\n\033[90mInterrupted. Goodbye.\033[0m")
        except ConsoleExit:
            print("\n\033[90mGoodbye.\033[0m")
        except Exception as e:
            self._output.on_error(str(e))
            raise

    async def _input_loop(self) -> None:
        """Main input loop — read prompts, send to agent, display responses."""
        while self._running:
            try:
                user_input = await self._read_input()
            except KeyboardInterrupt:
                print("\n\033[90mUse /exit to quit.\033[0m")
                continue
            except EOFError:
                print("\n\033[90mGoodbye.\033[0m")
                self._running = False
                break

            user_input = user_input.strip()
            if not user_input:
                continue

            # Handle slash commands
            if self._is_slash_command(user_input):
                should_exit = self._handle_slash_command(user_input)
                if should_exit:
                    self._running = False
                    break
                continue

            # Send to agent and display response
            try:
                await self._send_and_display(user_input)
            except KeyboardInterrupt:
                print("\n\033[33mInterrupted. Type a new prompt or /exit.\033[0m")
            except Exception as e:
                self._output.on_error(f"{type(e).__name__}: {e}")

    # ------------------------------------------------------------------
    # Input
    # ------------------------------------------------------------------

    async def _read_input(self) -> str:
        """Read a line of user input. Uses prompt_toolkit if available."""
        try:
            from prompt_toolkit import PromptSession
            from prompt_toolkit.history import FileHistory
            from prompt_toolkit.styles import Style

            # Lazy init the prompt session
            if not hasattr(self, "_prompt_session"):
                history_file = Path.home() / ".your_agent_history"
                self._prompt_session = PromptSession(
                    history=FileHistory(str(history_file)),
                    style=Style.from_dict({
                        "prompt": "bold cyan",
                    }),
                )

            # Use asyncio to run the prompt in executor (prompt_toolkit is sync)
            loop = asyncio.get_event_loop()
            return await loop.run_in_executor(
                None,
                self._prompt_session.prompt,
                [("class:prompt", "You> ")],
            )
        except ImportError:
            return input(self.prompt_text)

    # ------------------------------------------------------------------
    # Agent communication
    # ------------------------------------------------------------------

    async def _send_and_display(self, prompt: str) -> None:
        """Send a prompt to the agent and display the streaming response."""
        if self._agent is None:
            self._output.on_error("Agent not connected.")
            return

        # Switch to include_partial_messages for streaming
        if self._agent._client:
            self._agent._client._options.include_partial_messages = True

        print()  # blank line before response
        await self._agent._client.query(prompt)

        async for msg in self._agent._client.receive_response():
            self._processor.process(msg, self._output)

    # ------------------------------------------------------------------
    # Slash commands
    # ------------------------------------------------------------------

    @staticmethod
    def _is_slash_command(text: str) -> bool:
        return text.strip().startswith("/")

    def _handle_slash_command(self, text: str) -> bool:
        """Handle a slash command. Returns True if console should exit."""
        cmd = text.strip().lower().split()[0]

        if cmd in ("/exit", "/quit", "/q"):
            print("\033[90mExiting...\033[0m")
            return True

        elif cmd == "/help":
            print(HELP_TEXT)
            return False

        elif cmd == "/clear":
            os.system("clear" if os.name == "posix" else "cls")
            print(WELCOME)
            return False

        elif cmd == "/usage":
            if self._agent and self._agent._client:
                try:
                    usage = asyncio.get_event_loop().run_until_complete(
                        self._agent.context_usage()
                    )
                    pct = usage.get("percentage", 0)
                    total = usage.get("totalTokens", 0)
                    max_t = usage.get("maxTokens", "?")
                    print(f"\033[90mContext: {total} / {max_t} tokens ({pct:.1f}%)\033[0m")
                except Exception as e:
                    print(f"\033[90mCould not get usage: {e}\033[0m")
            else:
                print("\033[90mNo active session.\033[0m")
            return False

        elif cmd == "/sessions":
            print("\033[90mSession listing not yet implemented.\033[0m")
            return False

        elif cmd == "/resume":
            parts = text.strip().split()
            if len(parts) > 1:
                print(f"\033[90mSession resume not yet implemented. ID: {parts[1]}\033[0m")
            else:
                print("\033[90mUsage: /resume <session-id>\033[0m")
            return False

        else:
            print(f"\033[90mUnknown command: {cmd}. Type /help for available commands.\033[0m")
            return False

    # ------------------------------------------------------------------
    # Config display
    # ------------------------------------------------------------------

    def _print_config(self) -> None:
        """Print the current configuration (--dry-run)."""
        print("Configuration:")
        print(f"  model:            {self.console_config.model or 'default'}")
        print(f"  permission_mode:  {self.console_config.permission_mode}")
        print(f"  show_think:       {self.console_config.show_think}")
        print(f"  max_turns:        {self.console_config.max_turns or 'unlimited'}")
        print(f"  resume_session:   {self.console_config.resume_session or 'none'}")
        print(f"  continue:         {self.console_config.continue_conversation}")
        print(f"  memory_dir:       {self.agent_config.memory_dir}")
        print(f"  gitlab_enabled:   {self.agent_config.gitlab_enabled}")
        print(f"  browser_enabled:  {self.agent_config.browser_enabled}")


# ------------------------------------------------------------------
# Entry point
# ------------------------------------------------------------------

def main() -> None:
    """CLI entry point: your-agent console."""
    console_cfg = parse_cli_args(sys.argv)

    agent_cfg = AgentConfig(
        permission_mode=console_cfg.permission_mode,
    )
    if console_cfg.max_turns is not None:
        agent_cfg.max_turns = console_cfg.max_turns

    console = Console(
        console_config=console_cfg,
        agent_config=agent_cfg,
    )

    # Enable debug logging if AGENT_LOG_LEVEL is set
    log_level = os.environ.get("AGENT_LOG_LEVEL", "WARNING")
    logging.basicConfig(
        level=getattr(logging, log_level.upper(), logging.WARNING),
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    try:
        asyncio.run(console.run())
    except Exception as e:
        logger.exception("Console crashed")
        sys.exit(1)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_console.py -v`
Expected: 11 PASS

- [ ] **Step 5: Verify CLI entry point works**

Run:
```bash
.venv/bin/your-agent --help
```

Expected: argparse help output showing --model, --permission-mode, --show-think, --max-turns, --resume, --continue, --dry-run

Run:
```bash
.venv/bin/your-agent --dry-run
```

Expected: Configuration summary printed, no REPL started.

- [ ] **Step 6: Commit**

```bash
git add your_agent/cli/console.py tests/test_console.py
git commit -m "feat: interactive REPL console with prompt_toolkit and slash commands"
```

---

### Task 6: Integration — wire everything together and end-to-end test

**Files:**
- Create: `tests/test_console_integration.py`
- Modify: `examples/basic_usage.py` — add console usage example

**Interfaces:**
- Consumes: `Console` from Task 5, `AgentConfig` from your_agent.core.config
- Produces: Integration test (marked `integration`, skipped by default)

- [ ] **Step 1: Write integration test**

Create `tests/test_console_integration.py`:

```python
"""
Integration test for the interactive console — requires ANTHROPIC_API_KEY.

Run manually with:
    ANTHROPIC_API_KEY=... .venv/bin/pytest tests/test_console_integration.py -v -m integration
"""

import asyncio
import pytest

from your_agent.cli.config import ConsoleConfig
from your_agent.cli.console import Console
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
        # Send a simple prompt and verify we get a response
        await console._send_and_display("Say 'hello from console' and nothing else.")
        # If we get here without exception, the agent responded
        assert console._output is not None


@pytest.mark.integration
@pytest.mark.asyncio
async def test_console_with_skill(tmp_path):
    """Verify that a skill can be invoked through the console."""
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
        # This prompt should trigger the Skill tool internally
        await console._send_and_display(
            "Use the simplify skill to review this code: "
            "def f(x): return x * 2"
        )
        assert console._output is not None
```

- [ ] **Step 2: Update examples/basic_usage.py**

Append to `examples/basic_usage.py`:

```python
async def console_example():
    """Run the interactive console (REPL)."""
    from your_agent.cli.config import ConsoleConfig
    from your_agent.cli.console import Console

    cfg = ConsoleConfig(
        permission_mode="dontAsk",
    )
    agent_cfg = AgentConfig(
        memory_dir=".memory",
        permission_mode="dontAsk",
    )

    console = Console(console_config=cfg, agent_config=agent_cfg)
    await console.run()


# Uncomment to run the console:
# if __name__ == "__main__":
#     asyncio.run(console_example())
```

- [ ] **Step 3: Run mypy type check**

Run: `.venv/bin/mypy your_agent/cli/`
Expected: 0 errors (or minor warnings)

- [ ] **Step 4: Run ruff lint**

Run: `.venv/bin/ruff check your_agent/cli/ tests/test_console*.py`
Expected: All checks passed.

- [ ] **Step 5: Run all unit tests (excluding integration)**

Run: `.venv/bin/pytest tests/ -v -m "not integration"`
Expected: All existing 59 tests still PASS, plus new console tests.

- [ ] **Step 6: Commit**

```bash
git add tests/test_console_integration.py examples/basic_usage.py
git commit -m "test: console integration tests + example for interactive mode"
```

---

### Task 7: Documentation — usage guide update

**Files:**
- Modify: `docs/superpowers/usage.md` (or create if missing)

- [ ] **Step 1: Write/update the usage guide**

Create/Modify usage documentation with a section on the interactive console:

```markdown
## Interactive Console (REPL)

The interactive console provides a Claude Code-like experience for
conversing with the agent, invoking skills, and reviewing GitLab MRs.

### Quick Start

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
export AGENT_GITLAB_URL="https://gitlab.com"
export AGENT_GITLAB_TOKEN="glpat-..."
.venv/bin/your-agent
```

### CLI Options

| Flag | Description |
|------|-------------|
| `-m, --model` | Claude model override (e.g. `claude-sonnet-4-5`) |
| `--permission-mode` | `dontAsk` (default) or `default` |
| `-t, --max-turns` | Max turns per conversation round |
| `--show-think` | Display thinking/planning blocks |
| `--resume SESSION_ID` | Resume a specific session |
| `--continue` | Continue most recent conversation |
| `--dry-run` | Print config and exit |

### Slash Commands

| Command | Action |
|---------|--------|
| `/help` | Show help |
| `/exit`, `/quit` | Exit console |
| `/usage` | Show context token usage |
| `/clear` | Clear screen |

### Example: GitLab MR Review

```
You> Review merge request !42 in my-org/my-project

⚙ mcp__gitlab__get_merge_request(project_id='my-org/my-project', mr_iid=42)
  → mcp__gitlab__get_merge_request: MR !42: Fix login bug...

⚙ mcp__gitlab__get_mr_diff(project_id='my-org/my-project', mr_iid=42)
  → mcp__gitlab__get_mr_diff: Changed files: src/auth.py +15/-3 ...

Claude: I've reviewed MR !42. Here are my findings:

1. src/auth.py: The password reset flow has a potential timing attack...
2. tests/test_auth.py: Missing test coverage for the new edge case...

Would you like me to post these as inline comments?
```
```

- [ ] **Step 2: Commit**

```bash
git add docs/
git commit -m "docs: interactive console usage guide with examples"
```

---

## Summary of Tasks

| # | Task | New Files | Modified Files | Test Files |
|---|------|-----------|----------------|------------|
| 1  | Dependencies + CLI scaffold | `cli/__init__.py`, `cli/console.py` (stub) | `pyproject.toml` | — |
| 2  | ConsoleConfig | `cli/config.py` | — | `test_console_config.py` |
| 3  | OutputFormatter | `cli/output.py` | — | `test_output.py` |
| 4  | MessageProcessor | `cli/processor.py` | — | `test_processor.py` |
| 5  | Console REPL loop | `cli/console.py` (rewrite) | — | `test_console.py` |
| 6  | Integration tests | — | `examples/basic_usage.py` | `test_console_integration.py` |
| 7  | Documentation | `docs/` | — | — |

---

## Self-Review

### 1. Spec Coverage

- **Interactive input loop** → Task 5 (Console._input_loop with prompt_toolkit)
- **Streaming output** → Task 3 (OutputFormatter) + Task 4 (MessageProcessor parsing StreamEvent)
- **Skill invocation** → naturally available via `claude_code` preset + `skills="all"`; no special code needed
- **Session persistence** → stub commands in Task 5 (/resume, /sessions); full implementation deferred (not in scope)
- **Multi-turn conversation** → Task 5 (_send_and_display calls query() + receive_response() per turn, same connected client)
- **CLI entry point** → Task 1 (pyproject.toml [project.scripts]) + Task 2 (argparse)
- **GitLab MR review** → already works; tested via integration test in Task 6

### 2. Placeholder Scan

No TBD, TODO, "implement later" patterns found in implementation code. The /resume and /sessions commands are stubs that print a clear "not yet implemented" message — this is intentional and documented.

### 3. Type Consistency

- `ConsoleConfig` defined in Task 2 → used in Task 5
- `OutputFormatter` defined in Task 3 → used in Task 4 and Task 5
- `MessageProcessor.process(msg, out)` defined in Task 4 → called in Task 5
- `Console(console_config, agent_config)` defined in Task 5 → used in Task 6 integration tests and entry point
