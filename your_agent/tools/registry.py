from __future__ import annotations

import sys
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


def _resolve_cli_path() -> str | None:
    """Point the SDK at the bundled native claude.exe.

    In frozen (PyInstaller) mode, the SDK's own ``_find_bundled_cli()`` can
    fail because ``__file__`` for PYZ-bundled modules doesn't resolve on disk,
    so the SDK falls back to ``shutil.which("claude")`` — on a machine that
    installed Claude Code via npm that returns ``claude.CMD``, which the SDK
    refuses to execute on Windows (cmd.exe injection risk). Setting
    ``cli_path`` explicitly to the bundled .exe (shipped by the spec at
    ``_MEIPASS/claude_agent_sdk/_bundled/claude.exe``) bypasses PATH discovery.

    Dev mode returns None so the SDK auto-discovers the venv's bundled exe.
    """
    if not getattr(sys, "frozen", False):
        return None
    p = Path(sys._MEIPASS) / "claude_agent_sdk" / "_bundled" / "claude.exe"
    return str(p) if p.exists() else None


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

    Resolves ``.claude/skills`` relative to the persistent project root
    (the .exe directory in frozen mode, the repo root in dev) — NOT the
    process CWD, which on a fresh machine is not the project root and would
    otherwise resolve to a stale absolute path from the build host. Skills
    ship inside the package at ``_internal/.claude/skills`` and are copied to
    ``<exe_dir>/.claude/skills`` on first run by ``ensure_persistent_state``.
    """
    from your_agent.paths import get_project_root

    dirs: list[str] = []
    project_skills = get_project_root() / ".claude" / "skills"
    if project_skills.is_dir():
        dirs.append(str(project_skills.resolve()))
    return dirs


def auto_select_model(cfg: AgentConfig, prompt: str) -> str:
    """Pick a model tier for thinking_mode='auto' based on task complexity.

    Heuristic aligned with the tier descriptions:
      - Haiku  : lightweight, fast — short, simple, real-time exchanges
      - Sonnet : balanced — conversation, comprehension, routine analysis
      - Opus   : most capable — complex cognition, prediction, multi-language,
                 finance-grade accuracy, architecture/design work
    Falls back to the primary model when a tier isn't configured.
    """
    p = (prompt or "").strip()
    n = len(p)

    complex_kw = (
        "分析", "预测", "架构", "设计", "复杂", "详细", "金融", "翻译", "多语言",
        "推理", "证明", "优化", "重构", "排查", "诊断", "对比", "评估", "规划",
        "策略", "总结", "报告", "审查", "review", "analyz", "predict", "design",
        "architect", "debug", "refactor",
    )
    # Multi-step / long prompts read as complex.
    multi_step = sum(1 for k in ("然后", "并且", "同时", "第一步", "首先", "最后") if k in p)

    if any(k in p for k in complex_kw) or n > 600 or multi_step >= 2:
        return cfg.anthropic_default_opus_model or cfg.anthropic_model
    # Very short, no complexity signal → fast real-time tier.
    if n <= 30:
        return cfg.anthropic_default_haiku_model or cfg.anthropic_model
    # Default: balanced tier.
    return cfg.anthropic_default_sonnet_model or cfg.anthropic_model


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

    # Lauterbach TRACE32 — conditional external stdio MCP. The MCP server is
    # a *subprocess* (stdio transport), so it needs a real Python interpreter,
    # not the frozen exe. Dev: the venv interpreter (deps installed). Frozen:
    # fall back to `python` on PATH — the target machine must have Python
    # with lauterbachdebugger_mcp + lauterbach-trace32-rcl installed.
    if cfg.trace32_enabled:
        t32_env = {
            "T32_HOST": cfg.trace32_host,
            "T32_PORT": str(cfg.trace32_port),
        }
        if cfg.trace32_dir:
            t32_env["T32SYS"] = cfg.trace32_dir
        t32_cmd = "python" if getattr(sys, "frozen", False) else sys.executable
        mcp_servers["trace32"] = {
            "type": "stdio",
            "command": t32_cmd,
            "args": ["-m", "lauterbachdebugger_mcp"],
            "env": t32_env,
        }

    # Disable autocompact by default via inline settings JSON
    settings = '{"autoCompactEnabled": false}'

    # Thinking mode → model tier + SDK effort / max_thinking_tokens.
    # fast→haiku, pro→sonnet, promax→opus (fall back to the primary model
    # when a tier mapping isn't configured).
    effort = None
    max_thinking_tokens = None
    model = cfg.anthropic_model
    if cfg.thinking_mode == "fast":
        model = cfg.anthropic_default_haiku_model or model
    elif cfg.thinking_mode == "pro":
        model = cfg.anthropic_default_sonnet_model or model
        effort = "high"
        max_thinking_tokens = 16000
    elif cfg.thinking_mode == "promax":
        model = cfg.anthropic_default_opus_model or model
        effort = "high"
        max_thinking_tokens = 32000

    # Log the env that will reach the claude.exe subprocess (options.env).
    # NOTE: claude.exe also reads settings.json/settings.local.json env sections
    # via CLAUDE_CONFIG_DIR, which can override these.
    import logging as _logging
    _log = _logging.getLogger(__name__)
    _log.info("SDK env (options.env): %s", {
        k: (v[:8] + "..." if k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN") and v else v)
        for k, v in cfg.extra_env.items()
    })
    _log.info("SDK model=%s (thinking_mode=%s) effort=%s setting_sources=user,project,local",
              model, cfg.thinking_mode, effort)

    return ClaudeAgentOptions(
        cli_path=_resolve_cli_path(),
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
        model=model,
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
