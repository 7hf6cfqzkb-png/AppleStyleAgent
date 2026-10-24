from __future__ import annotations

import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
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
    # Ensure the install dir has a .claude/skills/ dir so the SDK can find them
    (_project_root / ".claude" / "skills").mkdir(parents=True, exist_ok=True)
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
        # Canonical, symlink-resolved root. Every request below is compared
        # against this — resolving *both* sides keeps the prefix check correct
        # even if the frontend dir is reached through a symlink or junction.
        frontend_root = _frontend_dir.resolve()
        assets = frontend_root / "assets"
        if assets.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

        @app.get("/{full_path:path}")
        async def spa_fallback(full_path: str):
            # ── Path-traversal guard ───────────────────────────────────────
            # Normalise the requested path, then require the result to still
            # live inside the frontend root. A "does the string contain '..'"
            # blacklist would not be enough: the ASGI server percent-decodes
            # the URL before routing, so "/%2e%2e/%2e%2e/.env" and
            # "/..%2f..%2f.env" both arrive here as "../../.env". Resolving
            # first catches every encoding variant, plus symlink escapes and
            # absolute paths that would otherwise replace the base dir.
            try:
                candidate = (frontend_root / full_path).resolve()
                candidate.relative_to(frontend_root)
            except (ValueError, OSError):
                # Escaped the bundle (or is not a usable path at all) —
                # never read anything outside the frontend directory.
                raise HTTPException(status_code=404)

            # Serve real static files at the frontend root (grape.png,
            # company-logo-*.png, favicon.*, etc.).
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))

            # Only extensionless paths are SPA deep links. Anything that looks
            # like a file (has a suffix) but does not exist is a genuine 404
            # rather than a silent index.html — this keeps static assets and
            # client-side routes on separate paths and shrinks the surface the
            # fallback can answer.
            if Path(full_path).suffix:
                raise HTTPException(status_code=404)

            index = frontend_root / "index.html"
            if index.exists():
                return FileResponse(str(index))
            return {"status": "ok", "message": "Your Agent API"}

    yield
    await _session_manager.close()


app = FastAPI(title="Your Agent Service", version="0.1.0", lifespan=lifespan)

# Cross-origin allow-list for the local frontends only. The previous wildcard
# ("*") let *any* web page open in the same browser read this API — including
# the SPA fallback's file responses — cross-origin. Only the desktop shells are
# whitelisted now:
#   * localhost / 127.0.0.1 on any port — Vite dev server (1420) and any local
#     dev tool; the bundled SPA served by this app is same-origin anyway.
#   * Tauri v2 webview origins ("http(s)://tauri.localhost" on Windows/Linux,
#     "tauri://localhost" on macOS) — the packaged desktop app's fetch calls.
#   * VSCode webview origins — the extension embeds the SPA in an
#     "http://localhost:<port>" iframe (so those calls are same-origin); the
#     vscode-webview scheme is kept allowed for the webview's own bridge.
_LOCAL_ORIGIN_PATTERNS = (
    r"http://(?:localhost|127\.0\.0\.1)(?::\d+)?",
    r"https?://tauri\.localhost",
    r"tauri://localhost",
    r"vscode-webview://[0-9a-zA-Z\-]+",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:1420",
        "http://127.0.0.1:1420",
    ],
    allow_origin_regex="|".join(_LOCAL_ORIGIN_PATTERNS),
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=False,
)


@app.get("/health")
async def health():
    return {"status": "ok"}
