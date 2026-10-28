from unittest.mock import patch

import pytest
from claude_agent_sdk.types import AssistantMessage, ResultMessage, TextBlock
from fastapi.testclient import TestClient

from your_agent.service.app import app


@pytest.fixture
def client():
    # Routes are mounted inside the app lifespan, so the TestClient must
    # be used as a context manager to trigger lifespan startup/shutdown.
    with TestClient(app) as c:
        yield c


class TestHealthCheck:
    def test_health_returns_ok(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}


class TestModelsEndpoint:
    def test_list_models(self, client):
        response = client.get("/models")
        assert response.status_code == 200
        data = response.json()
        assert "models" in data
        assert "current" in data
        assert len(data["models"]) >= 1
        for m in data["models"]:
            assert "id" in m
            assert "name" in m
            assert "available" in m

    def test_models_have_valid_current(self, client):
        response = client.get("/models")
        data = response.json()
        model_ids = [m["id"] for m in data["models"]]
        assert data["current"] in model_ids


class TestConfigEndpoint:
    def test_get_config(self, client):
        response = client.get("/config")
        assert response.status_code == 200
        data = response.json()
        assert "anthropic_model" in data
        assert "max_budget_usd" in data
        assert "max_turns" in data

    def test_patch_config(self, client):
        response = client.patch("/config", json={"anthropic_model": "claude-opus-5"})
        assert response.status_code == 200
        data = response.json()
        assert data["anthropic_model"] == "claude-opus-5"


class TestSessionsEndpoint:
    def test_list_sessions_empty(self, client):
        response = client.get("/sessions")
        assert response.status_code == 200
        data = response.json()
        assert data["sessions"] == []

    def test_get_session_not_found(self, client):
        response = client.get("/sessions/nonexistent")
        assert response.status_code == 404

    def test_stop_session(self, client):
        response = client.post("/sessions/sess_test/stop")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "stop_requested"


class _FakeAgent:
    """Stand-in for the real Agent that never touches the network.

    Yields a deterministic SDK message stream: one assistant text block
    followed by a non-error ResultMessage.
    """

    def __init__(self, config):
        self.config = config

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return None

    async def stream(self, prompt_text, state=None):
        if state is not None:
            state.begin_segment()
        yield AssistantMessage(
            content=[TextBlock(text="Hello world")], model="claude-fable-5"
        )
        yield ResultMessage(
            subtype="success",
            duration_ms=1,
            duration_api_ms=1,
            is_error=False,
            num_turns=1,
            session_id="s",
        )


class TestWebSocketIntegration:
    """End-to-end WebSocket flow against the ASGI app.

    The real Agent class is patched with ``_FakeAgent`` so the test exercises
    the full WebSocket handler, session persistence and stream protocol
    without making network calls or requiring API credentials.

    Note: the original plan used httpx's AsyncClient/ASGITransport for a
    websocket upgrade, but ASGITransport only supports HTTP scope. FastAPI's
    TestClient.websocket_connect drives the real ASGI lifespan and WebSocket
    handshake, so it is used here instead.
    """

    def test_health_returns_ok(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}

    def test_models_endpoint(self, client):
        response = client.get("/models")
        assert response.status_code == 200
        data = response.json()
        assert "models" in data
        assert "current" in data

    def test_config_endpoint(self, client):
        response = client.get("/config")
        assert response.status_code == 200
        data = response.json()
        assert "anthropic_model" in data

    def test_websocket_prompt_new_session(self):
        """Connect to WebSocket and send a prompt message."""
        with patch("your_agent.service.ws.Agent", _FakeAgent):
            with TestClient(app) as client:
                with client.websocket_connect("/ws/chat") as ws:
                    # Send a prompt
                    ws.send_json({"type": "prompt", "text": "Say hello in one word"})
                    # Collect messages until done or error
                    messages = []
                    while True:
                        data = ws.receive_json()
                        messages.append(data)
                        if data["type"] in ("done", "error"):
                            break
                types = [m["type"] for m in messages]
                assert "assistant" in types, f"Expected assistant text, got: {types}"
                assert "done" in types, f"Expected done, got: {types}"

    def test_websocket_handles_stop(self):
        """Connect, send a prompt, then send stop."""
        with patch("your_agent.service.ws.Agent", _FakeAgent):
            with TestClient(app) as client:
                with client.websocket_connect("/ws/chat") as ws:
                    ws.send_json({"type": "prompt", "text": "Count from 1 to 1000 slowly"})
                    # Let the stream start. The first frames of a turn are
                    # bookkeeping (`prompt_accepted`, then a `status`
                    # broadcast) — the turn contract says the user row is
                    # persisted before the first content frame.
                    data = ws.receive_json()
                    while data["type"] in ("prompt_accepted", "status"):
                        data = ws.receive_json()
                    assert data["type"] == "assistant"
                    # Stop interrupts the stream loop; connection closes cleanly
                    ws.send_json({"type": "stop"})
