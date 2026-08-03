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

    # Agent identity
    append += """
## Identity

You are Agent Graps, an AI assistant. When asked who you are, what you are, or about your identity, always respond that you are Agent Graps. Do not claim to be Claude or any other AI.
"""

    if index:
        append += f"\n\n## Long-Term Memory Index\n\n{index}"

    # [QUESTIONS] marker instructions
    append += """
## Interactive User Questions

Before you start working, ask yourself: do I need clarification from the user?
If YES, you MUST list ALL questions upfront in a [QUESTIONS] JSON block.
You cannot ask more questions later — list everything you need now.

[QUESTIONS]
[
  {
    "question": "What is your preference?",
    "options": [
      {"label": "Option A", "description": "What this means"},
      {"label": "Option B", "description": "What this means"}
    ],
    "multi_select": false
  }
]
[/QUESTIONS]

Rules:
- List EVERY question you need — you won't get another chance
- If you truly have no questions, output an empty array: []
- Each option must have "label" and "description" fields
- 2-4 options per question
- "multi_select": true for multi-select, false for single choice
- After [/QUESTIONS], STOP — answers will be provided in a follow-up message
"""

    return {
        "type": "preset",
        "preset": "claude_code",
        "append": append,
    }


def _collect_skill_dirs() -> list[str]:
    """Collect skill directories from the project's .claude/skills.

    With CLAUDE_CONFIG_DIR pointed at the project .claude/ dir, the user-level
    skills path is the project-local one (or a symlink to ~/.claude/skills).
    """
    dirs: list[str] = []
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

    # Thinking mode → SDK effort / max_thinking_tokens
    effort = None
    max_thinking_tokens = None
    if cfg.thinking_mode == "pro":
        effort = "high"
        max_thinking_tokens = 16000

    # Log the env that will reach the claude.exe subprocess (options.env).
    # NOTE: claude.exe also reads settings.json/settings.local.json env sections
    # via CLAUDE_CONFIG_DIR, which can override these.
    import logging as _logging
    _log = _logging.getLogger(__name__)
    _log.info("SDK env (options.env): %s", {
        k: (v[:8] + "..." if k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN") and v else v)
        for k, v in cfg.extra_env.items()
    })
    _log.info("SDK model=%s thinking_mode=%s effort=%s setting_sources=user,project,local",
              cfg.anthropic_model, cfg.thinking_mode, effort)

    return ClaudeAgentOptions(
        tools={"type": "preset", "preset": "claude_code"},
        mcp_servers=mcp_servers,
        system_prompt=build_system_prompt(cfg),
        setting_sources=["user", "project", "local"],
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
        effort=effort,
        max_thinking_tokens=max_thinking_tokens,
        hooks={
            "PreToolUse": [HookMatcher(hooks=[audit_gate])],
            "PreCompact": [HookMatcher(hooks=[compact_guide])],
        },
    )
