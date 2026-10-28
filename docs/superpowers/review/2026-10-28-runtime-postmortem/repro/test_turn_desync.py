# -*- coding: utf-8 -*-
"""问题三回归验证：长任务期间追问 → 拒绝可见 + 回合归属。

整改前的缺陷（由本脚本的上一版 4/4 判据证实）：追问 Q2 在流式期间被拒绝，
但 Q2 **先落库后拒绝**，前端乐观回显也不回滚；因此数据库里有 Q2、模型从未收到、
界面显示为已发送，且没有任何回合归属，刷新后错位依旧。

本脚本用**产品真实代码**（your_agent.service.ws.create_ws_router + 真实
SessionManager + 真实 _stream_and_forward/_drain_stream）起一个 WS 端点，
只在 SDK 边界（Agent 类）打桩，模拟一个"很慢的子智能体"回合：

  回合 1（Q1）：thinking 块 → 睡 1.2 秒（模拟子智能体耗时）→ 正文 → ResultMessage
  回合 2（Q2）：流式期间发出，应被拒绝
  回合 3（Q3）：Q1 的 done 之后发出，应被接受并带自己的 turn_id

判据（全部来自代码事实，不依赖主观判断）
  R1. Q2 收到 `prompt_rejected`，reason=busy，且原样带回 prompt_text
      （前端据此把文本恢复到输入框）
  R2. Q2 **没有**写进 messages 表：user 行只有 Q1、Q3 两条
  R3. 桩 Agent 收到的 prompt 列表里没有 Q2
  R4. Q1 的每个 assistant 帧都带同一个非空 turn_id，且等于 Q1 用户行的 id
  R5. Q3 的 prompt_accepted 带一个新的 turn_id（不等于 Q1 的），
      且 Q3 的回答帧挂在该 turn_id 下
  R6. 回读顺序按 (turn_id, seq) 分组：Q1 → A1 → Q3 → A3

运行
----
    .venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/test_turn_desync.py

不联网、不写 .your_agent/、不碰任何真实会话；数据库落在系统临时目录，退出即删。
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import sys
import tempfile
import time
import uuid

# Windows 控制台默认 GBK，中文输出会变乱码，影响复核者判读
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

from fastapi import FastAPI
from fastapi.testclient import TestClient

from claude_agent_sdk.types import (
    AssistantMessage,
    ResultMessage,
    TextBlock,
    ThinkingBlock,
)

import your_agent.service.ws as wsmod
from your_agent.service.session_manager import SessionManager

# ---------------------------------------------------------------- 桩：SDK 边界
RECEIVED_PROMPTS: list[str] = []


class _FakeProcess:
    returncode = None  # _is_agent_alive 只看这个


class _FakeTransport:
    _process = _FakeProcess()


class _FakeClient:
    _transport = _FakeTransport()


def _result() -> ResultMessage:
    return ResultMessage(
        subtype="success",
        duration_ms=1200,
        duration_api_ms=1200,
        is_error=False,
        num_turns=1,
        session_id=None,
        usage=None,
    )


class SlowFakeAgent:
    """第 1 个 prompt 慢（模拟子智能体），之后立即返回。"""

    def __init__(self, config):
        self.config = config
        self._client = _FakeClient()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def stream(self, prompt, state=None):
        RECEIVED_PROMPTS.append(prompt)
        turn = len(RECEIVED_PROMPTS)
        if turn == 1:
            yield AssistantMessage(
                content=[ThinkingBlock(thinking="T1 正在等待子智能体……", signature="sig")],
                model="fake-model",
            )
            await asyncio.sleep(1.2)  # ← 子智能体的长耗时
            yield AssistantMessage(
                content=[TextBlock(text="[A1] 子智能体完成后的自动汇报")],
                model="fake-model",
            )
            yield _result()
        else:
            yield AssistantMessage(
                content=[TextBlock(text=f"[A{turn}] 对第 {turn} 问的回答")],
                model="fake-model",
            )
            yield _result()


async def _no_title(*args, **kwargs):
    return None


def main() -> int:
    tmpdir = tempfile.mkdtemp(prefix="ag_desync_")
    db_path = os.path.join(tmpdir, "sessions.db")
    wsmod.Agent = SlowFakeAgent          # 只在 SDK 边界替换
    wsmod._auto_title = _no_title        # 不触发联网标题生成

    app = FastAPI()
    app.include_router(wsmod.create_ws_router(SessionManager(db_path)))

    session_id = "sess_desync_" + uuid.uuid4().hex[:8]
    q1 = "Q1：启动一个很长的子智能体任务"
    q2 = "Q2：子智能体跑完了吗？进度如何？"
    q3 = "Q3：那继续下一步"

    frames: list[tuple[float, dict]] = []
    t0 = time.perf_counter()

    def read_until_done(ws) -> None:
        while True:
            f = ws.receive_json()
            frames.append((time.perf_counter() - t0, f))
            if f.get("type") == "done":
                return

    with TestClient(app) as client:
        with client.websocket_connect("/ws/chat") as ws:
            ws.send_json({
                "type": "prompt", "session_id": session_id,
                "text": q1, "client_msg_id": "c-1",
            })
            # 等到第一个 thinking 帧 = 回合 1 已经开始流式输出
            while True:
                f = ws.receive_json()
                frames.append((time.perf_counter() - t0, f))
                if f.get("type") in ("reasoning_delta", "thinking"):
                    break
            # 用户在"感觉子智能体该跑完了"的时刻追问
            t_q2 = time.perf_counter() - t0
            ws.send_json({
                "type": "prompt", "session_id": session_id,
                "text": q2, "client_msg_id": "c-2",
            })
            read_until_done(ws)
            t_q1_done = time.perf_counter() - t0

            # 回合 1 结束后再提问：应被接受，并拿到自己的 turn_id
            t_q3 = time.perf_counter() - t0
            ws.send_json({
                "type": "prompt", "session_id": session_id,
                "text": q3, "client_msg_id": "c-3",
            })
            read_until_done(ws)

    print("=" * 78)
    print("出站帧时间线（t = 相对 Q1 发出的秒数）")
    print("=" * 78)
    for t, f in frames:
        typ = f.get("type")
        tid = f.get("turn_id")
        if typ in ("thinking", "assistant"):
            body = (f.get("text") or "").replace("\n", " ")
            body = body if len(body) <= 40 else body[:40] + "…"
            print(f"  t={t:6.3f}s  {typ:<12} turn={str(tid):<5} {body}")
        elif typ == "status":
            print(f"  t={t:6.3f}s  {'status':<12} turn={str(tid):<5} running={f.get('running')}")
        else:
            print(
                f"  t={t:6.3f}s  {typ:<12} turn={str(tid):<5} "
                f"{json.dumps(f, ensure_ascii=False)[:96]}"
            )
    print(f"\n  ★ Q2 发出于 t={t_q2:.3f}s · Q1 done @ t={t_q1_done:.3f}s · Q3 发出于 t={t_q3:.3f}s")

    rejected = [(t, f) for t, f in frames if f.get("type") == "prompt_rejected"]
    accepted = [(t, f) for t, f in frames if f.get("type") == "prompt_accepted"]
    accepted_q1 = next((f for _, f in accepted if f.get("client_msg_id") == "c-1"), None)
    accepted_q3 = next((f for _, f in accepted if f.get("client_msg_id") == "c-3"), None)

    # ------------------------------------------------------------ 回读数据库
    async def read_db():
        mgr = SessionManager(db_path)
        detail = await mgr.get_session(session_id)
        await mgr.close()
        return detail.messages if detail else []

    rows = asyncio.run(read_db())

    print("\n" + "=" * 78)
    print("数据库回读（真实 get_session 的排序：turn_id, seq）")
    print("=" * 78)
    for r in rows:
        c = r.content
        if r.type in ("text", "thinking"):
            try:
                c = json.loads(c).get("text", c)
            except Exception:
                pass
        c = str(c).replace("\n", " ")
        c = c if len(c) <= 46 else c[:46] + "…"
        print(
            f"  seq={r.seq:<3} turn={str(r.turn_id):<5} "
            f"{r.role:<9} {r.type:<9} {c}"
        )

    user_rows = [r for r in rows if r.role == "user"]
    q1_tid = accepted_q1.get("turn_id") if accepted_q1 else None
    q3_tid = accepted_q3.get("turn_id") if accepted_q3 else None

    r1 = bool(rejected) and (
        rejected[0][1].get("reason") == "busy"
        and rejected[0][1].get("prompt_text") == q2
        and rejected[0][1].get("client_msg_id") == "c-2"
    )
    r2 = [r.content for r in user_rows] == [q1, q3]
    r3 = q2 not in RECEIVED_PROMPTS and q3 in RECEIVED_PROMPTS

    turn1_frames = [
        f for t, f in frames
        if t_q2 <= t <= t_q1_done
        and f.get("type") in ("reasoning_delta", "thinking", "assistant", "tool_call", "tool_result")
    ]
    r4 = (
        q1_tid is not None
        and q1_tid == (row_tid := next(
            (r.turn_id for r in user_rows if r.content == q1), None
        ))
        and bool(turn1_frames)
        and all(f.get("turn_id") == q1_tid for f in turn1_frames)
    )

    turn3_frames = [
        f for t, f in frames
        if t >= t_q3 and f.get("type") in ("assistant", "reasoning_delta", "thinking")
    ]
    r5 = (
        q1_tid is not None and q3_tid is not None and q3_tid != q1_tid
        and bool(turn3_frames)
        and all(f.get("turn_id") == q3_tid for f in turn3_frames)
    )

    row_turns = [r.turn_id for r in rows]
    r6 = (
        q1_tid in row_turns and q3_tid in row_turns
        and max(i for i, v in enumerate(row_turns) if v == q1_tid)
        < min(i for i, v in enumerate(row_turns) if v == q3_tid)
        and [r.role for r in rows if r.role == "user"] == ["user", "user"]
    )

    print("\n" + "=" * 78)
    print("判据")
    print("=" * 78)
    print(f"  R1 Q2 收到 prompt_rejected    : {'PASS' if r1 else 'FAIL'}"
          + (f"  (reason={rejected[0][1].get('reason')}, 原文本已带回)" if rejected else ""))
    print(f"  R2 Q2 未写库                  : {'PASS' if r2 else 'FAIL'}  (user 行={len(user_rows)} 条)")
    print(f"  R3 模型从未收到 Q2            : {'PASS' if r3 else 'FAIL'}  (Agent 实收 prompt={len(RECEIVED_PROMPTS)} 条)")
    print(f"  R4 Q1 全部帧挂在 turn_id={q1_tid} : {'PASS' if r4 else 'FAIL'}")
    print(f"  R5 Q3 获得新 turn_id={q3_tid}     : {'PASS' if r5 else 'FAIL'}")
    print(f"  R6 回读按 turn 分组           : {'PASS' if r6 else 'FAIL'}")

    ok = all([r1, r2, r3, r4, r5, r6])
    print("\n  结论：" + ("六条判据全部成立 —— 拒绝可见、无幻影消息、回合归属正确。" if ok else "存在判据不成立，需复核。"))

    if not os.environ.get("AG_KEEP_TMP"):
        shutil.rmtree(tmpdir, ignore_errors=True)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())