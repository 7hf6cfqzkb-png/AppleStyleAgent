import pytest
from fastapi.testclient import TestClient


class TestHealthCheck:
    @pytest.fixture
    def client(self):
        from your_agent.service.app import app
        return TestClient(app)

    def test_health_returns_ok(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
