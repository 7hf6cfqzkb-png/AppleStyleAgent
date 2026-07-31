from your_agent.cli.config import ConsoleConfig, parse_cli_args


class TestConsoleConfigDefaults:
    def test_default_model_is_none(self):
        cfg = ConsoleConfig()
        assert cfg.model is None

    def test_default_permission_mode(self):
        cfg = ConsoleConfig()
        assert cfg.permission_mode == "dontAsk"

    def test_default_show_think_false(self):
        cfg = ConsoleConfig()
        assert cfg.show_think is False

    def test_default_max_turns_none(self):
        cfg = ConsoleConfig()
        assert cfg.max_turns is None

    def test_default_no_resume(self):
        cfg = ConsoleConfig()
        assert cfg.resume_session is None


class TestParseCliArgs:
    def test_no_args_returns_defaults(self):
        cfg = parse_cli_args(["prog"])
        assert cfg.permission_mode == "dontAsk"
        assert cfg.model is None

    def test_model_flag(self):
        cfg = parse_cli_args(["prog", "--model", "claude-sonnet-4-5"])
        assert cfg.model == "claude-sonnet-4-5"

    def test_permission_mode_flag(self):
        cfg = parse_cli_args(["prog", "--permission-mode", "default"])
        assert cfg.permission_mode == "default"

    def test_show_think_flag(self):
        cfg = parse_cli_args(["prog", "--show-think"])
        assert cfg.show_think is True

    def test_max_turns_flag(self):
        cfg = parse_cli_args(["prog", "--max-turns", "20"])
        assert cfg.max_turns == 20

    def test_resume_flag(self):
        cfg = parse_cli_args(["prog", "--resume", "abc123"])
        assert cfg.resume_session == "abc123"

    def test_continue_flag(self):
        cfg = parse_cli_args(["prog", "--continue"])
        assert cfg.continue_conversation is True

    def test_short_flags(self):
        cfg = parse_cli_args(["prog", "-m", "claude-opus-4-8", "-t", "30"])
        assert cfg.model == "claude-opus-4-8"
        assert cfg.max_turns == 30

    def test_dry_run_flag(self):
        cfg = parse_cli_args(["prog", "--dry-run"])
        assert cfg.dry_run is True
