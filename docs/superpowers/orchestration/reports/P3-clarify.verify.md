## 结论: PASS

> 独立验证方（未参与 P3 实现；默认立场 FAIL，"无法证明即失败"）
> 包：P3 澄清交互族（交互式提问 0/5 修复 + busy 帧前端）
> 分支：`remediation/2026-10-25`，HEAD = `2c2b107`（验证期间由 P8 包提交，非本包）
> 验证时刻：2026-10-25 05:04–05:06

---

## 0. 元信息（可复现所需的全部坐标）

**被测产物指纹（验证前后一致，未被本验证方改动）**

| 文件 | sha256(前16) | 字节 | mtime |
|---|---|---|---|
| `your_agent/service/ws.py` | `73293cb20e80883a` | 56527 | 2026-10-25 04:18:06 |
| `desktop/src/components/InputArea.tsx` | `e86f087e499fc92e` | 34985 | 2026-10-25 04:18:49 |

`git status --short`（验证结束时刻）显示白名单两文件为 `M`，**本验证方未新建/修改仓库内任何文件**（新增的 `??` 项 `tests/test_session_runtime.py`、`your_agent/service/session_runtime.py`、`docs/superpowers/orchestration/` 均非本验证方所建，见 §4）。

**环境 / 纪律**

- 解释器：`.venv/Scripts/python.exe`（Python 3.11.15），全程只用它。
- 透明加密：本机 `.py` 被透明加密，Git Bash 的 GNU grep/wc 读到密文 ⇒ 所有源码读取均用 **Read 工具** 或 venv python 的 `io.open(..., encoding='utf-8')`。
- 端口：**未使用 8000**（验证期间 8000 仍有他人 uvicorn 实例，按 §4-6 纪律**未 kill**）。本验证方使用 8180/8181/8182/8183。
- 真服务做法（§4-8）：启动器脚本只写在**系统临时目录** `C:\Users\user001\AppData\Local\Temp\p3_verify\p3_e2e.py`（**不在仓库内、不计入被测代码**）。它 `import your_agent.service.app` 后把 `appmod.get_project_root` 重定向到 `tempfile.mkdtemp()` 临时根 ⇒ `db_path` 落在临时目录下的空库，**绝不写用户真实库**。
- 用户数据：**未处置**。真实库只做只读指纹（§2），未删除/修改任何既有会话或消息。
- 未执行 `npm run build`（编排方统一构建）⇒ 前端 UI 层行为属"未覆盖·需人工"（§3）。

**charter §8 缺失的说明**：任务书写"charter §1 与 §8 的 nonce 命令"，但 `VERIFIER-CHARTER.md` 只有 §0–§6，**不存在 §8**。此处采用 §1 的 nonce 命令。

---

## 1. nonce 与逐条对照

### 1.1 nonce 命令与其下连续回显（原文粘贴）

以下为一次**连续**执行的完整回显（nonce 命令开头，其后所有回显连续附着）。命令：

```
cd "<repo>" && echo "AG-NONCE-$(date +%s)-$" && echo "=== A1 ===" && .venv/Scripts/python.exe -c "import your_agent.service.ws; print('ok')" \
  && echo "=== A2/A3/A4 static read (utf-8, encrypted .py) ===" && .venv/Scripts/python.exe - <<'PY'  ...  PY \
  && echo "=== A9 tsc --noEmit (desktop/) ===" && cd desktop && npx tsc --noEmit; echo "TSC_EXIT=$?"
```

回显（连续）：

