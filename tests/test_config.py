from your_agent.core.config import AgentConfig


class TestAgentConfigDefaults:
    def test_default_gitlab_disabled(self):
        cfg = AgentConfig()
        assert cfg.gitlab_enabled is False

    def test_default_browser_disabled(self):
        cfg = AgentConfig()
        assert cfg.browser_enabled is False

    def test_default_memory_dir(self):
        cfg = AgentConfig()
        assert cfg.memory_dir.name == "memory"

    def test_default_permission_mode(self):
        cfg = AgentConfig()
        assert cfg.permission_mode == "default"

    def test_default_budget_unset(self):
        cfg = AgentConfig()
        assert cfg.max_budget_usd is None
        assert cfg.max_turns is None

    def test_default_mr_diff_max_lines(self):
        cfg = AgentConfig()
        assert cfg.mr_diff_max_lines == 2000


class TestAgentConfigFromEnv:
    def test_env_prefix_works(self, monkeypatch):
        monkeypatch.setenv("AGENT_GITLAB_ENABLED", "true")
        monkeypatch.setenv("AGENT_PERMISSION_MODE", "dontAsk")
        cfg = AgentConfig()
        assert cfg.gitlab_enabled is True
        assert cfg.permission_mode == "dontAsk"

    def test_secret_str_loaded_from_env(self, monkeypatch):
        monkeypatch.setenv("AGENT_GITLAB_TOKEN", "glpat-abcdef")
        cfg = AgentConfig()
        assert cfg.gitlab_token is not None
        assert cfg.gitlab_token.get_secret_value() == "glpat-abcdef"
