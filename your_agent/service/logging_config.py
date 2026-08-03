"""File logging configuration for the Your Agent backend.

Configures the root logger + uvicorn loggers to write to rotating files
under `<project_root>/logs/`, so a packaged exe (no console) still
produces diagnostic output. Two files:

- `agent.log`  — everything (INFO+), 10 MB × 5 backups
- `errors.log` — WARN+ only, 5 MB × 3 backups (the "just send me this" file)

stderr StreamHandler stays so dev mode still shows live output.
"""

from __future__ import annotations

import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

LOG_FORMAT = "%(asctime)s %(levelname)-5s %(name)s | %(message)s"
LOG_DATEFMT = "%H:%M:%S"


def configure_logging(project_root: Path) -> Path:
    """Attach file + stderr handlers to root and uvicorn loggers.

    Returns the logs directory path so the caller can store it for the
    `/diagnostics/logs-path` endpoint.
    """
    logs_dir = project_root / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)

    formatter = logging.Formatter(LOG_FORMAT, datefmt=LOG_DATEFMT)

    # stderr — keeps dev-mode live output; harmless no-op in frozen GUI mode.
    stderr_handler = logging.StreamHandler(sys.stderr)
    stderr_handler.setFormatter(formatter)

    # Main file — everything at INFO+.
    file_handler = RotatingFileHandler(
        logs_dir / "agent.log",
        maxBytes=10 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)

    # Errors file — WARN+ only, so the user can send just this one file.
    error_handler = RotatingFileHandler(
        logs_dir / "errors.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    error_handler.setLevel(logging.WARNING)
    error_handler.setFormatter(formatter)

    root = logging.getLogger()
    root.setLevel(logging.INFO)
    # Drop any prior handlers (e.g. a previous basicConfig) so we don't
    # double-write when configure_logging is called twice.
    for h in list(root.handlers):
        root.removeHandler(h)
    root.addHandler(stderr_handler)
    root.addHandler(file_handler)
    root.addHandler(error_handler)

    # uvicorn configures its own loggers (uvicorn, uvicorn.access) with
    # propagate=False, so they bypass the root handler. Attach our file
    # handlers to them explicitly so access logs reach the file too.
    for name in ("uvicorn", "uvicorn.access", "uvicorn.error"):
        uv_logger = logging.getLogger(name)
        uv_logger.setLevel(logging.INFO)
        # Avoid duplicating handlers if configure_logging runs twice.
        for h in list(uv_logger.handlers):
            uv_logger.removeHandler(h)
        uv_logger.addHandler(file_handler)
        uv_logger.addHandler(error_handler)
        uv_logger.propagate = False

    return logs_dir
