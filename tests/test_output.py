from unittest.mock import patch

import pytest

from your_agent.cli.output import OutputFormatter


class TestOutputFormatter:
    @pytest.fixture
    def out(self):
        return OutputFormatter(show_think=False)

    @pytest.fixture
    def out_with_think(self):
        return OutputFormatter(show_think=True)

    def test_text_delta_prints_to_stdout(self, out):
        with patch("sys.stdout.write") as mock_write:
            out.on_text_delta("Hello")
            mock_write.assert_called_once_with("Hello")

    def test_text_delta_flushes(self, out):
        with patch("sys.stdout.flush") as mock_flush:
            out.on_text_delta("x")
            mock_flush.assert_called_once()

    def test_tool_use_prints_name_and_input(self, out):
        with patch("builtins.print") as mock_print:
            out.on_tool_use("Bash", {"command": "ls"})
            assert mock_print.call_count >= 1
            output = "".join(str(a[0]) for a in mock_print.call_args_list if a[0])
            assert "Bash" in output
            assert "ls" in output

    def test_tool_use_empty_input_renders_parens(self, out):
        with patch("builtins.print") as mock_print:
            out.on_tool_use("Skill", {})
            assert mock_print.call_count >= 1
            output = str(mock_print.call_args_list[0][0][0])
            assert "Skill" in output  # tool name present
            assert "()" in output     # empty parens present

    def test_tool_result_prints_summary(self, out):
        with patch("builtins.print") as mock_print:
            out.on_tool_result("Bash", "file1.txt\nfile2.txt")
            mock_print.assert_called()
            output = str(mock_print.call_args_list[0][0][0])
            assert "Bash" in output

    def test_thinking_not_printed_when_show_think_false(self, out):
        with patch("builtins.print") as mock_print:
            out.on_thinking("I should use Bash here")
            mock_print.assert_not_called()

    def test_thinking_printed_when_show_think_true(self, out_with_think):
        with patch("builtins.print") as mock_print:
            out_with_think.on_thinking("I should use Bash here")
            mock_print.assert_called()

    def test_on_result_prints_cost_and_turns(self, out):
        with patch("builtins.print") as mock_print:
            out.on_result("All done", cost=0.05, turns=3)
            assert mock_print.call_count >= 1
            calls = [(ca[0] if ca[0] else ()) for ca in mock_print.call_args_list]
            output = "".join(str(a[0]) for a in calls if a)
            assert "$0.05" in output
            assert "3" in output

    def test_on_result_no_cost_prints_nothing_extra(self, out):
        with patch("builtins.print") as mock_print:
            out.on_result("Done")
            mock_print.assert_called_once_with()

    def test_on_error_prints_to_stderr(self, out):
        with patch("sys.stderr.write") as mock_write:
            out.on_error("Something went wrong")
            assert mock_write.call_args_list
            output = "".join(str(a[0]) for a, _ in mock_write.call_args_list)
            assert "Something went wrong" in output

    def test_newline_prints_blank_line(self, out):
        with patch("builtins.print") as mock_print:
            out.newline()
            mock_print.assert_called_once_with()

    def test_separator_prints_line(self, out):
        with patch("builtins.print") as mock_print:
            out.separator()
            mock_print.assert_called_once()
            output = str(mock_print.call_args[0][0])
            assert "─" in output

    def test_on_server_tool_use_prints_name(self, out):
        with patch("builtins.print") as mock_print:
            out.on_server_tool_use("Skill", {"skill": "brainstorming", "args": "test"})
            assert mock_print.call_count >= 1
            output = str(mock_print.call_args_list[0][0][0])
            assert "Skill" in output
            assert "brainstorming" in output

    def test_on_server_tool_result_prints_text(self, out):
        with patch("builtins.print") as mock_print:
            out.on_server_tool_result("Skill", "Brainstorming started…")
            mock_print.assert_called()
