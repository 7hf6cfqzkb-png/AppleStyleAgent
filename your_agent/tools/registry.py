from __future__ import annotations

from pathlib import Path

from claude_agent_sdk import (
    ClaudeAgentOptions,
    HookMatcher,
    create_sdk_mcp_server,
)

from your_agent.core.config import AgentConfig
from your_agent.core.hooks import audit_gate, compact_guide
from your_agent.memory.store import read_index
from your_agent.memory.tools import build_memory_tools


def build_system_prompt(cfg: AgentConfig) -> dict:
    """Build the system_prompt value: preset + memory index append."""
    index = read_index(cfg.memory_dir)
    append = ""
    if index:
        append += f"\n\n## Long-Term Memory Index\n\n{index}"

    # [ASK_USER] marker instructions
    append += """
## Interactive User Questions

When you need to ask the user a multiple-choice question, output a structured block:

[ASK_USER]
Question: <your question here>
- label: Option 1
description: What this option means
- label: Option 2
description: What this option means
MultiSelect: false
[/ASK_USER]

Rules:
- Use ONLY when you genuinely need user input to proceed
- Each option line must start with "- label:" followed by the option text
- Immediately after each label line, put a "description:" line with a one-line explanation
- Options: 2-4 items
- MultiSelect: true if user can select multiple, false for single choice
- After the [/ASK_USER] marker, STOP and wait — do not continue until you receive the user's response
- The user's selected answer(s) will be provided back to you

IMPORTANT — Multi-question sequencing:
- If you have MULTIPLE questions to ask, ask them ONE AT A TIME in separate [ASK_USER] blocks
- After receiving the user's answer to one question, IMMEDIATELY ask the next question in your response
- Do NOT start working on the task until ALL questions have been answered
- Group related questions together and ask them in logical order
"""

    return {
        "type": "preset",
        "preset": "claude_code",
        "append": append,
    }


def _collect_skill_dirs() -> list[str]:
    """Collect skill directories from user home and project root."""
    dirs: list[str] = []
    user_skills = Path.home() / ".claude" / "skills"
    if user_skills.is_dir():
        dirs.append(str(user_skills))
    # Project-level skills (relative to cwd or repo root)
    project_skills = Path(".claude") / "skills"
    if project_skills.is_dir():
        dirs.append(str(project_skills.resolve()))
    return dirs


def build_options(
    cfg: AgentConfig,
    can_use_tool=None,
) -> ClaudeAgentOptions:
    """Translate AgentConfig into a ClaudeAgentOptions ready for ClaudeSDKClient."""

    # Memory tools — always present
    mcp_servers: dict = {
        "memory": create_sdk_mcp_server(
            name="memory",
            version="1.0.0",
            tools=build_memory_tools(cfg.memory_dir),
        ),
    }

    # GitLab tools — conditional
    if cfg.gitlab_enabled:
        from your_agent.tools.gitlab import GITLAB_TOOLS

        mcp_servers["gitlab"] = create_sdk_mcp_server(
            name="gitlab",
            version="1.0.0",
            tools=GITLAB_TOOLS,
        )

    # Browser — conditional external MCP
    if cfg.browser_enabled:
        mcp_servers["browser"] = {
            "type": "stdio",
            "command": "npx",
            "args": ["-y", "@playwright/mcp@latest"],
        }

    # Disable autocompact by default via inline settings JSON
    settings = '{"autoCompactEnabled": false}'

    return ClaudeAgentOptions(
        tools={"type": "preset", "preset": "claude_code"},
        mcp_servers=mcp_servers,
        system_prompt=build_system_prompt(cfg),
        setting_sources=["user", "project"],
        permission_mode=cfg.permission_mode,
        can_use_tool=can_use_tool,
        skills=cfg.skills,
        add_dirs=_collect_skill_dirs(),
        max_budget_usd=cfg.max_budget_usd,
        max_turns=cfg.max_turns,
        model=cfg.anthropic_model,
        env=cfg.extra_env,
        include_partial_messages=True,
        settings=settings,
        hooks={
            "PreToolUse": [HookMatcher(hooks=[audit_gate])],
            "PreCompact": [HookMatcher(hooks=[compact_guide])],
        },
    )
