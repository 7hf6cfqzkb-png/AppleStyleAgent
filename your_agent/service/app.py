from __future__ import annotations

import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from your_agent.paths import ensure_persistent_state, get_project_root
from your_agent.core.win32_no_window import install as install_no_window
from your_agent.service.logging_config import configure_logging
from your_agent.service.models_router import create_rest_router
from your_agent.service.session_manager import SessionManager
from your_agent.service.stt import create_stt_router
from your_agent.service.license import create_license_router
from your_agent.service.ws import create_ws_router

# Configured inside lifespan once the project root is known (so the logs
# dir lands next to the .exe in frozen mode). Exposed to the REST router
# via create_rest_router(logs_dir=...).
_logs_dir: Path | None = None

logger = logging.getLogger(__name__)

_session_manager: SessionManager | None = None


def _find_frontend_dir() -> Path | None:
    """Locate the built React frontend directory.

    Checks (in order):
    1. PyInstaller _MEIPASS/frontend  (frozen build)
    2. <project>/desktop/dist         (dev build)
    """
    if getattr(sys, "frozen", False):
        bundled = Path(sys._MEIPASS) / "frontend"
        if (bundled / "index.html").exists():
            return bundled

    dev = get_project_root() / "desktop" / "dist"
    if (dev / "index.html").exists():
        return dev

    return None


def get_session_manager() -> SessionManager:
    """Dependency: get the global SessionManager instance."""
    if _session_manager is None:
        raise RuntimeError("SessionManager not initialized. App not started?")
    return _session_manager


_frontend_dir = _find_frontend_dir()


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _session_manager
    # First-run: copy bundled .claude/ and .memory/ to the persistent project
    # root so a fresh-computer install gets working defaults.
    ensure_persistent_state()

    # Persistent project root — next to the .exe when frozen, repo root in dev.
    _project_root = get_project_root()
    # Configure file logging before any Agent is constructed so its
    # startup messages hit the file. Lives at <project_root>/logs/.
    global _logs_dir
    _logs_dir = configure_logging(_project_root)
    logger.info("Backend started; logs_dir=%s", _logs_dir)
    # Ensure the install dir has a skills/ folder so the user can drop
    # their own skills in without touching .claude (which is managed by
    # the SDK). The registry scans both .claude/skills and skills/.
    (_project_root / "skills").mkdir(parents=True, exist_ok=True)
    # Prevent the bundled claude.exe (and any other console-mode child) from
    # popping up its own console window when the parent has none (windowed
    # PyInstaller build). Must run before any ClaudeSDKClient.connect().
    install_no_window()
    # Redirect all Claude state (settings, sessions, projects, history) into
    # the project's .claude/ dir before any Agent is constructed — the SDK reads
    # CLAUDE_CONFIG_DIR from os.environ for its own session management.
    os.environ.setdefault(
        "CLAUDE_CONFIG_DIR", str((_project_root / ".claude").resolve())
    )
    db_path = _project_root / ".your_agent" / "sessions.db"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    _session_manager = SessionManager(str(db_path))

    # Mount API routes first
    ws_router = create_ws_router(_session_manager)
    for route in ws_router.routes:
        app.router.routes.append(route)

    rest_router = create_rest_router(_session_manager, _logs_dir)
    for route in rest_router.routes:
        app.router.routes.append(route)

    # Speech-to-text endpoint — Vosk offline recognition over a binary
    # WS at /ws/stt. Model is lazy-loaded on first connection, so app
    # startup stays fast even with the 42 MB model bundled.
    stt_router = create_stt_router()
    for route in stt_router.routes:
        app.router.routes.append(route)
    logger.info("STT router mounted at /ws/stt")

    license_router = create_license_router()
    for route in license_router.routes:
        app.router.routes.append(route)

    # Warm the machine-code disk cache in the background so the frontend's
    # /license/status call (on the startup path) reads cache instead of
    # forking wmic synchronously. Non-blocking — daemon thread.
    import threading

    from your_agent.service.license import get_machine_code

    threading.Thread(target=get_machine_code, daemon=True).start()

    # SPA frontend: mount assets + fallback LAST so they don't eat API routes
    if _frontend_dir is not None:
        assets = _frontend_dir / "assets"
        if assets.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

        @app.get("/{full_path:path}")
        async def spa_fallback(full_path: str):
            # Serve real static files at the frontend root (grape.png,
            # company-logo-*.png, favicon.*, etc.) before falling back to index.html.
            candidate = _frontend_dir / full_path
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))
            index = _frontend_dir / "index.html"
            if index.exists():
                return FileResponse(str(index))
            return {"status": "ok", "message": "Your Agent API"}

    yield
    await _session_manager.close()


app = FastAPI(title="Your Agent Service", version="0.1.0", lifespan=lifespan)

# Allow the Tauri/Vite dev server (port 1420) and the bundled SPA (same origin)
# to call this API cross-origin during development.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=False,
)


@app.get("/health")
async def health():
    return {"status": "ok"}
