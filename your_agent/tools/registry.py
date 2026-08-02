from __future__ import annotations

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
Options:
- label: Option 1
  description: What this option means
- label: Option 2
  description: What this option means
MultiSelect: false
[/ASK_USER]

Rules:
- Use ONLY when you genuinely need user input to proceed
- Options: 2-4 items, each with a short label and one-line description
- MultiSelect: true if user can select multiple, false for single choice
- After the [/ASK_USER] marker, STOP and wait — do not continue until you receive the user's response
- The user's selected answer(s) will be provided back to you
"""

    return {
        "type": "preset",
        "preset": "claude_code",
        "append": append,
    }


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
