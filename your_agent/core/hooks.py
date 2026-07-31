from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)

COMMAND_RED_FLAGS = [
    "rm -rf",
    "git push --force",
    "git push -f",
]

PATH_RED_FLAGS = [
    ".env",
    ".git/",
    "credentials",
    "secret",
]

RED_LINES = {
    "command": COMMAND_RED_FLAGS,
    "path": PATH_RED_FLAGS,
}


def _build_denial(reason: str) -> dict:
    return {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }


def audit_gate(
    input_data: dict[str, Any],
    tool_use_id: str | None,
    context: Any,
) -> dict:
    """PreToolUse hook: audit-log every tool call and deny red-line operations.

    Returns an empty dict to allow, or a hookSpecificOutput denial dict to block.
    """
    tool_name = input_data.get("tool_name", "")
    tool_input = input_data.get("tool_input") or {}

    # Log all tool calls
    logger.info(
        "PreToolUse: tool=%s tool_use_id=%s",
        tool_name,
        tool_use_id,
    )

    # Red-line checks for Bash commands
    command = tool_input.get("command", "")
    if tool_name == "Bash":
        for flag in COMMAND_RED_FLAGS:
            if flag in command:
                logger.warning("RED LINE denied: %s in '%s'", flag, command[:120])
                return _build_denial(
                    f"RED LINE: command contains '{flag}' — operation blocked."
                )

    # Red-line checks for file paths (Write / Edit)
    if tool_name in ("Write", "Edit"):
        file_path = tool_input.get("file_path", "")
        for flag in PATH_RED_FLAGS:
            if flag in file_path:
                logger.warning("RED LINE denied: path '%s' matches '%s'", file_path, flag)
                return _build_denial(
                    f"RED LINE: target path matches protected pattern '{flag}' — operation blocked."
                )

    return {}
