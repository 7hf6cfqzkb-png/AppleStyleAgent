from __future__ import annotations

import sys
import textwrap


class OutputFormatter:
    """Format and print streaming agent output to the terminal."""

    def __init__(self, show_think: bool = False):
        self.show_think = show_think
        self._current_tool: str | None = None

    def on_text_delta(self, text: str) -> None:
        """Print a text chunk immediately (real-time streaming)."""
        sys.stdout.write(text)
        sys.stdout.flush()

    def on_tool_use(self, tool_name: str, tool_input: dict) -> None:
        """Print a tool call indicator."""
        self._current_tool = tool_name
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

    def on_result(
        self,
        result: str,
        cost: float | None = None,
        turns: int | None = None,
    ) -> None:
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
