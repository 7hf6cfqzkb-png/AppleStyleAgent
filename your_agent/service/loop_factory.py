"""Custom loop factory for uvicorn that always uses ProactorEventLoop on Windows.

uvicorn's default asyncio_loop_factory returns SelectorEventLoop on Windows when
use_subprocess=True (triggered by --reload). SelectorEventLoop doesn't support
subprocess spawning on Windows, which breaks claude-agent-sdk's CLI transport.

This module returns ProactorEventLoop unconditionally on Windows, fixing the
NotImplementedError from asyncio.base_events._make_subprocess_transport.
"""
from __future__ import annotations

import asyncio
import sys
from collections.abc import Callable


def custom_loop_factory(use_subprocess: bool = False) -> Callable[[], asyncio.AbstractEventLoop]:
    """Return ProactorEventLoop on Windows, SelectorEventLoop elsewhere."""
    if sys.platform == "win32":
        return asyncio.ProactorEventLoop
    return asyncio.SelectorEventLoop