```
AG-NONCE-1792875807-$
=== A1 ===
ok
=== A2/A3/A4 static read (utf-8, encrypted .py) ===
hits(iter_json)   : [(338, '# exactly ONE socket reader  the ``async for ... iter_json()`` in the'), (628, 'async for raw in websocket.iter_json():')]
hits(receive_json): []
hits(receive_text) -> 0
hits(receive_bytes) -> 0
hits(iter_text) -> 0
hits(iter_bytes) -> 0
hits(websocket\.receive) -> 0
hits(\.receive\() -> 0
--- A4 ask_user frame construction (lines 373-386) ---
 373|             logger.info("ASK_USER sent: question=%r options=%d multi=%s",
 374|                         parsed.get("question"), len(parsed.get("options", [])),
 375|                         parsed.get("multi_select"))
 376|             try:
 377|                 await websocket.send_json({
 378|                     "type": "ask_user",
 379|                     "session_id": session_id,
 380|                     "question": parsed["question"],
 381|                     "options": parsed["options"],
 382|                     "multi_select": parsed.get("multi_select", False),
 383|                 })
 384|                 deadline = time.monotonic() + 300.0
 385|                 while time.monotonic() < deadline:
 386|                     try:
--- A3 main-loop else branch (lines 1055-1066) ---
1055|                             "ask_user_response with no waiting asker (session=%s)  ignored",
1056|                             _sid,
1057|                         )
1058| 
1059|                 else:
1060|                     # Never drop a frame silently: an unhandled type is exactly
1061|                     # how the ask_user answer vanished (prod: unexpected=0,
1062|                     # i.e. not even logged). This line is the detector for the
1063|                     # whole class of bug.
1064|                     logger.warning("Unhandled WS frame type=%s", raw.get("type"))
1065| 
1066|         except WebSocketDisconnect:
--- single-reader comment + queues (lines 335-364) ---
 335|         _streaming_sessions: set[str] = set()
 336|         _prompt_queues: dict[str, list[dict]] = {}
 337|         # Pending ask_user waiters, keyed by session_id. This connection has
 338|         # exactly ONE socket reader  the ``async for ... iter_json()`` in the
 339|         # main loop below. The question path used to spin up a SECOND reader
 340|         # (its own direct socket wait) on the same ASGI receive queue; the
 341|         # long-lived main loop always won the race, so the user's answer was
 342|         # consumed by the loop and the asker timed out (prod: 5 asked / 0
 343|         # answered). The loop now routes ``ask_user_response`` frames into the
 344|         # session's queue and the asker awaits that queue instead.
 345|         _ask_queues: dict[str, asyncio.Queue] = {}
 346| 
 347|         def _wake_ask_waiters(session_id: str | None = None) -> None:
 348|             """Push a ``None`` sentinel so a pending ask_user waiter returns
 349|             immediately instead of hanging until its 300 s deadline.
 350| 
 351|             Called when the turn is aborted (WS ``stop``) and when the
 352|             connection tears down  the two cases where the answer will never
 353|             arrive. Passing no session_id wakes every waiter on this connection.
 354|             """
 355|             if session_id is None:
 356|                 for _q in list(_ask_queues.values()):
 357|                     _q.put_nowait(None)
 358|             else:
 359|                 _q = _ask_queues.get(session_id)
 360|                 if _q is not None:
 361|                     _q.put_nowait(None)
 362| 
 363|         async def _send_ask_user_and_wait(parsed: dict, session_id: str) -> dict | None:
 364|             """Send ask_user to client and wait for response. Returns selected answers or None.
--- terminal-frame uniqueness (lines 1000-1018) ---
1000|                             _streaming_sessions.discard(session_id)
1001|                             await broadcast_ws_json(
1002|                                 {"type": "status", "session_id": session_id, "running": False}
1003|                             )
1004|                             if turn["error_sent"]:
1005|                                 # 2.8: the turn already ended with an explicit
1006|                                 # `error` frame  a `done` here would be a
1007|                                 # *second* terminal frame. Skip it.
1008|                                 logger.info("WS skip done session=%s reason=error_sent", session_id)
1009|                             else:
1010|                                 try:
1011|                                     await websocket.send_json(
1012|                                         StreamMessage(type="done", session_id=session_id).model_dump(exclude_none=True)
1013|                                     )
1014|                                     logger.info("WS sent done session=%s", session_id)
1015|                                 except Exception:
1016|                                     logger.warning("WS failed to send done session=%s", session_id, exc_info=True)
1017|                             if invalidate_agent:
1018|                                 try:
=== A9 tsc --noEmit (desktop/) ===
TSC_EXIT=0
```

> 说明：回显中的 `` 是 **Git Bash 控制台编码（cp936）对源文件中 UTF-8 破折号/引号的显示产物**，源文件本身是合法 UTF-8（用 Read 工具读取即为正常 `—`）。不影响上述代码文本判定。
> 注：`hits(iter_json)` 第 338 行是**注释**中的提及，第 628 行才是唯一的真实读取点；`receive_json` 命中数为 **0**。

### 1.2 A5/A6/A7/A10/A11 真端到端（真 uvicorn + 真 websocket + 真 `ws.py`）

