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

    # ── GitLab ────────────────────────────────────────────────────────
    gitlab_enabled: bool = False
    gitlab_url: str = "https://gitlab.com"
    gitlab_token: SecretStr | None = None

    # ── Browser ───────────────────────────────────────────────────────
    browser_enabled: bool = False

    # ── Skills ────────────────────────────────────────────────────────
    skills: list[str] | Literal["all"] = "all"

    # ── Memory ────────────────────────────────────────────────────────
    memory_dir: Path = Path("./memory")

    # ── Permission ────────────────────────────────────────────────────
    permission_mode: Literal[
        "default", "acceptEdits", "plan", "bypassPermissions", "dontAsk", "auto"
    ] = "bypassPermissions"

    # ── Thinking ──────────────────────────────────────────────────────
    thinking_mode: Literal["fast", "pro"] | None = None

    # ── Budget ────────────────────────────────────────────────────────
    max_budget_usd: float | None = None
    max_turns: int | None = None

    # ── Diff ──────────────────────────────────────────────────────────
    mr_diff_max_lines: int = 2000

    @property
    def extra_env(self) -> dict[str, str]:
        """Build the env dict for ClaudeAgentOptions from credential fields."""
        env: dict[str, str] = {}
        if self.anthropic_api_key:
            env["ANTHROPIC_API_KEY"] = self.anthropic_api_key.get_secret_value()
        if self.anthropic_base_url:
            env["ANTHROPIC_BASE_URL"] = self.anthropic_base_url
        return env
