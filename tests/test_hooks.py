import pytest
from your_agent.core.hooks import audit_gate, compact_guide, RED_LINES


class TestAuditGate:
    def test_returns_empty_for_safe_bash(self):
        result = audit_gate(
            {"tool_name": "Bash", "tool_input": {"command": "ls -la"}},
            "toolu_001",
            None,
        )
        assert result == {}

    def test_returns_empty_for_read_tool(self):
        result = audit_gate(
            {"tool_name": "Read", "tool_input": {"file_path": "/tmp/foo"}},
            "toolu_002",
            None,
        )
        assert result == {}

    def test_denies_rm_rf(self):
        result = audit_gate(
            {"tool_name": "Bash", "tool_input": {"command": "rm -rf /etc/passwd"}},
            "toolu_003",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"
        assert "rm -rf" in result["hookSpecificOutput"]["permissionDecisionReason"]

    def test_denies_git_push_force(self):
        result = audit_gate(
            {"tool_name": "Bash", "tool_input": {"command": "git push --force origin main"}},
            "toolu_004",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"

    def test_denies_git_push_f_short(self):
        result = audit_gate(
            {"tool_name": "Bash", "tool_input": {"command": "git push -f"}},
            "toolu_005",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"

    def test_denies_write_to_env_file(self):
        result = audit_gate(
            {"tool_name": "Write", "tool_input": {"file_path": "/app/.env"}},
            "toolu_006",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"

    def test_denies_write_to_git_internal(self):
        result = audit_gate(
            {"tool_name": "Write", "tool_input": {"file_path": "/repo/.git/config"}},
            "toolu_007",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"

    def test_denies_write_to_credentials_path(self):
        result = audit_gate(
            {"tool_name": "Edit", "tool_input": {"file_path": "/etc/credentials/stuff"}},
            "toolu_008",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"

    def test_denies_write_to_secret_path(self):
        result = audit_gate(
            {"tool_name": "Write", "tool_input": {"file_path": "my-secrets.yaml"}},
            "toolu_009",
            None,
        )
        assert result["hookSpecificOutput"]["permissionDecision"] == "deny"

    def test_allows_write_to_normal_file(self):
        result = audit_gate(
            {"tool_name": "Write", "tool_input": {"file_path": "/app/config.py"}},
            "toolu_010",
            None,
        )
        assert result == {}


class TestCompactGuide:
    def test_returns_guidance_string(self):
        result = compact_guide(
            {"hook_event_name": "PreCompact", "trigger": "auto", "custom_instructions": None},
            None,
            None,
        )
        assert isinstance(result, str)
        assert len(result) > 0

    def test_returns_string_for_manual_trigger(self):
        result = compact_guide(
            {"hook_event_name": "PreCompact", "trigger": "manual", "custom_instructions": None},
            None,
            None,
        )
        assert isinstance(result, str)

    def test_preserves_caller_custom_instructions(self):
        result = compact_guide(
            {
                "hook_event_name": "PreCompact",
                "trigger": "manual",
                "custom_instructions": "Keep all function signatures.",
            },
            None,
            None,
        )
        assert "Keep all function signatures." in result
        assert "file paths" in result  # our injected guidance is still present
