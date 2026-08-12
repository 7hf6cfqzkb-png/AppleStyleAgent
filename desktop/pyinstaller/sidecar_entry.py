"""Entry point for the frozen sidecar executable.

This file is the entry point for PyInstaller bundling.
It starts the FastAPI server programmatically using uvicorn.
"""
from __future__ import annotations

import multiprocessing
import os
import sys


def main() -> int:
    """Start the Your Agent service.

    When frozen by PyInstaller, Python and all dependencies are embedded
    in the executable. No external Python installation is needed.
    """
    # Required for PyInstaller + multiprocessing support
    multiprocessing.freeze_support()

    # On Windows, force ProactorEventLoop for subprocess support
    if sys.platform == "win32":
        import asyncio

        asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

    import uvicorn

    from your_agent.service.app import app

    host = os.environ.get("YOUR_AGENT_HOST", "127.0.0.1")
    port = int(os.environ.get("YOUR_AGENT_PORT", "8000"))

    uvicorn.run(
        app,
        host=host,
        port=port,
        log_level="warning",
        # Disable reload in frozen builds
        reload=False,
        # Single worker for desktop sidecar
        workers=1,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
