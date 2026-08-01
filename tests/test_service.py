import pytest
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
