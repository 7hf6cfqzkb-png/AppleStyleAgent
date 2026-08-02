from __future__ import annotations

from fastapi import APIRouter, HTTPException

from your_agent.core.config import AgentConfig
from your_agent.service.schemas import (
    ConfigPatchRequest,
    ConfigResponse,
    ModelItem,
    ModelListResponse,
    SessionDetailResponse,
    SessionListResponse,
)
from your_agent.service.session_manager import SessionManager

# In-memory stop flags: session_id -> stop_requested
_stop_flags: dict[str, bool] = {}


def request_stop(session_id: str) -> None:
    _stop_flags[session_id] = True


def is_stop_requested(session_id: str) -> bool:
    if _stop_flags.pop("__all__", False):
        return True
    return _stop_flags.pop(session_id, False)


def create_rest_router(session_manager: SessionManager) -> APIRouter:
    router = APIRouter()

    @router.get("/sessions", response_model=SessionListResponse)
    async def list_sessions():
        sessions = await session_manager.list_sessions()
        return SessionListResponse(sessions=sessions)

    @router.get("/sessions/{session_id}", response_model=SessionDetailResponse)
    async def get_session(session_id: str):
        detail = await session_manager.get_session(session_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Session not found")
        return detail

    @router.post("/stop")
    async def stop_session_root(body: dict):
        """Stop the current streaming session. Called by the desktop UI."""
        session_id = body.get("session_id", "")
        if session_id:
            request_stop(session_id)
        else:
            # Broadcast stop to all sessions
            request_stop("__all__")
        return {"status": "stop_requested"}

    @router.get("/models", response_model=ModelListResponse)
    async def list_models():
        try:
            config = AgentConfig()
        except Exception:
            config = AgentConfig()
        model_id = config.anthropic_model or "claude-fable-5"
        models = [
            ModelItem(id="claude-fable-5", name="Claude Fable 5", available=True),
            ModelItem(id="claude-opus-5", name="Claude Opus 5", available=True),
            ModelItem(id="claude-sonnet-5", name="Claude Sonnet 5", available=True),
            ModelItem(id="claude-haiku-4.5", name="Claude Haiku 4.5", available=True),
        ]
        if model_id not in [m.id for m in models]:
            models.append(ModelItem(id=model_id, name=model_id, available=True))
        return ModelListResponse(models=models, current=model_id)

    @router.get("/config", response_model=ConfigResponse)
    async def get_config():
        try:
            cfg = AgentConfig()
        except Exception:
            cfg = AgentConfig()
        return ConfigResponse(
            anthropic_api_key=(
                cfg.anthropic_api_key.get_secret_value()[-4:]
                if cfg.anthropic_api_key
                else None
            ),
            anthropic_base_url=cfg.anthropic_base_url,
            anthropic_model=cfg.anthropic_model,
            max_budget_usd=cfg.max_budget_usd,
            max_turns=cfg.max_turns,
            gitlab_enabled=cfg.gitlab_enabled,
            browser_enabled=cfg.browser_enabled,
        )

    @router.patch("/config", response_model=ConfigResponse)
    async def patch_config(patch: ConfigPatchRequest):
        # Config is managed via env vars / .env file by Rust layer.
        # This endpoint is a pass-through for the frontend; actual
        # config writing is done via Tauri commands → Rust → filesystem.
        # For standalone dev (no Tauri), we return the patched values,
        # filling in current values for fields not present in the patch.
        return ConfigResponse(
            anthropic_model=patch.anthropic_model,
            max_budget_usd=patch.max_budget_usd,
            max_turns=patch.max_turns,
            gitlab_enabled=bool(patch.gitlab_enabled),
            browser_enabled=bool(patch.browser_enabled),
        )

    return router