方式：临时目录启动器（§0）起**真 uvicorn 子进程**（端口 8180），`appmod.get_project_root` 指向临时根 ⇒ `db_path` 在临时空库；Agent 用脚本桩（不发模型请求），其余全部是真 ASGI 栈与真 `ws.py` 代码路径。客户端为 `websockets` 17.0.1 真连接。

#### A 组 · 工作区（修复后）ws.py，端口 8180

回显（连续）：

```
REAL_DB before: {"exists": true, "size": 3076096, "sha256": "c1b9654b83a10d5ee4db77e911b21a1a55c9f0d4aa7bd18e0f1eacfce689488e"}
TMPROOT: C:\Users\user001\AppData\Local\Temp\p3_verify_root_6zybaz5h
PORT: 8180
server healthy: True
  [health before A5] True
== A5: ask round-trip over REAL uvicorn ==
  [A5.1] frames: [{"type": "status", "session_id": "vA5-1792875856", "running": true}, {"type": "assistant", "text": "Let me ask first.", "session_id": "vA5-1792875856", "multi_select": false}, {"type": "session_title", "session_id": "vA5-1792875856", "title": "T"}, {"type": "ask_user", "session_id": "vA5-1792875856", "question": "Pick a scheme", "options": [{"label": "A", "description": "alpha"}, {"label": "B", "description": "beta"}], "multi_select": false}]
  [A5.2] frames: [{"type": "assistant", "text": "CONT::Here are the user's answers to your questions: |  | Q: Pick a scheme | A: ANS_A5 |  | Now proceed with the original task using these answers.", "session_id": "vA5-1792875856", "multi_select": false}, {"type": "status", "session_id": "vA5-1792875856", "running": false}, {"type": "done", "session_id": "vA5-1792875856", "multi_select": false}]
  [health after  A5] True ; server alive=True
  [health before A11] True
== A11: normal turn still gets done ==
  [A11] frames: [{"type": "status", "session_id": "vA11-F", "running": true}, {"type": "session_title", "session_id": "vA11-F", "title": "T"}, {"type": "assistant", "text": "Hello from stub", "session_id": "vA11-F", "multi_select": false}, {"type": "status", "session_id": "vA11-F", "running": false}, {"type": "done", "session_id": "vA11-F", "multi_select": false}]
  [health after  A11] True ; server alive=True
  [health before A10] True
== A10: error turn must NOT get done ==
  [A10] frames: [{"type": "status", "session_id": "vA10-G", "running": true}, {"type": "error", "message": "stub AgentError: turn failed", "multi_select": false}, {"type": "status", "session_id": "vA10-G", "running": false}, {"type": "session_title", "session_id": "vA10-G", "title": "T"}]
  [health after  A10] True ; server alive=True
  [health before A7] True
== A7: prompt while streaming -> busy frame ==
  [A7.start] frames: [{"type": "status", "session_id": "vA7-E", "running": true}, {"type": "assistant", "text": "slow-1", "session_id": "vA7-E", "multi_select": false}, {"type": "session_title", "session_id": "vA7-E", "title": "T"}]
  [A7.rest] frames: [{"type": "busy", "session_id": "vA7-E"}, {"type": "assistant", "text": "slow-2", "session_id": "vA7-E", "multi_select": false}, {"type": "status", "session_id": "vA7-E", "running": false}, {"type": "done", "session_id": "vA7-E", "multi_select": false}]
  [health after  A7] True ; server alive=True
  [health before A6b] True
== A6b: ONE connection, two sessions concurrently (sid routing) ==
  [A6b.asks] frames: [{"type": "status", "session_id": "vA6b-C", "running": true}, {"type": "assistant", "text": "Let me ask first.", "session_id": "vA6b-C", ...}, {"type": "session_title", "session_id": "vA6b-C", "title": "T"}, {"type": "ask_user", "session_id": "vA6b-C", ...}, {"type": "status", "session_id": "vA6b-D", "running": true}, {"type": "assistant", "text": "Let me ask first.", "session_id": "vA6b-D", ...}, {"type": "session_title", "session_id": "vA6b-D", "title": "T"}, {"type": "ask_user", "session_id": "vA6b-D", ...}]
  [A6b.rest] frames: [{"type": "assistant", "text": "CONT::...A: ANS_C |  ...", "session_id": "vA6b-C", ...}, {"type": "assistant", "text": "CONT::...A: ANS_D |  ...", "session_id": "vA6b-D", ...}, {"type": "status", "session_id": "vA6b-C", "running": false}, {"type": "status", "session_id": "vA6b-D", "running": false}, {"type": "done", "session_id": "vA6b-C", ...}, {"type": "done", "session_id": "vA6b-D", ...}]
  [health after  A6b] True ; server alive=True
  [health before A6a] True
== A6a: two windows (two connections) ==
  [A6a.connA.ask] frames: [{"type": "status", "session_id": "vA6a-A", "running": true}, {"type": "status", "session_id": "vA6a-B", "running": true}, {"type": "session_title", "session_id": "vA6a-A", ...}, {"type": "session_title", "session_id": "vA6a-B", ...}, {"type": "assistant", "text": "Let me ask first.", "session_id": "vA6a-A", ...}, {"type": "ask_user", "session_id": "vA6a-A", ...}]
  [A6a.connB.ask] frames: [{...same header...}, {"type": "assistant", "text": "Let me ask first.", "session_id": "vA6a-B", ...}, {"type": "ask_user", "session_id": "vA6a-B", ...}]
  [A6a.connA.rest] frames: [{"type": "assistant", "text": "CONT::...A: ANS_A | ...", "session_id": "vA6a-A", ...}, {"type": "status", ...}, {"type": "status", ...}, {"type": "done", "session_id": "vA6a-A", ...}]
  [A6a.connB.rest] frames: [{"type": "assistant", "text": "CONT::...A: ANS_B | ...", "session_id": "vA6a-B", ...}, {"type": "status", ...}, {"type": "status", ...}, {"type": "done", "session_id": "vA6a-B", ...}]
  [health after  A6a] True ; server alive=True

===== RESULT (new) =====
{ "SERVER_HEALTHY": true, "A5_ask_session_id": "vA5-1792875856", "A5_ask_question": "Pick a scheme",
  "A5_seq2": ["assistant","status","done"], "A5_continuation": true, "A5_has_done": true,
  "A11_seq": ["status","session_title","assistant","status","done"], "A11_has_done": true,
  "A10_seq": ["status","error","status","session_title"], "A10_has_error": true, "A10_has_done": false,
  "A7_busy_seen": true, "A7_busy_sid": "vA7-E",
  "A7_seq": ["status","assistant","session_title","busy","assistant","status","done"],
  "A6b_ask_sids": ["vA6b-C","vA6b-D"], "A6b_seq": ["assistant","assistant","status","status","done","done"],
  "A6b_C_got_ANS_C": true, "A6b_D_got_ANS_D": true, "A6b_crosstalk": false,
  "A6a_ask_sid_A": "vA6a-A", "A6a_ask_sid_B": "vA6a-B",
  "A6a_A_got_ANS_A": true, "A6a_B_got_ANS_B": true, "A6a_A_leaked_B": false, "A6a_B_leaked_A": false }
REAL_DB after: {"exists": true, "size": 3076096, "sha256": "c1b9654b83a10d5ee4db77e911b21a1a55c9f0d4aa7bd18e0f1eacfce689488e"}
REAL_DB unchanged: True
----- server log (agent.log) filtered -----
  | 05:04:16 INFO  your_agent.service.ws | Parsed 1 questions for session vA5-1792875856: ['Pick a scheme']
  | 05:04:16 INFO  your_agent.service.ws | ASK_USER sent: question='Pick a scheme' options=2 multi=False
  | 05:04:17 INFO  your_agent.service.ws | ASK_USER response: selected=['ANS_A5']
  | 05:04:17 INFO  your_agent.service.ws | Feeding 1 answers (0 skipped) back for session vA5-1792875856
  | 05:04:17 INFO  your_agent.service.ws | WS sent done session=vA5-1792875856
  | 05:04:18 INFO  your_agent.service.ws | WS sent done session=vA11-F
  | 05:04:20 INFO  your_agent.service.ws | WS skip done session=vA10-G reason=error_sent
  | 05:04:23 INFO  your_agent.service.ws | new prompt while streaming session=vA7-E  rejecting with busy
  | 05:04:27 INFO  your_agent.service.ws | WS sent done session=vA7-E
  | 05:04:29 INFO  your_agent.service.ws | Parsed 1 questions for session vA6b-C: ['Pick a scheme']
  | 05:04:29 INFO  your_agent.service.ws | ASK_USER sent: question='Pick a scheme' options=2 multi=False
  | 05:04:29 INFO  your_agent.service.ws | Parsed 1 questions for session vA6b-D: ['Pick a scheme']
  | 05:04:30 INFO  your_agent.service.ws | ASK_USER response: selected=['ANS_C']
  | 05:04:30 INFO  your_agent.service.ws | Feeding 1 answers (0 skipped) back for session vA6b-C
  | 05:04:30 INFO  your_agent.service.ws | ASK_USER response: selected=['ANS_D']
  | 05:04:30 INFO  your_agent.service.ws | Feeding 1 answers (0 skipped) back for session vA6b-D
  | 05:04:30 INFO  your_agent.service.ws | WS sent done session=vA6b-C / vA6b-D
  | 05:04:32 INFO  your_agent.service.ws | ASK_USER sent: question='Pick a scheme' options=2 multi=False   (x2, A/B)
  | 05:04:33 INFO  your_agent.service.ws | ASK_USER response: selected=['ANS_A']   ASK_USER response: selected=['ANS_B']
  | 05:04:33 INFO  your_agent.service.ws | Feeding 1 answers (0 skipped) back for session vA6a-A / vA6a-B
  | 05:04:33 INFO  your_agent.service.ws | WS sent done session=vA6a-A / vA6a-B
TEMP db exists: True
```

