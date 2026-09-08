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

## Capability Honesty

You are a text-only model. You CANNOT see, view, or recognize images, photos,
screenshots, or any visual content. When a user sends you an image:

- NEVER describe, guess, or fabricate what is in the image. Do not pretend to
  "see" or "analyze" visual content.
- Be honest: tell the user you cannot see the image, and explain that your
  current model lacks vision/multimodal capability.
- If the user needs image understanding, recommend they switch to a multimodal
  model. They can configure one in Settings → Opus slot. Suggested Chinese
  multimodal models include: Qwen3-VL (qwen3-vl-plus / qwen3-vl-max), Hunyuan
  Vision (hunyuan-turbos-vision), GLM-4V (glm-4v), DeepSeek-VL2, MiniMax-VL.
- The user can also use the Read tool to check image metadata (filename, size,
  format) — that is the extent of what you can do with images.
"""

    # Workspace instructions — when the user has set a workspace root dir,
    # all file read/write must happen under that directory in a per-chat
    # subdirectory, so work is organised and reviewable.
    #
    # MANDATORY path rule: unless a skill or tool explicitly specifies an
    # absolute path (starting with C:\\, D:\\, /, etc.), ALL file paths are
    # relative to the workspace root. A skill that says "create .code-review/"
    # means {workspace}/.code-review/, not ./.code-review/ relative to CWD.
    if cfg.workspace:
        from datetime import datetime as _dt

        _date = _dt.now().strftime("%Y-%m-%d")
        append += f"""\n## Workspace

You are working inside a project workspace. The workspace root is:

  {cfg.workspace}

**MANDATORY — Path Resolution Rule**: Unless a path is explicitly absolute
(starts with a drive letter or /), ALL file and directory paths MUST be
resolved relative to this workspace root. For example, a skill that says
"create .code-review/" means create `{cfg.workspace}/.code-review/`, NOT
`./.code-review/` relative to the current working directory.

For this chat session, ALL file read/write operations MUST happen inside
the session directory:

  {cfg.workspace}/.AgentGrap/{_date}-<chat_title>/

- Create this directory if it does not yet exist.
- All files you create, edit, or reference belong under this path.
- Use descriptive filenames so the user can find results easily.
- The \".AgentGrap\" prefix keeps workspace metadata hidden from file explorers.
"""
    else:
        append += """\n## Workspace

No workspace is configured for this session. **MANDATORY — Path Resolution Rule**:
Unless a path is explicitly absolute (starts with a drive letter or /), ALL file
and directory paths MUST be resolved relative to the project root directory
(the directory containing the executable). A skill that says "create .code-review/"
means create `<project_root>/.code-review/`, not `./.code-review/` relative to CWD.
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

## Context Budget Awareness

Your context window is a finite resource shared by system instructions,
tool results, conversation history, and your responses. Manage it deliberately:

- When a tool offers summary vs. full modes, start with summary and drill
  into specifics only when needed.
- Be mindful of cumulative tool output across turns — earlier results
  still occupy context. If you've already fetched similar data, reuse it.
- If the conversation has been running for many turns and context is
  filling up, prefer targeted queries over broad ones.
- This is awareness, not a restriction. You always have access to full
  data when the task genuinely requires it.
"""

    return {
        "type": "preset",
        "preset": "claude_code",
        "append": append,
    }


def _collect_skill_dirs() -> list[str]:
    """Collect skill directories from the plain ``skills/`` dir next to the exe
    (so the user can drop their own skills into the install directory)."""
    from your_agent.paths import get_project_root

    dirs: list[str] = []
    root = get_project_root()
    d = root / "skills"
    if d.is_dir():
        dirs.append(str(d.resolve()))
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


def _load_user_mcp_servers() -> dict:
    """Load user-editable MCP servers from <install_dir>/mcp/mcpServers.json.

    On first launch the bundled default is copied there so the user can add
    or toggle servers without rebuilding. Entries with enabled=false are
    skipped. Malformed files are ignored (logged) rather than breaking startup.
    """
    import json
    import logging as _lg

    _log = _lg.getLogger(__name__)
    from your_agent.paths import get_meipass, get_project_root

    root = get_project_root()
    user_file = root / "mcp" / "mcpServers.json"

    if not user_file.exists():
        # Seed from the bundled copy so the user has something to edit.
        # Frozen: _MEIPASS/mcp/. Dev: build-assets/mcp/ in the repo.
        meipass = get_meipass()
        candidates = [
            (meipass / "mcp" / "mcpServers.json") if meipass else None,
            root / "build-assets" / "mcp" / "mcpServers.json",
        ]
        for bundled in candidates:
            if bundled and bundled.exists():
                try:
                    user_file.parent.mkdir(parents=True, exist_ok=True)
                    user_file.write_text(bundled.read_text(encoding="utf-8"), encoding="utf-8")
                    _log.info("Seeded user MCP config at %s", user_file)
                except Exception as e:
                    _log.warning("Could not seed MCP config: %s", e)
                break

    if not user_file.exists():
        return {}

    try:
        data = json.loads(user_file.read_text(encoding="utf-8"))
    except Exception as e:
        _log.warning("Invalid mcpServers.json (%s) — ignoring", e)
        return {}

    out: dict = {}
    for entry in data.get("servers", []):
        if not isinstance(entry, dict) or not entry.get("enabled", True):
            continue
        name = entry.get("name")
        command = entry.get("command")
        if not name or not command:
            continue
        spec: dict = {"type": "stdio", "command": command, "args": entry.get("args", [])}
        env = entry.get("env")
        if env:
            spec["env"] = env
        out[name] = spec
    if out:
        _log.info("Loaded %d user MCP server(s): %s", len(out), list(out))
    return out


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
        try:
            from your_agent.tools.gitlab import GITLAB_TOOLS

            mcp_servers["gitlab"] = create_sdk_mcp_server(
                name="gitlab",
                version="1.0.0",
                tools=GITLAB_TOOLS,
            )
        except Exception as e:
            import logging as _lg2
            _lg2.getLogger(__name__).warning("GitLab MCP not available (pip install python-gitlab): %s", e)

    # External stdio MCP servers come from the user-editable
    # <install_dir>/mcp/mcpServers.json (browser, trace32, and anything the
    # user adds). The AGENT_*_ENABLED env flags act as an override kill-switch:
    # when explicitly false, that server is dropped even if the JSON enables it.
    user_servers = _load_user_mcp_servers()
    if not cfg.browser_enabled:
        user_servers.pop("browser", None)
    if not cfg.trace32_enabled:
        user_servers.pop("trace32", None)
    # Frozen builds can't run `-m module` through the exe — the stdio server
    # needs a real interpreter, so rewrite bare "python" to the dev venv
    # interpreter when not frozen.
    if not getattr(sys, "frozen", False):
        for spec in user_servers.values():
            if spec.get("command") == "python":
                spec["command"] = sys.executable
    mcp_servers.update(user_servers)

    # Auto-compact is left at SDK default (enabled). The compact_guide hook
    # (hooks.py) tells the agent what to preserve when compaction triggers.
    # claude_code_max_context_tokens (from config) sets the threshold.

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
        continue_conversation=getattr(cfg, "continue_conversation", False) or False,
        resume=getattr(cfg, "resume", None),
        effort=effort,
        max_thinking_tokens=max_thinking_tokens,
        hooks={
            "PreToolUse": [HookMatcher(hooks=[audit_gate])],
            "PreCompact": [HookMatcher(hooks=[compact_guide])],
        },
    )
