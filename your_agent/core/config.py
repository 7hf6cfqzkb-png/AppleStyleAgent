from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class AgentConfig(BaseSettings):
    """Configuration for the Agent. All fields are loadable from AGENT_ prefixed env vars."""

    model_config = SettingsConfigDict(
        env_prefix="AGENT_",
        arbitrary_types_allowed=True,
    )

    gitlab_enabled: bool = False
    gitlab_url: str = "https://gitlab.com"
    gitlab_token: SecretStr | None = None

    browser_enabled: bool = False

    skills: list[str] | Literal["all"] = "all"

    memory_dir: Path = Path("./memory")

    permission_mode: Literal["default", "dontAsk"] = "default"

    max_budget_usd: float | None = None
    max_turns: int | None = None

    mr_diff_max_lines: int = 2000