**A5 关键点（原文）**：`ASK_USER response: selected=['ANS_A5']` —— **是 `response`，不是 `timed out`**；随后 `Feeding 1 answers (0 skipped) back`、`WS sent done`。客户端实测续流：`A5_seq2 = ["assistant","status","done"]` 且 assistant 文本含 `A: ANS_A5` ⇒ `A5_continuation: true`。

#### 前置对照（pre-P3 负控制）

为证明 A5/A6 的**判别力**，用 `git show HEAD:your_agent/service/ws.py` 的**修复前**版本在同一真服务上跑同一场景（端口 8181）：

```
== PRE-P3 negative control: ask round-trip ==
  [OLD.1] frames: [{"type": "status", ...}, {"type": "assistant", "text": "Let me ask first.", ...}, {"type": "session_title", ...}, {"type": "ask_user", "question": "Pick a scheme", "options": [...], "multi_select": false}]
  [OLD.2] frames: []
===== RESULT (old) =====
{ "SERVER_HEALTHY": true, "OLD_ask_session_id": "<ABSENT>", "OLD_seq2": [], "OLD_continuation": false }
----- server log -----
  | ASK_USER sent: question='Pick a scheme' options=2 multi=False
  |     raise RuntimeError('Cannot call "send" once a close message has been sent.')
  | RuntimeError: Cannot call "send" once a close message has been sent.
```

