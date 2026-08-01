from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI

from your_agent.service.models_router import create_rest_router
from your_agent.service.session_manager import SessionManager
from your_agent.service.ws import create_ws_router

_session_manager: SessionManager | None = None


def get_session_manager() -> SessionManager:
    """Dependency: get the global SessionManager instance."""
    if _session_manager is None:
        raise RuntimeError("SessionManager not initialized. App not started?")
    return _session_manager


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _session_manager
    db_path = Path.home() / ".your_agent" / "sessions.db"
    _session_manager = SessionManager(str(db_path))
    # Build and mount the WebSocket router once SessionManager is ready
    ws_router = create_ws_router(_session_manager)
    # Mount each route from the router onto the app
    for route in ws_router.routes:
        app.router.routes.append(route)

    # Build and mount the REST router once SessionManager is ready
    rest_router = create_rest_router(_session_manager)
    # Mount each route from the router onto the app
    for route in rest_router.routes:
        app.router.routes.append(route)
    yield
    await _session_manager.close()


app = FastAPI(title="Your Agent Service", version="0.1.0", lifespan=lifespan)


@app.get("/health")
async def health():
    return {"status": "ok"}
