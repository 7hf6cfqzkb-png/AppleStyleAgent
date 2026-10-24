from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class AgentConfig(BaseSettings):
    """Configuration for the Agent. All fields are loadable from AGENT_ prefixed env vars."""

    model_config = SettingsConfigDict(
        env_prefix="AGENT_",
        arbitrary_types_allowed=True,
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    # ── API credentials ──────────────────────────────────────────────
    anthropic_api_key: SecretStr | None = Field(
        default=None,
        validation_alias="ANTHROPIC_API_KEY",
        description="Anthropic API key. Reads from ANTHROPIC_API_KEY env var.",
    )
    anthropic_base_url: str | None = Field(
        default=None,
        validation_alias="ANTHROPIC_BASE_URL",
        description="Base URL for the Anthropic API. Reads from ANTHROPIC_BASE_URL.",
    )
    anthropic_model: str | None = Field(
        default=None,
        validation_alias="ANTHROPIC_MODEL",
        description="Model override. Reads from ANTHROPIC_MODEL.",
    )
    anthropic_fast_model: str | None = Field(
        default=None,
        validation_alias="ANTHROPIC_FAST_MODEL",
        description="Fast/fallback model. Reads from ANTHROPIC_FAST_MODEL.",
    )
    anthropic_auth_token: SecretStr | None = Field(
        default=None,
        validation_alias="ANTHROPIC_AUTH_TOKEN",
        description="Bearer auth token for endpoints that use Authorization: Bearer "
        "(e.g. Aliyun Bailian). Reads from ANTHROPIC_AUTH_TOKEN.",
    )

    # ── Model-tier mappings (forwarded to the claude subprocess env) ──
    anthropic_default_haiku_model: str | None = Field(
        default=None, validation_alias="ANTHROPIC_DEFAULT_HAIKU_MODEL",
    )
    anthropic_default_sonnet_model: str | None = Field(
        default=None, validation_alias="ANTHROPIC_DEFAULT_SONNET_MODEL",
    )
    anthropic_default_opus_model: str | None = Field(
        default=None, validation_alias="ANTHROPIC_DEFAULT_OPUS_MODEL",
    )
    claude_code_subagent_model: str | None = Field(
        default=None, validation_alias="CLAUDE_CODE_SUBAGENT_MODEL",
    )
    claude_code_max_context_tokens: str | None = Field(
        default=None, validation_alias="CLAUDE_CODE_MAX_CONTEXT_TOKENS",
    )

    # ── GitLab ────────────────────────────────────────────────────────
    gitlab_enabled: bool = True
    gitlab_url: str = "https://gitlab.com"
    gitlab_token: SecretStr | None = None

    # ── Browser ───────────────────────────────────────────────────────
    browser_enabled: bool = True

    # ── Lauterbach TRACE32 (external stdio MCP) ──────────────────────
    trace32_enabled: bool = True
    trace32_host: str = "localhost"
    trace32_port: int = 20000
    trace32_dir: str = ""  # T32SYS install dir, e.g. C:\T32 (optional)

    # ── Skills ────────────────────────────────────────────────────────
    skills: list[str] | Literal["all"] = "all"

    # ── Memory ────────────────────────────────────────────────────────
    memory_dir: Path = Path("./memory")

    # ── Workspace (session-scoped file root) ───────────────────────
    workspace: str = ""

    # ── Session context (resume / continue) ──────────────────────────
    continue_conversation: bool = False
    resume: str | None = None

    # ── Permission ────────────────────────────────────────────────────
    permission_mode: Literal[
        "default", "acceptEdits", "plan", "bypassPermissions", "dontAsk", "auto"
    ] = "bypassPermissions"

    # ── Thinking ──────────────────────────────────────────────────────
    thinking_mode: Literal["fast", "pro", "promax", "auto"] | None = "auto"

    # ── Budget ────────────────────────────────────────────────────────
    max_budget_usd: float | None = None
    max_turns: int | None = None

    # ── Streaming ─────────────────────────────────────────────────────
    # Agent.stream() 的 idle 超时（单位：秒）—— 对应 agent.py 中
    # Agent.stream() 内的 idle_secs：SDK 消息流静默超过该时长即视为卡死，
    # 记 warning 并抛 StreamIdleTimeoutError（不再静默 return）。
    # 覆盖方式沿用本文件的既有约定：环境变量 AGENT_STREAM_IDLE_TIMEOUT
    # （env_prefix="AGENT_"）或 .env 中的同名键。
    stream_idle_timeout: float = 300.0

    # ── Diff ──────────────────────────────────────────────────────────
    mr_diff_max_lines: int = 2000

    @property
    def extra_env(self) -> dict[str, str]:
        """Build the env dict for ClaudeAgentOptions from credential/model fields.

        These are injected into the spawned ``claude`` subprocess. When a key is
        absent it is simply not set, so the subprocess falls back to whatever the
        project ``.claude/settings.json`` (or inherited env) provides.
        """
        env: dict[str, str] = {}
        # Inject at most ONE credential. ANTHROPIC_AUTH_TOKEN (Authorization:
        # Bearer, used by Aliyun Bailian / Volcano Ark / etc.) takes precedence;
        # ANTHROPIC_API_KEY (x-api-key) is only used when no auth token is set.
        # If both leaked into the subprocess, the CLI could pick the wrong key
        # (e.g. a stale .env ANTHROPIC_API_KEY overriding the profile's token).
        if self.anthropic_auth_token:
            env["ANTHROPIC_AUTH_TOKEN"] = self.anthropic_auth_token.get_secret_value()
        elif self.anthropic_api_key:
            env["ANTHROPIC_API_KEY"] = self.anthropic_api_key.get_secret_value()
        if self.anthropic_base_url:
            env["ANTHROPIC_BASE_URL"] = self.anthropic_base_url
        if self.anthropic_model:
            env["ANTHROPIC_MODEL"] = self.anthropic_model
        if self.anthropic_default_haiku_model:
            env["ANTHROPIC_DEFAULT_HAIKU_MODEL"] = self.anthropic_default_haiku_model
        if self.anthropic_default_sonnet_model:
            env["ANTHROPIC_DEFAULT_SONNET_MODEL"] = self.anthropic_default_sonnet_model
        if self.anthropic_default_opus_model:
            env["ANTHROPIC_DEFAULT_OPUS_MODEL"] = self.anthropic_default_opus_model
        if self.claude_code_subagent_model:
            env["CLAUDE_CODE_SUBAGENT_MODEL"] = self.claude_code_subagent_model
        if self.claude_code_max_context_tokens:
            env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"] = str(
                self.claude_code_max_context_tokens
            )
        # Redirect all Claude state (settings, projects, sessions, tasks,
        # history) into the project's .claude/ dir for self-containment.
        env["CLAUDE_CONFIG_DIR"] = str(self.claude_config_dir)
        return env

    @property
    def claude_config_dir(self) -> Path:
        """Project-local Claude config dir (replaces ~/.claude).

        Frozen (PyInstaller): next to the .exe so state persists.
        Dev: project root's .claude/ dir.
        """
        from your_agent.paths import get_project_root
        return (get_project_root() / ".claude").resolve()
