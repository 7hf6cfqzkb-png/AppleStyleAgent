import pytest

from your_agent.cli.config import ConsoleConfig
from your_agent.cli.console import Console


class TestConsole:
    @pytest.fixture
    def console_cfg(self):
        return ConsoleConfig(
            permission_mode="dontAsk",
            max_turns=5,
        )

    @pytest.fixture
    def agent_cfg(self, tmp_path):
        from your_agent.core.config import AgentConfig

        return AgentConfig(
            memory_dir=tmp_path / "memory",
            permission_mode="dontAsk",
            max_turns=5,
        )

    @pytest.fixture
    def console(self, console_cfg, agent_cfg):
        return Console(
            console_config=console_cfg,
            agent_config=agent_cfg,
        )

    def test_console_init(self, console, console_cfg):
        assert console.console_config is console_cfg
        assert console._running is False

    def test_prompt_text(self, console):
        assert "You" in console.prompt_text or ">" in console.prompt_text

    @pytest.mark.parametrize(
        "text,expected",
        [
            ("/help", True),
            ("/exit", True),
            ("/quit", True),
            ("/sessions", True),
            ("  /help  ", True),
            ("not a command", False),
            ("", False),
        ],
    )
    def test_is_slash_command(self, console, text, expected):
        assert console._is_slash_command(text) is expected

    def test_handle_slash_command_exit(self, console):
        result = console._handle_slash_command("/exit")
        assert result is True
        assert console._running is False

    def test_handle_slash_command_quit(self, console):
        result = console._handle_slash_command("/quit")
        assert result is True

    def test_handle_slash_command_help(self, console):
        result = console._handle_slash_command("/help")
        assert result is False

    def test_handle_slash_command_usage(self, console):
        result = console._handle_slash_command("/usage")
        assert result is False

    def test_handle_slash_command_unknown(self, console):
        result = console._handle_slash_command("/unknown_command_xyz")
        assert result is False

    def test_handle_empty_input_continues(self, console):
        result = console._handle_slash_command("")
        assert result is False

    def test_handle_slash_command_whitespace(self, console):
        result = console._handle_slash_command("   ")
        assert result is False
