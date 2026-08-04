"""Prevent child console windows from popping up on Windows.

When the parent (your-agent.exe, built with console=False) has no console,
spawning a console-mode child like the bundled claude.exe causes Windows to
allocate a NEW console window for the child. The user sees a black terminal
pop up on every message. Worse: closing that window kills the claude.exe
process, so the next message fails with
``Cannot write to terminated process (exit code: 129)``.

Fix: inject ``CREATE_NO_WINDOW`` into ``creationflags`` on every
``loop.subprocess_exec`` call (the path anyio.open_process → SDK takes) on
Windows, unless the caller already set it. The child runs with piped stdio
and no visible console.

Installed once from ``your_agent.service.app`` lifespan, before any
``ClaudeSDKClient.connect()`` can fire.
"""

from __future__ import annotations

import asyncio
import logging
import sys

log = logging.getLogger(__name__)

_CREATE_NO_WINDOW = 0x08000000
_installed = False


def install() -> None:
    global _installed
    if _installed or sys.platform != "win32":
        return
    _installed = True

    orig = asyncio.base_events.BaseEventLoop.subprocess_exec

    async def _no_window_subprocess_exec(self, *args, **kwargs):
        cf = kwargs.get("creationflags") or 0
        if not (cf & _CREATE_NO_WINDOW):
            kwargs["creationflags"] = cf | _CREATE_NO_WINDOW
        return await orig(self, *args, **kwargs)

    asyncio.base_events.BaseEventLoop.subprocess_exec = _no_window_subprocess_exec  # type: ignore[assignment]
    log.info("Installed CREATE_NO_WINDOW patch on loop.subprocess_exec")