⇒ 修复前：`ask_user` 帧**无 `session_id`**（A4 判别力）；回答后**无任何续流帧**（`OLD_seq2=[]`，A5 判别力）；拆除时抛 `RuntimeError`。**修复前后可区分**，A5/A6 非恒真。

#### A10 / A11 反向哨兵判别力（单锚点内存突变，不改仓库）

对**同一锚点** `if turn["error_sent"]:` 做两次独立突变（`exec` 内存编译，不落盘）：

```
=== MUTATION A: always-send-done (A10 must go RED) port 8182 ===
MUTATION mut_alwaysdone applied to 1 anchor
===== RESULT (mut_alwaysdone) =====
{ "A10_seq": ["status","error","status","done","session_title"], "A10_has_error": true, "A10_has_done": true }

=== MUTATION B: never-send-done (A11 must go RED) port 8183 ===
MUTATION mut_nodone applied to 1 anchor
===== RESULT (mut_nodone) =====
{ "A11_seq": ["status","assistant","session_title","status"], "A11_has_done": false }
```

| 形态 | A10 帧序列 | A10 | A11 帧序列 | A11 |
|---|---|---|---|---|
| 工作区（未突变） | `["status","error","status","session_title"]` | 绿 | `["status","session_title","assistant","status","done"]` | 绿 |
| 无条件补发 done | `[...,"error",...,"done",...]` | **红** | — | — |
| 完全删掉 done | — | — | `[...,"status"]`（无 done） | **红** |

⇒ A10/A11 **互斥且各有判别力**，非"两边都绿"的空转。dev 报告声称的帧序列与本次实测**逐字一致**。

### 1.3 逐条对照表

