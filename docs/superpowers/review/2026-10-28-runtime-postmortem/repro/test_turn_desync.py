# -*- coding: utf-8 -*-
"""问题三复现：长任务期间追问 → 回复错位 / 界面看起来"总对上一问"。

复现方式
--------
用**产品真实代码**（your_agent.service.ws.create_ws_router + 真实
SessionManager <-> 真实 SQLite 表结构 + 真实 _stream_and_forward/_drain_stream）
起一个 WS 端点，只在 SDK 边界（Agent 类）打桩，模拟一个"很慢的子智能体"回合：

  回合 1（Q1）：先吐 thinking 块 → 睡 1.2 秒（模拟子智能体耗时）→ 吐最终正文 → ResultMessage
  回合 2（Q2）：立即吐正文 → ResultMessage

测试脚本在收到 Q1 的第一个 thinking 帧后立刻发 Q2（模拟"等了一会儿去问进度"），
然后记录**全部出站帧的到达顺序与时刻**，并回读数据库。

判据（三条，全部来自代码事实，不依赖主观判断）
  C1. Q2 收到 `busy` 帧 —— ws.py 的会话串行化守卫（拒绝，不排队）
  C2. Q2 的用户文本**仍然被写进 messages 表** —— busy 守卫在持久化之后
  C3. 桩 Agent 收到的 prompt 列表里**没有 Q2** —— 模型上下文与界面内容永久分叉
  C4. 帧顺序：Q1 的正文帧在 Q2 之后才到达 —— 前端只有"追加到数组末尾"，
      因此这条正文在界面上必然渲染在 Q2 下方

附加：回读数据库的 seq 顺序，证明**刷新页面后错位依然存在**（不是纯前端现象）。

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

    frames: list[tuple[float, dict]] = []
    t0 = time.perf_counter()

    with TestClient(app) as client:
        with client.websocket_connect("/ws/chat") as ws:
            ws.send_json({"type": "prompt", "session_id": session_id, "text": q1})
            # 等到第一个 thinking 帧 = 回合 1 已经开始流式输出
            while True:
                f = ws.receive_json()
                frames.append((time.perf_counter() - t0, f))
                if f.get("type") == "thinking":
                    break
            # 用户在"感觉子智能体该跑完了"的时刻追问
            t_q2 = time.perf_counter() - t0
            ws.send_json({"type": "prompt", "session_id": session_id, "text": q2})
            # 继续收到 done 为止
            while True:
                f = ws.receive_json()
                frames.append((time.perf_counter() - t0, f))
                if f.get("type") == "done":
                    break

    print("=" * 78)
    print("出站帧时间线（t = 相对 Q1 发出的秒数）")
    print("=" * 78)
    for t, f in frames:
        typ = f.get("type")
        if typ in ("thinking", "assistant"):
            body = (f.get("text") or "").replace("\n", " ")
            body = body if len(body) <= 46 else body[:46] + "…"
            print(f"  t={t:6.3f}s  {typ:<12} {body}")
        elif typ == "status":
            print(f"  t={t:6.3f}s  {'status':<12} running={f.get('running')}")
        else:
            print(f"  t={t:6.3f}s  {typ:<12} {json.dumps(f, ensure_ascii=False)[:110]}")
    print(f"\n  ★ Q2 发出于 t={t_q2:.3f}s")

    busy = [t for t, f in frames if f.get("type") == "busy"]
    a1 = [(t, f) for t, f in frames if f.get("type") == "assistant" and "[A1]" in (f.get("text") or "")]

    # ------------------------------------------------------------ 回读数据库
    async def read_db():
        mgr = SessionManager(db_path)
        db = await mgr._ensure_db()
        cur = await db.execute(
            "SELECT seq, role, type, content FROM messages WHERE session_id=? ORDER BY seq",
            (session_id,),
        )
        rows = [dict(r) for r in await cur.fetchall()]
        await db.close()
        return rows

    rows = asyncio.run(read_db())

    print("\n" + "=" * 78)
    print("数据库回读（刷新页面时前端拿到的顺序）")
    print("=" * 78)
    for r in rows:
        c = r["content"]
        if r["type"] == "text":
            try:
                c = json.loads(c).get("text", c)
            except Exception:
                pass
        elif r["type"] in ("thinking",):
            try:
                c = json.loads(c).get("text", c)
            except Exception:
                pass
        c = str(c).replace("\n", " ")
        c = c if len(c) <= 52 else c[:52] + "…"
        print(f"  seq={r['seq']:<3} {r['role']:<9} {r['type']:<9} {c}")

    user_texts = [r["content"] for r in rows if r["role"] == "user"]

    print("\n" + "=" * 78)
    print("判据")
    print("=" * 78)
    c1 = bool(busy)
    c2 = q2 in user_texts
    c3 = q2 not in RECEIVED_PROMPTS
    c4 = bool(a1) and busy and a1[0][0] > busy[0]
    print(f"  C1 Q2 收到 busy 帧            : {'PASS' if c1 else 'FAIL'}  (busy @ t={busy[0]:.3f}s)" if c1 else "  C1 Q2 收到 busy 帧            : FAIL")
    print(f"  C2 Q2 仍写入数据库            : {'PASS' if c2 else 'FAIL'}  (user 行={len(user_texts)} 条)")
    print(f"  C3 模型从未收到 Q2            : {'PASS' if c3 else 'FAIL'}  (Agent 实收 prompt={len(RECEIVED_PROMPTS)} 条)")
    if a1 and busy:
        print(f"  C4 A1 正文晚于 busy 到达      : {'PASS' if c4 else 'FAIL'}  (A1 @ t={a1[0][0]:.3f}s > busy @ t={busy[0]:.3f}s)")
    else:
        print("  C4 A1 正文晚于 busy 到达      : FAIL  (缺少 A1 或 busy)")

    ok = all([c1, c2, c3, c4])
    print("\n  结论：" + ("四条判据全部成立 —— 缺陷可复现。" if ok else "存在判据不成立，需复核。"))

    if not os.environ.get("AG_KEEP_TMP"):
        shutil.rmtree(tmpdir, ignore_errors=True)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())