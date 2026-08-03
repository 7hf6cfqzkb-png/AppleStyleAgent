"""Resolve the persistent project root for both dev and frozen (PyInstaller) modes.

In dev mode: project root is the repo root (parent of `your_agent/`).
In frozen mode: project root is the directory containing the .exe, so state
(sessions.db, .claude/, .memory/) persists across runs instead of being
written to PyInstaller's temporary _MEIPASS directory.
"""

from __future__ import annotations

import logging
import shutil
import sys
from pathlib import Path

log = logging.getLogger(__name__)


def get_project_root() -> Path:
    """Return the persistent project root directory.

    - Frozen (PyInstaller): directory containing the .exe (e.g. dist/your-agent/)
    - Dev: repo root (parent of the your_agent/ package)
    """
    if getattr(sys, "frozen", False):
        # PyInstaller: sys.executable is the .exe path. State persists next to it.
        return Path(sys.executable).resolve().parent
    # Dev: this file is your_agent/paths.py → repo root is parent.
    return Path(__file__).resolve().parent.parent


def get_meipass() -> Path | None:
    """Return PyInstaller's _MEIPASS if frozen, else None."""
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS).resolve()
    return None


def ensure_persistent_state() -> None:
    """Copy bundled .claude/ and .memory/ from _MEIPASS to the project root
    on first run, so the user gets a working default state on a fresh computer.

    Only copies items that don't already exist at the destination — existing
    user state is never overwritten.
    """
    meipass = get_meipass()
    if meipass is None:
        return  # dev mode, nothing to copy

    root = get_project_root()

    for name in (".claude", ".memory"):
        src = meipass / name
        dst = root / name
        if not src.exists():
            continue
        if dst.exists():
            log.debug("State dir %s already exists at %s, skipping", name, dst)
            continue
        log.info("First-run setup: copying %s → %s", src, dst)
        try:
            # copytree with dirs_exist_ok=False would fail if dst exists, but
            # we've already checked. Use it for safety.
            shutil.copytree(src, dst, symlinks=False, dirs_exist_ok=False)
        except Exception as e:
            log.warning("Failed to copy %s: %s", name, e)