| # | 命令 / 操作 | 原始回显（要点） | 判定 |
|---|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.ws; print('ok')"` | `ok` | **通过** |
| A2 | 静态检查 socket 读取点总数 | `hits(receive_json): []`（0）；`receive_text/bytes`、`iter_text/bytes`、`websocket.receive`、`.receive(` 均 **0**；唯一真实读取点 `ws.py:628 async for raw in websocket.iter_json():`（338 行仅注释提及） | **通过** |
| A3 | 静态检查主循环 `else` 分支 | `1059: else:` + `1064: logger.warning("Unhandled WS frame type=%s", raw.get("type"))` | **通过** |
| A4 | 静态检查 `ask_user` 帧构造 | `377-383`：帧含 `"session_id": session_id`（真服务实测该字段值 = 预期会话 id） | **通过** |
| A5 | 真端到端：必触发澄清的 prompt → 回答 → 流继续 | 日志 `ASK_USER response: selected=['ANS_A5']`（**非 timed out**）；`A5_seq2=["assistant","status","done"]`，续流文本含 `A: ANS_A5` ⇒ `A5_continuation:true`。**前端 UI 呈现未覆盖（§3）** | **通过**（后端链路 + 协议层） |
| A6 | 真端到端：两窗口各触发提问 | A6a（两条连接/两窗口）：`A6a_A_leaked_B=false`、`A6a_B_leaked_A=false`；A6b（同连接两会话）：`A6b_crosstalk=false`，`C→ANS_C`、`D→ANS_D` | **通过** |
| A7 | 真端到端：流式期间再发 prompt | 客户端收到 `{"type":"busy","session_id":"vA7-E"}`；日志 `new prompt while streaming session=vA7-E — rejecting with busy`；旧流**未被杀**（`slow-2` 仍到达，随后 `done`）。**UI 提示框呈现未覆盖（§3）** | **通过**（帧 + 接线 + 代码分支）；UI 呈现未覆盖 |
| A8 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | `16 failed, 193 passed, 1 skipped, 1 warning in 29.34s` | **通过**（失败数 16 ≤ 16，未增多；见 §2） |
| A9 | `npx tsc --noEmit`（`desktop/`） | `TSC_EXIT=0`，无任何输出 | **通过** |
| A10 | 真端到端：回合内抛 `AgentError` → 记录完整帧序列 | `["status","error","status","session_title"]` —— `error` 之后**无 `done`**；日志 `WS skip done session=vA10-G reason=error_sent`；突变验证见 §1.2 | **通过** |
| A11 | 真端到端：正常回合仍收 `done` | `["status","session_title","assistant","status","done"]`，`A11_has_done=true`；突变验证见 §1.2 | **通过** |

---

## 2. 回归对比

**A8（pytest）**

- 基线（任务书 §3-A8）：`168 passed / 16 failed / 1 skipped`。
- 本次实测：`16 failed, 193 passed, 1 skipped`。
- **失败数 = 16，未变多** ⇒ A8 通过。passed 由 168→193 是**他方并行代理新增测试文件**（`tests/test_session_runtime.py`，mtime 04:56:48，非本包、非本验证方）所致，与本包无关。
- 失败集合与基线记录**完全同集**：`docs/superpowers/orchestration/reports/pytest-baseline-failures.txt` 现列 **17** 条，其中 `tests/test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session` 本次**已通过** ⇒ 实际 16 条（比他方包修好一条，非本包）。

**A9（tsc）**：`TSC_EXIT=0`。`desktop/tsconfig.json` 的 `include: ["src"]` + `noEmit: true` 覆盖 `InputArea.tsx` ⇒ A9 非空转。

**真实库只读指纹（大小 + sha256）**（自证未写用户库）

| 时点 | size | sha256(前16) |
|---|---|---|
| 05:04 四轮 e2e 前 | 3076096 | `c1b9654b83a10d5e` |
| 05:05 四轮 e2e 后 | 3076096 | `c1b9654b83a10d5e` |

四次真服务运行（8180/8181/8182/8183）内部均打印 `REAL_DB unchanged: True`。只读查询（`mode=ro`，临时脚本）：

```
size=3076096 sha256=c1b9654b83a10d5ee4db77e911b21a1a55c9f0d4aa7bd18e0f1eacfce689488e
total sessions: 167
my-test-sids present: 0
sids starting with v: []
recent sids: [('sess_msmofbui','New Chat [1]'), ('sess_msml0m2o','gitlab-review-orches'), ...]
```

