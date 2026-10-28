import json

from your_agent.service.schemas import (
    ApiError,
    ConfigPatchRequest,
    ConfigResponse,
    ModelListResponse,
    PromptRequest,
    SessionListResponse,
    SessionResponse,
    StreamMessage,
)


class TestPromptRequest:
    def test_minimal_prompt(self):
        msg = PromptRequest(type="prompt", text="hello")
        assert msg.type == "prompt"
        assert msg.text == "hello"
        assert msg.session_id is None

    def test_prompt_with_session_id(self):
        msg = PromptRequest(type="prompt", text="hello", session_id="sess_123")
        assert msg.session_id == "sess_123"

    def test_serialize_to_json(self):
        msg = PromptRequest(type="prompt", text="hello", session_id="sess_123")
        data = json.loads(msg.model_dump_json())
        assert data == {
            "type": "prompt",
            "text": "hello",
            "session_id": "sess_123",
            "workspace": "",
            # Turn contract: the client tags its prompt so the server's
            # `prompt_accepted` / `prompt_rejected` can be matched to it.
            "client_msg_id": None,
            "include_reasoning": False,
        }

    def test_deserialize_from_json(self):
        raw = '{"type": "prompt", "text": "hello"}'
        msg = PromptRequest.model_validate_json(raw)
        assert msg.type == "prompt"
        assert msg.text == "hello"


class TestStreamMessage:
    def test_thinking_message(self):
        msg = StreamMessage(type="thinking", text="Let me think...")
        assert msg.type == "thinking"
        assert msg.text == "Let me think..."

    def test_tool_call_message(self):
        msg = StreamMessage(
            type="tool_call",
            tool="Read",
            input={"file_path": "/tmp/test.py"},
            tool_use_id="tu_001",
        )
        assert msg.tool == "Read"
        assert msg.input == {"file_path": "/tmp/test.py"}

    def test_tool_result_message(self):
        msg = StreamMessage(
            type="tool_result",
            tool="Read",
            output="file contents here",
            tool_use_id="tu_001",
        )
        assert msg.output == "file contents here"

    def test_assistant_message(self):
        msg = StreamMessage(type="assistant", text="I found the issue.")
        assert msg.type == "assistant"
        assert msg.text == "I found the issue."

    def test_done_message(self):
        msg = StreamMessage(type="done", session_id="sess_123")
        assert msg.session_id == "sess_123"

    def test_error_message(self):
        msg = StreamMessage(type="error", message="Budget exhausted")
        assert msg.type == "error"
        assert msg.message == "Budget exhausted"

    def test_serialize_to_json_minimal(self):
        msg = StreamMessage(type="assistant", text="ok")
        data = json.loads(msg.model_dump_json(exclude_none=True))
        # `multi_select` is a non-optional bool (ask_user field) so it is
        # always present; every turn-scoped field is None and must be omitted.
        assert data == {"type": "assistant", "text": "ok", "multi_select": False}
        assert "turn_id" not in data
        assert "client_msg_id" not in data

    def test_deserialize_from_json(self):
        raw = '{"type": "thinking", "text": "Let me see..."}'
        msg = StreamMessage.model_validate_json(raw)
        assert msg.type == "thinking"
        assert msg.text == "Let me see..."

    def test_tool_call_serialize_omits_none(self):
        msg = StreamMessage(type="tool_call", tool="Read", input={"x": 1}, tool_use_id="tu_1")
        data = json.loads(msg.model_dump_json(exclude_none=True))
        assert "text" not in data
        assert "output" not in data
        assert data["tool"] == "Read"


class TestSessionResponse:
    def test_session_response(self):
        resp = SessionResponse(
            id="sess_123",
            title="Fix flaky test",
            model="claude-fable-5",
            created_at="2026-08-01T00:00:00Z",
            updated_at="2026-08-01T00:01:00Z",
        )
        assert resp.id == "sess_123"
        assert resp.title == "Fix flaky test"

    def test_serialize_session_response(self):
        resp = SessionResponse(
            id="sess_123",
            title="Fix flaky test",
            model="claude-fable-5",
            created_at="2026-08-01T00:00:00Z",
            updated_at="2026-08-01T00:01:00Z",
        )
        data = json.loads(resp.model_dump_json())
        assert "is_deleted" not in data  # internal field not exposed


class TestSessionListResponse:
    def test_session_list(self):
        resp = SessionListResponse(
            sessions=[
                SessionResponse(
                    id="s1", title="T1", model="claude-fable-5",
                    created_at="2026-08-01T00:00:00Z", updated_at="2026-08-01T00:01:00Z",
                )
            ]
        )
        assert len(resp.sessions) == 1


class TestModelListResponse:
    def test_model_list(self):
        resp = ModelListResponse(
            models=[
                {"id": "claude-fable-5", "name": "Claude Fable 5", "available": True},
                {"id": "claude-opus-5", "name": "Claude Opus 5", "available": True},
            ],
            current="claude-fable-5",
        )
        assert len(resp.models) == 2
        assert resp.current == "claude-fable-5"


class TestConfigResponse:
    def test_config_response(self):
        resp = ConfigResponse(
            anthropic_api_key="sk-...xyz",
            anthropic_base_url="https://api.anthropic.com",
            anthropic_model="claude-fable-5",
            max_budget_usd=10.0,
            max_turns=50,
            gitlab_enabled=False,
            browser_enabled=False,
        )
        assert resp.anthropic_model == "claude-fable-5"


class TestConfigPatchRequest:
    def test_partial_update(self):
        patch = ConfigPatchRequest(anthropic_model="claude-opus-5")
        assert patch.anthropic_model == "claude-opus-5"
        assert patch.max_budget_usd is None

    def test_serialize_only_set_fields(self):
        patch = ConfigPatchRequest(anthropic_model="claude-opus-5")
        data = json.loads(patch.model_dump_json(exclude_none=True))
        assert data == {"anthropic_model": "claude-opus-5"}
        assert "max_budget_usd" not in data


class TestApiError:
    def test_api_error(self):
        err = ApiError(detail="Not found", status_code=404)
        assert err.detail == "Not found"
        assert err.status_code == 404
