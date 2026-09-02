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


def _show_fatal_error(title: str, msg: str) -> None:
    """Show a Windows MessageBox with the error, even in console=False mode.

    Uses ctypes directly -- no dependency on tkinter or any GUI library that
    might not be bundled. This is the LAST line of defence: if the app
    crashes before any window appears, the user at least sees WHY.
    """
    if sys.platform == "win32":
        try:
            import ctypes
            # MB_ICONERROR (0x10) | MB_OK (0x0)
            ctypes.windll.user32.MessageBoxW(0, msg, title, 0x10)
        except Exception:
            pass  # Nothing more we can do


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
    None -- print() would crash and uncaught tracebacks would vanish. Redirect
    them to a log file so output is still captured.

    Tries <exe_dir>/logs first, then %APPDATA%/AgentGrap/logs (for when the
    exe lives in a read-only directory like Program Files). Only falls back
    to devnull if BOTH fail.
    """
    if not getattr(sys, "frozen", False):
        return
    candidates = [
        Path(sys.executable).resolve().parent / "logs",
        Path(os.environ.get("APPDATA", "")) / "AgentGrap" / "logs",
    ]
    for log_dir in candidates:
        try:
            log_dir.mkdir(parents=True, exist_ok=True)
            f = open(log_dir / "console.log", "a", encoding="utf-8", buffering=1)
            sys.stdout = f
            sys.stderr = f
            return
        except Exception:
            continue
    # Last resort: devnull (better than crashing on print)
    n = open(os.devnull, "w", encoding="utf-8")
    sys.stdout = n
    sys.stderr = n


def _main_impl() -> int:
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


def main() -> int:
    """Entry point -- wraps _main_impl with top-level error handling.

    Any uncaught exception (import failure, DB error, port conflict, etc.)
    is caught here and shown to the user via a Windows MessageBox, so the
    app never silently disappears.
    """
    multiprocessing.freeze_support()
    _redirect_stdio_when_frozen()
    try:
        return _main_impl()
    except SystemExit:
        raise
    except KeyboardInterrupt:
        return 130
    except Exception as e:
        import traceback
        tb = traceback.format_exc()
        # Try to log to the redirected stdout/stderr (file or devnull)
        try:
            print(f"FATAL ERROR:\n{tb}", file=sys.stderr)
        except Exception:
            pass
        _show_fatal_error(
            "AgentGrap \u542f\u52a8\u5931\u8d25",
            f"\u542f\u52a8\u65f6\u53d1\u751f\u81f4\u547d\u9519\u8bef\uff1a\n\n"
            f"{type(e).__name__}: {e}\n\n"
            f"\u8be6\u7ec6 traceback:\n{tb[:2000]}",
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