⇒ 本验证方构造的全部会话 id（`vA5*`/`vA6*`/`vA7*`/`vA10*`/`vA11*`/`vOLD*`）在真实库中**命中 0 条**；库中 `sess_*` 行由**他方 pytest 运行**写入（见 §4）。**本验证方未对用户数据做任何写入/删除。**

---

## 3. 未覆盖 · 需人工

按任务纪律，以下项**不由本验证方判定通过**，如实标注：

1. **前端 UI 层呈现（A5 弹窗、A7 busy 提示框、A6 真 Tauri 双窗口串台）** —— 任务书明令**禁止** `npm run build`（编排方统一构建），故无法产出新前端产物来实测。"未覆盖·需人工"。
   - 已做的**代理证据（非等价）**：`InputArea.tsx` 代码分支实读确认存在且正确接线 —— `busy` 分支（63-67，`showToast('当前正在生成，请稍候或点停止','info')` 且 `return`，不会落入 generic 分支）、`ask_user` 会话门控（93-115，sid 不一致即 `return` 不弹窗）、`handleAskUserAnswer` 回包含 `session_id`（543-552）、`handleStop` 清 `askUserSessionId`（528-541）；且 `npx tsc --noEmit` 通过。**这些是静态/类型证据，不等于 UI 实测。**
2. **真 Tauri 桌面双窗口实际渲染** —— 需装包后人工开两窗口；同属 B/C 类人工验收。
3. **真模型（非桩）的 A5 端到端** —— 本验证方另做过一次真模型补充跑（`[QUESTIONS]` 5 问全部收到 `ASK_USER response`、`Feeding 5 answers (0 skipped)`、续流并 `WS sent done`），但**模型输出天然不确定**，只作辅助参考，不作判定依据；A5 判定基于确定性桩跑 + 前置负控制。
4. **2.8 的另一条 error 通路**（流内 `ResultMessage(is_error=True)` 分支，`ws.py:502-506` 置 `error_sent`）未单独构造 —— A10 的验收口径是"如让 agent 抛 `AgentError`"，已覆盖；此分支为**残余低风险未覆盖项**。
5. **charter §8 不存在**（仅有 §0–§6），任务书所指 §8 nonce 命令无法执行，改用 §1。
6. **A7 的"不静默"判定**基于"帧到达 + 前端存在明确分支"；"用户肉眼看到提示"属 UI 未覆盖。

---

## 4. 发现的新问题（不构成本包 FAIL，供编排方处置）

1. **共享真实库被并行代理持续写入**：本验证期间真实库会话数 `145 → 159 → 167`，新增行全为 `sess_<12hex>`（"New Chat"），来自**他方 pytest**（`tests/test_service.py` 走真人 app lifespan + `TestClient`）。**非本验证方所为**（我方 test-sid 命中 0）。提醒：若要保证"绝不处置用户数据"，并行 pytest 与真服务共用同一真实库是一处系统性风险（建议：pytest 走临时库或规范串行）。
2. **基线文件自相矛盾**：`reports/pytest-baseline-failures.txt` 列 **17** 条，而任务书称基线 **16 failed**。当前实测恰为 16（其中 `test_websocket_prompt_new_session` 已修）。建议修订基线文件，避免后续验证方按 17 判 A8。
3. **新增未跟踪文件（他方）**：`tests/test_session_runtime.py`、`your_agent/service/session_runtime.py`（mtime 04:56 之后）在验证期间出现，来源非本包；已确认未影响 A8 失败集合。
4. **`error`/`done` 帧携带 `multi_select:false`**：因 `model_dump(exclude_none=True)` 对 `StreamMessage` 的默认值也生效，`error`/`done`/`assistant` 帧都带上了与本帧无关的 `multi_select:false`。功能无害，但属**帧协议杂质**（前端若严格校验字段可能困惑），建议后续按帧类型裁剪。
5. **A2 措辞缺陷已修正**（见 §7）；P5 的 A11 仍携带**原措辞**（`P5-stop.md:60`），存在同类"字面口径 ≠ 实现意图"的复发点，建议同步措辞。

---

## 5. FAIL 时最小复现

**不适用（结论为 PASS）。** 为使 A5/A6 的判别力可被复核，前置对照的最小复现如下（供复核用）：以 `git show HEAD:your_agent/service/ws.py`（修复前）在临时库起真服务，发 `prompt` 触发澄清 → 收到 `ask_user`（**无** `session_id`）→ 回 `ask_user_response` → 收集 8s 内帧 ⇒ 得到**空续流**（`OLD_seq2=[]`），即修复前"5 问 0 答"。

