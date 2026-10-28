# -*- coding: utf-8 -*-
"""Turn contract: session-level busy guard + turn_id read-back ordering.

These tests exercise the *product* WebSocket router against a temporary
database, stubbing only the SDK boundary (the ``Agent`` class).  They cover
the two Phase-2 acceptance criteria that unit tests of the pieces cannot:

1. Busy is a **session** property, not a connection property.  A second
   WebSocket connection (reconnect, second window) asking the same session is
   refused with ``prompt_rejected`` — and the refused prompt is not persisted.
2. History read-back orders legacy rows (no ``turn_id``) ahead of turns and
   groups each turn's rows together.
"""

from __future__ import annotations

import asyncio
import uuid

import pytest
from claude_agent_sdk.types import AssistantMessage, ResultMessage, TextBlock
from fastapi import FastAPI
from fastapi.testclient import TestClient

import your_agent.service.ws as wsmod
from your_agent.service.session_manager import SessionManager


class _FakeProcess:
    returncode = None  # only consulted by ws._is_agent_alive


class _FakeTransport:
    _process = _FakeProcess()


class _FakeClient:
    _transport = _FakeTransport()


class _SlowFakeAgent:
    """Yields one frame, then stays "working" long enough to be judged busy."""

    def __init__(self, config):
        self.config = config
        self._client = _FakeClient()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def stream(self, prompt_text, state=None):
        if state is not None:
            state.begin_segment()
        yield AssistantMessage(
            content=[TextBlock(text="working")], model="test-model"
        )
        await asyncio.sleep(1.0)
        yield ResultMessage(
            subtype="success",
            duration_ms=1000,
            duration_api_ms=1000,
            is_error=False,
            num_turns=1,
            session_id=None,
        )


async def _no_title(*args, **kwargs):
    return None


def _make_app(monkeypatch, db_path):
    monkeypatch.setattr(wsmod, "Agent", _SlowFakeAgent)
    monkeypatch.setattr(wsmod, "_auto_title", _no_title)
    app = FastAPI()
    app.include_router(wsmod.create_ws_router(SessionManager(str(db_path))))
    return app


def _next(ws, skip=("status", "prompt_accepted"), limit=20):
    """Receive until a frame outside ``skip``; fail after ``limit`` frames."""
    for _ in range(limit):
        frame = ws.receive_json()
        if frame.get("type") not in skip:
            return frame
    raise AssertionError(f"no relevant frame within {limit} frames")


def test_second_connection_is_rejected_while_session_busy(monkeypatch, tmp_path):
    db_path = tmp_path / "sessions.db"
    app = _make_app(monkeypatch, db_path)
    sid = "sess_busy_" + uuid.uuid4().hex[:8]
    q1 = "Q1 first"
    q2 = "Q2 while busy"

    with TestClient(app) as client:
        with client.websocket_connect("/ws/chat") as ws1:
            ws1.send_json({
                "type": "prompt", "text": q1, "session_id": sid,
                "client_msg_id": "c-1",
            })
            ack = _next(ws1, skip=("status",))
            assert ack["type"] == "prompt_accepted"
            assert isinstance(ack["turn_id"], int)

            with client.websocket_connect("/ws/chat") as ws2:
                ws2.send_json({
                    "type": "prompt", "text": q2, "session_id": sid,
                    "client_msg_id": "c-2",
                })
                rejected = _next(ws2)
                assert rejected["type"] == "prompt_rejected"
                assert rejected["reason"] == "busy"
                assert rejected["prompt_text"] == q2
                assert rejected["client_msg_id"] == "c-2"
                assert "turn_id" not in rejected

            # Let the first turn finish so the stream task releases its claim.
            while True:
                frame = ws1.receive_json()
                if frame.get("type") in ("done", "error"):
                    break

    async def _read_user_rows():
        manager = SessionManager(str(db_path))
        detail = await manager.get_session(sid)
        await manager.close()
        return [m for m in (detail.messages if detail else []) if m.role == "user"]

    rows = asyncio.run(_read_user_rows())
    # The refused prompt is neither in history nor in the model's input.
    assert [r.content for r in rows] == [q1]
    assert rows[0].turn_id == ack["turn_id"]


@pytest.mark.asyncio
async def test_history_orders_legacy_rows_before_turns(tmp_path):
    manager = SessionManager(str(tmp_path / "order.db"))
    sid = "sess_order"
    await manager.ensure_session(sid, "Order", "test-model")
    await manager.save_message(sid, "user", "text", "legacy-q", commit=True)
    await manager.save_message(sid, "assistant", "text", "legacy-a", commit=True)
    turn_id = await manager.save_user_message(sid, "q2")
    await manager.save_message(sid, "assistant", "text", "a2", turn_id=turn_id)

    detail = await manager.get_session(sid)
    await manager.close()

    contents = [
        (m.role, m.content, m.turn_id) for m in (detail.messages if detail else [])
    ]
    assert contents == [
        ("user", "legacy-q", None),
        ("assistant", "legacy-a", None),
        ("user", "q2", turn_id),
        ("assistant", "a2", turn_id),
    ]