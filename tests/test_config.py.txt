"""
Tests for AgentConfig.

Because the test runner's shell environment may have ANTHROPIC_* env vars
set and a .env file on disk, every test explicitly passes ``_env_file=None``
to suppress dotenv loading, and an autouse fixture clears the ANTHROPIC_*
variables via monkeypatch.
"""

import pytest

from your_agent.core.config import AgentConfig


@pytest.fixture(autouse=True)
def _clean_anthropic_env(monkeypatch):
    """Remove ANTHROPIC_* env vars so tests don't pick up shell/session values."""
    for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_MODEL"):
        monkeypatch.delenv(key, raising=False)


class TestAgentConfigDefaults:
    def test_default_gitlab_disabled(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.gitlab_enabled is False

    def test_default_browser_disabled(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.browser_enabled is False

    def test_default_memory_dir(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.memory_dir.name == "memory"

    def test_default_permission_mode(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.permission_mode == "default"

    def test_default_budget_unset(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.max_budget_usd is None
        assert cfg.max_turns is None

    def test_default_mr_diff_max_lines(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.mr_diff_max_lines == 2000

    def test_default_api_key_is_none(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.anthropic_api_key is None

    def test_default_base_url_is_none(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.anthropic_base_url is None

    def test_default_model_is_none(self):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.anthropic_model is None


class TestAgentConfigFromEnv:
    def test_env_prefix_works(self, monkeypatch):
        monkeypatch.setenv("AGENT_GITLAB_ENABLED", "true")
        monkeypatch.setenv("AGENT_PERMISSION_MODE", "dontAsk")
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.gitlab_enabled is True
        assert cfg.permission_mode == "dontAsk"

    def test_secret_str_loaded_from_env(self, monkeypatch):
        monkeypatch.setenv("AGENT_GITLAB_TOKEN", "glpat-abcdef")
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.gitlab_token is not None
        assert cfg.gitlab_token.get_secret_value() == "glpat-abcdef"

    def test_anthropic_api_key_from_env(self, monkeypatch):
        monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-env-test")
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.anthropic_api_key is not None
        assert cfg.anthropic_api_key.get_secret_value() == "sk-env-test"

    def test_anthropic_base_url_from_env(self, monkeypatch):
        monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://api.example.com")
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.anthropic_base_url == "https://api.example.com"

    def test_anthropic_model_from_env(self, monkeypatch):
        monkeypatch.setenv("ANTHROPIC_MODEL", "deepseek-v4-pro")
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.anthropic_model == "deepseek-v4-pro"


class TestExtraEnv:
    def test_empty_when_no_credentials(self, monkeypatch):
        cfg = AgentConfig(_env_file=None)  # type: ignore[call-arg]
        assert cfg.extra_env == {}

    def test_includes_api_key_when_set(self):
        cfg = AgentConfig(
            _env_file=None,  # type: ignore[call-arg]
            anthropic_api_key="sk-test",  # type: ignore[arg-type]
        )
        env = cfg.extra_env
        assert env["ANTHROPIC_API_KEY"] == "sk-test"

    def test_includes_base_url_when_set(self):
        cfg = AgentConfig(
            _env_file=None,  # type: ignore[call-arg]
            anthropic_base_url="https://api.deepseek.com/anthropic",
        )
        env = cfg.extra_env
        assert env["ANTHROPIC_BASE_URL"] == "https://api.deepseek.com/anthropic"
        assert "ANTHROPIC_API_KEY" not in env