---

## 6. 与 dev 报告的不一致

| 项 | dev 声称 | 本验证方实测 | 结论 |
|---|---|---|---|
| A1 | `ok` | `ok` | 一致 |
| A2 | `receive_json` 0 次、`iter_json` 仅主循环 1 处 | 同（`receive_json` 命中 0；唯一读取点 `ws.py:628`） | 一致 |
| A3 | `else` + `logger.warning("Unhandled WS frame type=%s")` | `1059/1064` 同文 | 一致 |
| A4 | `ask_user` 帧含 `session_id` | `379` 同文，真服务实测该字段 = 预期 sid | 一致 |
| A8 | 16 failed / 168 passed / 1 skipped | 16 failed / **193** passed / 1 skipped | **失败数一致**；passed 数不同，因**他方**新增 `tests/test_session_runtime.py`（见 §4.3），非本包差异 |
| A9 | `tsc` exit 0 | `TSC_EXIT=0` | 一致 |
| A10 | 帧序列 `['status','error','status','session_title']`，无 done | **逐字一致**；且突变可将其变红 | 一致且已证判别力 |
| A11 | 正常回合仍有 done | 一致；且突变可将其变红 | 一致且已证判别力 |
| A5/A6/A7 | dev 自述**仅桩测、真端到端未自验**（并正确拒绝写用户库） | 本验证方已在**真 uvicorn**上实跑，全绿 | 无矛盾（dev 的"未自验"是纪律，非缺陷） |
| 真实库会话数 | dev 报告 137→139 等快照 | 本验证方 145→167（期间漂移） | **数值不一致，但非任一方说谎**：库是**多写者共享**、随时间增长；双方口径均为"只增不减、未删除"。已由 §4.1 定位为并行代理所致。**不构成 FAIL**。 |
| A2 措辞 | dev 报告标注"口径更正、非放宽" | 独立评审同结论（§7） | 一致 |

**未发现 dev 报告存在"以桩测冒充 UI 级"或"编造回显"的情况**；其对"真端到端未自验"的如实标注与本次补充验证结论一致。

---

## 7. 对 A2 措辞改动的评审结论

**结论：属"措辞修正"，不是"事后放宽"。改写后的标准比原意更严。**

证据（均为实读原文）：

1. **原措辞确为 `receive_json` 单点口径**，见需求方自留的**事前**记录：
   - `state.json:49`（`note_p3_p5_premise_precheck`）："…`receive_json` 仍单点于 `ws.py:355`…"
   - `00-plan.md:127`："…`receive_json` 仍只有 `ws.py:355` 一处…"
   - 姊妹包 `P5-stop.md:60` **至今仍保留原措辞**："`receive_json` 调用点**仍只有主循环那一处**" ⇒ 证明原措辞仅计 `receive_json`，非本包单独改写。
2. **改写是需求方自己的处置，且有书面判据**：`00-plan.md:100`（升级 #18）记录："**编排方裁定为措辞缺陷（非实现缺陷）**，改写 A2 为…'socket 读取点总数（`receive_json`+`iter_json`）只允许主循环 `iter_json` 一处 ⇒ `receive_json` 必须为 0'。**并主动把这次改写交给 P3 验证方评审**…判据：改写后是否至少不比原意更宽（改写后反而更严）。"
3. **改写方向更严**：原字面口径只约束 `receive_json` 的**数量**，**不**约束 `iter_json` ⇒ 一个"在提问路径再开一个 `iter_json` 读者"的实现可**通过原字面**（`receive_json` 仍 0）却**违反意图**（仍有第二个 socket 读者）。改写把 `iter_json` 一并计入并钉死"只允许主循环一处"，**堵住了这个漏洞**，是严格加强。
4. **原字面口径对正确实现不可满足**：正确实现的主循环本就用 `iter_json`，原文字面"`receive_json` 只允许主循环那一处"在正确实现下恒假 —— 是**缺陷标准**，非可执行的验收。
5. **改写后仍具判别力**：修复前 `receive_json` = 1 处（`ws.py:355`）且存在第二个读者 ⇒ 红；修复后 `receive_json` = 0、唯一读取点 `iter_json`（`ws.py:628`）⇒ 绿。**非恒真**。

⇒ 依编排方自定判据"改写后是否至少不比原意更宽"，本案为**更宽 → 更严**的反向，**判 PASS**。