"""Standalone entry point for Your Agent desktop app.

Starts the FastAPI backend, then launches the Tauri native desktop window.
Packaged by PyInstaller — no Python install needed.

Usage:
    python standalone_app.py          # dev mode
    your-agent.exe → AgentGrap.exe     # after PyInstaller build, double-click
"""

from __future__ import annotations

import multiprocessing
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import uvicorn


def _find_tauri_exe() -> Path | None:
    """Locate the Tauri desktop executable."""
    # PyInstaller bundled
    if getattr(sys, "frozen", False):
        bundled = Path(sys._MEIPASS) / "tauri" / "agent-grap.exe"
        if bundled.exists():
            return bundled

    # Dev: relative to this file (project root)
    dev = (
        Path(__file__).resolve().parent
        / "desktop"
        / "src-tauri"
        / "target"
        / "release"
        / "agent-grap.exe"
    )
    if dev.exists():
        return dev

    return None


def _wait_for_health(host: str, port: int, timeout: float = 30.0) -> bool:
    """Poll /health until the server responds or timeout."""
    import urllib.request

    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            resp = urllib.request.urlopen(f"http://{host}:{port}/health", timeout=2)
            if resp.status == 200:
                return True
        except Exception:
            pass
        time.sleep(0.3)
    return False


def _redirect_stdio_when_frozen() -> None:
    """In a windowed (console=False) PyInstaller build, sys.stdout/stderr are
    None — print() would crash and uncaught tracebacks would vanish. Redirect
    them to <exe_dir>/logs/console.log so output is still captured alongside
    the structured agent.log. Dev mode (has a console) is left alone.
    """
    if not getattr(sys, "frozen", False):
        return
    log_dir = Path(sys.executable).resolve().parent / "logs"
    try:
        log_dir.mkdir(parents=True, exist_ok=True)
        f = open(log_dir / "console.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = f
        sys.stderr = f
    except Exception:
        import os
        n = open(os.devnull, "w", encoding="utf-8")
        sys.stdout = n
        sys.stderr = n


def main() -> int:
    multiprocessing.freeze_support()
    _redirect_stdio_when_frozen()

    if sys.platform == "win32":
        import asyncio

        asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

    from your_agent.service.app import app

    host = os.environ.get("YOUR_AGENT_HOST", "127.0.0.1")
    port = int(os.environ.get("YOUR_AGENT_PORT", "8000"))

    tauri_exe = _find_tauri_exe()

    # If port is already occupied by another AgentGrap instance, reuse it:
    # just launch the Tauri window (if available) and exit — no second backend.
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    port_in_use = s.connect_ex((host, port)) == 0
    s.close()
    if port_in_use:
        print(f"Port {port} already in use — reusing existing backend.")
        if tauri_exe and tauri_exe.exists():
            print(f"Launching Tauri window: {tauri_exe}")
            subprocess.Popen([str(tauri_exe)], cwd=str(tauri_exe.parent))
        else:
            import webbrowser
            webbrowser.open(f"http://{host}:{port}")
        return 0

    # Start FastAPI in a background thread
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host=host,
            port=port,
            log_level="warning",
            reload=False,
        )
    )

    import threading

    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    # Wait for backend to be ready
    print(f"Starting Your Agent backend...")
    if not _wait_for_health(host, port):
        print("ERROR: Backend failed to start", file=sys.stderr)
        server.should_exit = True
        return 1

    print(f"Backend ready at http://{host}:{port}")

    # Headless mode: run the backend only, don't launch the Tauri window.
    # Used by the VS Code extension, which provides its own webview UI and
    # only needs the FastAPI server. Set YOUR_AGENT_NO_WINDOW=1 to enable.
    no_window = os.environ.get("YOUR_AGENT_NO_WINDOW", "").lower() in ("1", "true", "yes")

    if no_window:
        print(f"YOUR_AGENT_NO_WINDOW=1 — running headless (no Tauri window).")
        print("Press Ctrl+C to quit")
        try:
            while server_thread.is_alive():
                server_thread.join(1)
        except KeyboardInterrupt:
            pass
        return 0

    if tauri_exe is None:
        # Fallback: open browser
        import webbrowser

        print("Tauri app not found, opening browser...")
        webbrowser.open(f"http://{host}:{port}")
        print("Press Ctrl+C to quit")
        # Keep running until interrupted
        try:
            while server_thread.is_alive():
                server_thread.join(1)
        except KeyboardInterrupt:
            pass
    else:
        # Launch Tauri native window
        print(f"Launching native window: {tauri_exe}")
        tauri = subprocess.Popen(
            [str(tauri_exe)],
            cwd=str(tauri_exe.parent),
        )
        print("Tauri app running. Close the window to exit.")

        # Wait for Tauri to close
        tauri.wait()

    # Shut down
    print("Shutting down...")
    server.should_exit = True
    server_thread.join(timeout=5)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
