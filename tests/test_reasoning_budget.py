# -*- coding: utf-8 -*-
"""Reasoning delivery budget (Phase 3 / P2).

Before this change every ``ThinkingBlock`` was its own WebSocket frame AND
its own ``messages`` row (INSERT + UPDATE sessions + COMMIT).  Production
data: 723 rows / 1.26 M chars / 1,446 transactions for reasoning alone.

The contract now is:

* reasoning is coalesced on the wire (``reasoning_delta``, throttled);
* the full text is only sent when the client opted into ``include_reasoning``;
* the turn persists exactly ONE reasoning row, capped in size, carrying the
  true character count;
* no ``thinking`` row is written per block.

These tests drive the real WebSocket router against a temporary database;
only the SDK boundary is stubbed.
"""

from __future__ import annotations

import asyncio
import json
import uuid

from claude_agent_sdk.types import (
    AssistantMessage,
    ResultMessage,
    TextBlock,
    ThinkingBlock,
)
from fastapi import FastAPI
from fastapi.testclient import TestClient

import your_agent.service.ws as wsmod
from your_agent.service.session_manager import SessionManager


class _FakeProcess:
    returncode = None


class _FakeTransport:
    _process = _FakeProcess()


class _FakeClient:
    _transport = _FakeTransport()


class _ThinkingAgent:
    """Emits ``BLOCKS`` reasoning blocks, then one answer."""

    BLOCKS = 300
    CHUNK = "t{:03d}|"  # 5 chars, so 300 blocks = 1,500 chars

    def __init__(self, config):
        self.config = config
        self._client = _FakeClient()

    @classmethod
    def expected_text(cls) -> str:
        return "".join(cls.CHUNK.format(i) for i in range(cls.BLOCKS))

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def stream(self, prompt_text, state=None):
        if state is not None:
            state.begin_segment()
        for i in range(self.BLOCKS):
            yield AssistantMessage(
                content=[ThinkingBlock(thinking=self.CHUNK.format(i), signature="s")],
                model="test-model",
            )
        yield AssistantMessage(content=[TextBlock(text="answer")], model="test-model")
        yield ResultMessage(
            subtype="success",
            duration_ms=1,
            duration_api_ms=1,
            is_error=False,
            num_turns=1,
            session_id=None,
        )


async def _no_title(*args, **kwargs):
    return None


def _make_app(monkeypatch, db_path):
    monkeypatch.setattr(wsmod, "Agent", _ThinkingAgent)
    monkeypatch.setattr(wsmod, "_auto_title", _no_title)
    app = FastAPI()
    app.include_router(wsmod.create_ws_router(SessionManager(str(db_path))))
    return app


def _collect(ws, limit: int = 5000) -> list[dict]:
    frames = []
    for _ in range(limit):
        frame = ws.receive_json()
        frames.append(frame)
        if frame.get("type") in ("done", "error"):
            return frames
    raise AssertionError(f"no terminal frame within {limit} frames")


def _read_rows(db_path, sid):
    async def _run():
        manager = SessionManager(str(db_path))
        detail = await manager.get_session(sid)
        await manager.close()
        return list(detail.messages) if detail else []

    return asyncio.run(_run())


def _run_turn(monkeypatch, tmp_path, include_reasoning: bool):
    db_path = tmp_path / "sessions.db"
    app = _make_app(monkeypatch, db_path)
    sid = "sess_reason_" + uuid.uuid4().hex[:8]
    with TestClient(app) as client:
        with client.websocket_connect("/ws/chat") as ws:
            ws.send_json({
                "type": "prompt",
                "text": "think a lot",
                "session_id": sid,
                "client_msg_id": "c-reason",
                "include_reasoning": include_reasoning,
            })
            frames = _collect(ws)
    return sid, db_path, frames


def test_reasoning_is_coalesced_and_written_once(monkeypatch, tmp_path):
    sid, db_path, frames = _run_turn(monkeypatch, tmp_path, include_reasoning=False)
    expected = _ThinkingAgent.expected_text()

    ack = next(f for f in frames if f["type"] == "prompt_accepted")
    assert isinstance(ack["turn_id"], int)
    assert frames[-1]["type"] == "done"

    # Per-block thinking frames are gone; deltas are throttled far below the
    # number of blocks (here: the loop never yields long enough to cross the
    # 100 ms window, so this is one opening frame + one forced final flush).
    deltas = [f for f in frames if f["type"] == "reasoning_delta"]
    assert not any(f["type"] == "thinking" for f in frames)
    assert 0 < len(deltas) <= 3, f"expected coalesced deltas, got {len(deltas)}"
    # Full reasoning is opt-in: without it the frame is length + preview only.
    assert all("text" not in f for f in deltas)
    assert all(f["preview"] for f in deltas)
    assert all(f["turn_id"] == ack["turn_id"] for f in deltas)
    assert deltas[-1]["chars"] == len(expected)

    rows = _read_rows(db_path, sid)
    thinking_rows = [r for r in rows if r.type == "thinking"]
    # ONE row per turn — not one per block.
    assert len(thinking_rows) == 1
    assert thinking_rows[0].turn_id == ack["turn_id"]
    stored = json.loads(thinking_rows[0].content)
    assert stored["chars"] == len(expected)
    assert stored["text"] == expected
    # The answer itself is unaffected.
    assert [r.type for r in rows].count("text") >= 1


def test_include_reasoning_streams_full_text(monkeypatch, tmp_path):
    _, _, frames = _run_turn(monkeypatch, tmp_path, include_reasoning=True)
    expected = _ThinkingAgent.expected_text()
    deltas = [f for f in frames if f["type"] == "reasoning_delta"]
    assert deltas
    assert all("text" in f for f in deltas)
    assert "".join(f["text"] for f in deltas) == expected


def test_thinking_row_is_capped_but_reports_true_size():
    chunks = ["x" * 50_000, "y" * 50_000]
    content = wsmod._thinking_row_content(chunks)
    stored = json.loads(content)
    assert stored["chars"] == 100_000
    assert len(stored["text"]) <= wsmod.THINKING_ROW_LIMIT + 100
    assert stored["text"].startswith("x")
    assert stored["text"].endswith("y")
    assert "chars elided" in stored["text"]