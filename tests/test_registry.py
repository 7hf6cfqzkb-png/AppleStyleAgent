import pytest
from pathlib import Path
from your_agent.core.config import AgentConfig
from your_agent.tools.registry import build_options


class TestBuildOptions:
    def test_returns_claude_agent_options(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        opts = build_options(cfg)
        from claude_agent_sdk import ClaudeAgentOptions
        assert isinstance(opts, ClaudeAgentOptions)

    def test_tools_preset_is_claude_code(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        opts = build_options(cfg)
        assert opts.tools == {"type": "preset", "preset": "claude_code"}

    def test_memory_server_always_present(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        opts = build_options(cfg)
        assert opts.mcp_servers is not None
        assert "memory" in opts.mcp_servers

    def test_gitlab_server_when_enabled(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory", gitlab_enabled=True)
        opts = build_options(cfg)
        assert "gitlab" in opts.mcp_servers

    def test_gitlab_server_absent_when_disabled(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory", gitlab_enabled=False)
        opts = build_options(cfg)
        assert "gitlab" not in opts.mcp_servers

    def test_browser_server_when_enabled(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory", browser_enabled=True)
        opts = build_options(cfg)
        assert "browser" in opts.mcp_servers
        assert opts.mcp_servers["browser"]["type"] == "stdio"
        assert opts.mcp_servers["browser"]["command"] == "npx"

    def test_browser_server_absent_when_disabled(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory", browser_enabled=False)
        opts = build_options(cfg)
        assert "browser" not in opts.mcp_servers

    def test_setting_sources_always_has_project(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        opts = build_options(cfg)
        assert "project" in (opts.setting_sources or [])

    def test_hooks_present(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory")
        opts = build_options(cfg)
        assert opts.hooks is not None
        assert "PreToolUse" in opts.hooks
        assert "PreCompact" in opts.hooks

    def test_permission_mode_passed_through(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory", permission_mode="dontAsk")
        opts = build_options(cfg)
        assert opts.permission_mode == "dontAsk"

    def test_budget_fields_passed_through(self, tmp_path):
        cfg = AgentConfig(memory_dir=tmp_path / "memory", max_budget_usd=5.0, max_turns=100)
        opts = build_options(cfg)
        assert opts.max_budget_usd == 5.0
        assert opts.max_turns == 100

    def test_system_prompt_includes_memory_index(self, tmp_path):
        memory_dir = tmp_path / "memory"
        memory_dir.mkdir()
        (memory_dir / "MEMORY.md").write_text("- [fact](fact.md) — stub\n")
        cfg = AgentConfig(memory_dir=memory_dir)
        opts = build_options(cfg)
        assert opts.system_prompt is not None
        sp = opts.system_prompt
        assert isinstance(sp, dict)
        assert sp.get("preset") == "claude_code"
        assert "- [fact](fact.md)" in sp.get("append", "")
