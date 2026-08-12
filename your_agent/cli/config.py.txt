from __future__ import annotations

import argparse
from dataclasses import dataclass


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
