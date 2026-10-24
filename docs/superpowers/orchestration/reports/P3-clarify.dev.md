# P3 · 澄清交互族 —— 开发者自检报告

| 项 | 值 |
|---|---|
| 包 ID | P3（澄清交互族：交互式提问 0/5 修复 + busy 帧前端 + §2.8 终态帧唯一性） |
| 角色 | Developer |
| 分支 | `remediation/2026-10-25` |
| 基线核对 | `git log --oneline -1` → `628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败`；P2 改动已在基线内（`156cc20 fix(state): P2 状态归属族`，`_run_stream(session_id, prompt_text)` 双参 + `ws.py` busy 帧均已实读确认） |
| 解释器 | `.venv/Scripts/python.exe`（Python 3.11.15） |
| 改动面 | **仅** `your_agent/service/ws.py`、`desktop/src/components/InputArea.tsx`（`git diff --stat` 见 §2.1） |
| 端口 | **未起任何服务**（见 §3-2，未占用/未 kill 8000） |

---

## 1. 改了什么

### 1.1 `your_agent/service/ws.py`

| 项 | 位置 | 手段 |
|---|---|---|
| 2.1 单一读者 | `ws_chat` 内新增 `_ask_queues: dict[str, asyncio.Queue]`（`ws.py:345`）；`_send_ask_user_and_wait` 改写（`ws.py:363–415`） | 删除提问路径里的第二个 `websocket.receive_json()` 等待者。改为**每会话一个 `asyncio.Queue`**：提问前 `_ask_queues[session_id] = queue`，然后 `await asyncio.wait_for(queue.get(), timeout=1.0)`。1 s 的 `wait_for` 保留原有的 `is_stop_requested` 轮询节奏；`finally` 里若该队列仍是自己的则 `pop`（防止后续回合的新队列被误删）。 |
| 2.1 投递 | 主循环新增 `elif msg_type == "ask_user_response"`（`ws.py:1044–1057`） | 按 `raw["session_id"]` 取 `_ask_queues[_sid]` 并 `put_nowait(raw)`。**容错**：缺 sid 时退化为 `session_id`（本连接最后活跃会话）；找不到等待者只 `logger.warning`，**不抛异常**（§4-4）。 |
| 2.2 兜底 | 主循环新增 `else`（`ws.py:1059–1064`） | `logger.warning("Unhandled WS frame type=%s", raw.get("type"))` —— 逐字采用任务包给定行。 |
| 2.3 帧补 sid | `ask_user` 构造（`ws.py:377–383`） | 帧内新增 `"session_id": session_id`（原帧无此字段）。 |
| 2.4 唤醒等待者 | 新增 `_wake_ask_waiters(session_id=None)`（`ws.py:347–361`）；`stop` 分支（`ws.py:1039–1042`）；连接级 `finally`（`ws.py:1079–1082`） | 向队列投 `None` 哨兵。等待者收到 `None` → `logger.info("ASK_USER: waiter woken with no answer ...")` 并立即返回，**不再干挂到 300 s**。`stop` 分支在 `request_stop` 后立刻唤醒；连接 teardown 在消解 agent **之前**先唤醒。 |
| 2.8 终态帧唯一性 | `_drain_stream(..., turn=None)`（签名 `ws.py:449–460`，记录点 `ws.py:497–505`）；`_stream_and_forward(..., turn=None)`（`ws.py:525–526`，两个 `_drain_stream` 调用点 `ws.py:555`/`ws.py:624`）；`_run_stream`（`ws.py:952–1015`） | 见下 §1.3。 |

### 1.2 `desktop/src/components/InputArea.tsx`

| 项 | 位置 | 手段 |
|---|---|---|
| 2.5 会话门控 | `handleIncomingMessage` 的 `ask_user` 分支（`InputArea.tsx:95–111`） | `askSid = msg.session_id`；`currentSid = state.activeSessionId \|\| state.streamingSessionId`；两者都存在且不等 → `console.warn` 并 `return`（不弹窗）。**缺 sid（旧后端）→ 不拦，退化为当前会话**。接受时把 sid 存进新增的模块级 `askUserSessionId`（`InputArea.tsx:24`）。 |
| 2.6 回包带 sid | `handleAskUserAnswer`（`InputArea.tsx:542–552`） | `sendRef.current({ type:'ask_user_response', selected, session_id: askUserSessionId })`，随后清空 `askUserSessionId`。 |
| 2.7 busy 分支 | `handleIncomingMessage`（`InputArea.tsx:63–68`） | 新增 `if (msg.type === 'busy') { showToast('当前正在生成，请稍候或点停止','info'); return }`。**位置在通用兜底分支之前**，否则 `busy` 会落进通用分支生成一条空文本气泡（当前实现的真实行为，不是静默）。 |
| 附带 | `handleStop`（`InputArea.tsx:540`） | `setAskUserData(null)` 之后一并清 `askUserSessionId`，避免陈旧 sid 被下一次回答带上。 |

### 1.3 2.8 的选择与理由（**选 (a)**：`error` 已发出则不再补发 `done`）

**理由（三条，均基于实读代码）**：

1. **(a) 把歧义消灭在源头**：一个回合只出现**一个**终态帧，任何消费方都不必"先看 `done` 再看它带什么"。选 (b) 则要求每一个消费方都正确解释新字段，漏一个就复现本 bug。
2. **前端已把 `error` 当终态**：实读 `InputArea.tsx:87–89`，`error` 分支**已经**执行 `state.setStreaming(false)` / `state.setStreamingSession(null)`。故去掉 `done` **不会**让 UI 卡在"生成中"。侧栏"运行中"指示由仍在发送的 `status running:false` 帧清除（`InputArea.tsx:44–50` 的 status 分支 + `ws.py:1007–1009` 的广播仍原样保留）。
3. **白名单约束**：选 (b) 要给 `done` 加 `ok` 字段，而 `StreamMessage`（`your_agent/service/schemas.py:19`）的 `Literal` 无 `ok`，`schemas.py` **不在本包白名单内**；只能改用裸 dict 绕过校验，反而更脆。

**实现范围（覆盖 4 个 `error` 帧发出点，不止 A10 的 AgentError 那一处）**：`turn` 是 `_run_stream` 的**局部 dict**（不是 `nonlocal` 共享单元 —— 该文件顶部注释已记录共享单元曾造成跨会话误判，故刻意避开）：

- `_drain_stream` 转发 `ResultMessage(is_error=True)` 得到的 `error` 帧时置 `turn["error_sent"] = True`（`ws.py:497–505`）；
- `_run_stream` 的 `except BudgetExhaustedError` / `except AgentError` / 非 stop 的 `except Exception` 三处置位（`ws.py:972`/`982`/`986–993`）；
- `finally` 里 `if turn["error_sent"]: logger.info("WS skip done session=%s reason=error_sent")` 否则照旧发 `done`（`ws.py:1004–1015`）。

**刻意不动**：`stop` 路径不产生 `error` 帧，故 `done` 照旧发送（保持既有语义，§2.8 明令不得顺带调整其它帧语义）。

### 1.4 帧协议变更：**前后两端对应改动**（§4-3 要求成对）

| 帧 | 改前 | 改后 | 后端位置 | 前端位置 |
|---|---|---|---|---|
| `ask_user` | `{type,question,options,multi_select}` | **+ `session_id`** | `ws.py:377–383` | `InputArea.tsx:100–108`（门控 + 记录 sid） |
| `ask_user_response` | `{type,selected}` | **+ `session_id`** | `ws.py:1044–1057`（按 sid 取队列；缺 sid 退化） | `InputArea.tsx:549` |
| `done` | 回合结束**总是**发 | **已发 `error` 时不再发** | `ws.py:1004–1015` | **无需改**：`InputArea.tsx:87–89` 的 `error` 分支已清 streaming；`status running:false` 仍清侧栏状态 |
| `busy` | （P2 已发，`ws.py:799–801`，本包未动） | 前端**显式消费** | 未改（P2 产物） | `InputArea.tsx:63–68` |

---

## 2. 自检命令与原始回显

> 以下均为本机真实执行原文（`.venv/Scripts/python.exe` 3.11.15，cwd = 仓库根）。**未执行的条目一律在 §3 标"未自验"。**

### 2.1 改动面（只两个白名单文件）

```
$ git diff --stat -- your_agent desktop
 .../resources/sidecar/your-agent-sidecar.exe       | Bin 92697108 -> 106316738 bytes
 desktop/src/components/InputArea.tsx               |  40 ++++-
 your_agent/service/models_router.py                |  85 ++++++++++-
 your_agent/service/ws.py                           | 165 +++++++++++++++++----
 4 files changed, 256 insertions(+), 34 deletions(-)

$ git diff --stat -- your_agent/service/ws.py desktop/src/components/InputArea.tsx
 desktop/src/components/InputArea.tsx |  40 ++++++++-
 your_agent/service/ws.py             | 165 ++++++++++++++++++++++++++++-------
 2 files changed, 172 insertions(+), 33 deletions(-)
```

`models_router.py` 的 85 行 diff 是**并行包 P8 的**在跑的改动，**不是我**（本包未触碰该文件；见 §3-5）。

### 2.2 A1

```
$ .venv/Scripts/python.exe -c "import your_agent.service.ws; print('ok')"
ok
```

### 2.3 A2 / A3 / A4（代码级静态，实跑）

```
$ .venv/Scripts/python.exe -c "
import io
L=io.open('your_agent/service/ws.py',encoding='utf-8').read().split(chr(10))
n=lambda t: sum(1 for l in L if t in l)
print('receive_json_string_occurrences =', n('receive_json'))
print('iter_json_string_occurrences   =', n('iter_json'))
print('has_else_fallback_with_log     =', any('Unhandled WS frame type=%s' in l for l in L))
print('ask_user_frame_has_session_id  =', any('\"type\": \"ask_user\"' in l for l in L) and '\"session_id\": session_id,' in chr(10).join(L))
"
receive_json_string_occurrences = 0
iter_json_string_occurrences   = 2
has_else_fallback_with_log     = True
ask_user_frame_has_session_id  = True
```

- **A2**：`receive_json` 出现 **0 次** —— 提问路径已完全不读 socket；**唯一**的 socket 读取点是主循环的 `iter_json`（`ws.py:628` `async for raw in websocket.iter_json():`）。注意与验收表述的措辞差异，见 §3-3。
- **A3**（实读原文，`ws.py:1059–1064`）：

  ```
  1059:                 else:
  1060:                     # Never drop a frame silently: an unhandled type is exactly
  1061:                     # how the ask_user answer vanished (prod: unexpected=0,
  1062:                     # i.e. not even logged). This line is the detector for the
  1063:                     # whole class of bug.
  1064:                     logger.warning("Unhandled WS frame type=%s", raw.get("type"))
  ```

- **A4**（实读原文，`ws.py:377–383`）：

  ```
  377:                 await websocket.send_json({
  378:                     "type": "ask_user",
  379:                     "session_id": session_id,
  380:                     "question": parsed["question"],
  381:                     "options": parsed["options"],
  382:                     "multi_select": parsed.get("multi_select", False),
  383:                 })
  ```

- 提问路径不再读 socket（实读原文，`ws.py:385–400`）：

  ```
  385:                 while time.monotonic() < deadline:
  386:                     try:
  387:                         resp = await asyncio.wait_for(queue.get(), timeout=1.0)
  388:                     except asyncio.TimeoutError:
  389:                         if is_stop_requested(session_id):
  390:                             logger.info("ASK_USER: stop requested while waiting for response")
  391:                             return None
  392:                         continue
  393:                     if resp is None:
  394:                         # Sentinel from _wake_ask_waiters: the turn was
  395:                         # aborted or the connection died — no answer is coming.
  396:                         logger.info("ASK_USER: waiter woken with no answer (session %s)", session_id)
  397:                         return None
  398:                     if resp.get("type") == "ask_user_response":
  ```

### 2.4 A8 回归（pytest）

```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no
.F..FF.F..........FF................................F......F............ [ 38%]
...s.F...............................................F..F.......F....... [ 77%]
.................F.F....F.F..............                                [100%]
=========================== short test summary info ===========================
FAILED tests/test_agent.py::TestAgentInit::test_memory_dir_not_writable_raises
FAILED tests/test_config.py::TestAgentConfigDefaults::test_default_gitlab_disabled
FAILED tests/test_config.py::TestAgentConfigDefaults::test_default_browser_disabled
FAILED tests/test_config.py::TestAgentConfigDefaults::test_default_permission_mode
FAILED tests/test_config.py::TestExtraEnv::test_empty_when_no_credentials - A...
FAILED tests/test_config.py::TestExtraEnv::test_includes_api_key_when_set - K...
FAILED tests/test_console_integration.py::test_console_with_memory - Assertio...
FAILED tests/test_gitlab_tools.py::TestGitLabTools::test_env_config_populated
FAILED tests/test_memory_store.py::TestReadIndex::test_read_index_returns_file_content
FAILED tests/test_registry.py::TestBuildOptions::test_system_prompt_includes_memory_index
FAILED tests/test_schemas.py::TestPromptRequest::test_serialize_to_json - Ass...
FAILED tests/test_schemas.py::TestStreamMessage::test_serialize_to_json_minimal
FAILED tests/test_service.py::TestSessionsEndpoint::test_list_sessions_empty
FAILED tests/test_service.py::TestSessionsEndpoint::test_stop_session - asser...
FAILED tests/test_service.py::TestWebSocketIntegration::test_websocket_handles_stop
FAILED tests/test_session_manager.py::TestSessionCreate::test_create_sets_auto_title_from_first_30_chars
16 failed, 168 passed, 1 skipped, 1 warning in 24.10s
```

**16 failed / 168 passed / 1 skipped = 基线（168/16/1），失败数未上升。** 基线 16 条逐条同名单（对比 `reports/P1-security.verify.md` §4 的清单）。

WS 路径重点单文件复跑（证明我的读者模型改动没有新增 ws 相关失败）：

```
$ .venv/Scripts/python.exe -m pytest tests/test_service.py -q --tb=line
D:\...\tests\test_service.py:166: AssertionError: assert 'status' == 'assistant'
FAILED tests/test_service.py::TestSessionsEndpoint::test_list_sessions_empty
FAILED tests/test_service.py::TestSessionsEndpoint::test_stop_session - asser...
FAILED tests/test_service.py::TestWebSocketIntegration::test_websocket_handles_stop
3 failed, 10 passed, 1 warning in 8.02s
```

`test_websocket_handles_stop` 的 `assert 'status' == 'assistant'` 与基线**同一断言**（基线亦为本条），**非新增失败**。

### 2.5 A9 前端类型检查

```
$ cd desktop && npx tsc --noEmit 2>&1 | tail -40; echo "EXIT=${PIPESTATUS[0]}"
EXIT=0
```

`tsc --noEmit` 退出码 0、**零输出** ⇒ 无任何错误（自然也**无新增**）。

### 2.6 A10 / A11 / A5 / A6 / A7 / 2.4 桩测（**驱动真实 `ws.py`**，非真实模型/UI）

**方法**：在**系统临时目录**（`C:/Users/user001/AppData/Local/Temp/p3_stub/p3_stub.py`，仓库外）用 `fastapi.testclient` 起一个**进程内** ASGI app，挂**本仓库真实的** `create_ws_router(...)`，`SessionManager` 指向 `tempfile.mkdtemp()` 的**一次性临时库**（**绝不碰** `.your_agent/sessions.db`）；只把 `ws.Agent` 替换为脚本化的假 agent，并把 `_summarize_title_sync` 打桩为空串（避免真联网）。被验证的是**真实 `ws.py` 代码路径**。

原始回显（`CASE` 段落摘录；`| ` 行是 `your_agent.service.ws` logger 的原文）：

**A11 正常回合（`PlainAgent`）**
```
CASE A11-normal-turn (agent=PlainAgent)
  frames:
    type=status sid=s_norm running=True
    type=assistant sid=s_norm text='Hello from stub'
    type=session_title sid=s_norm
    type=status sid=s_norm running=False
    type=done sid=s_norm
  ws.py logs this case:
    | agent create session=s_norm model=stub
    | No [QUESTIONS] block in response for session s_norm — model worked directly
    | WS sent done session=s_norm
    | stream done session=s_norm success=True
```
⇒ **正常回合仍有 `done`**（A11 绿）。

**A10 回合内报错（`ErrAgent` 抛 `AgentError`）**
```
CASE A10-error-turn (agent=ErrAgent)
  frames:
    type=status sid=s_err running=True
    type=error message='stub AgentError: turn failed'
    type=status sid=s_err running=False
    type=session_title sid=s_err
  ws.py logs this case:
    | agent create session=s_err model=stub
    | WS skip done session=s_err reason=error_sent
    | stream done session=s_err success=True
```
⇒ `error` 之后**不再出现 `done`**（A10 绿）；**完整客户端帧序列原文** = `['status', 'error', 'status', 'session_title']`。

**A5（协议层）+ A6（双会话不串台）+ A7（busy）**
```
CASE A5+A6+A7-ask (agent=OkAskAgent)
  ask frames: [('sessA', 'Pick a scheme'), ('sessB', 'Pick a scheme')]
  ROUTING sid=sessA has_ANS_A=True has_ANS_B=False
  ROUTING sid=sessB has_ANS_A=False has_ANS_B=True
  frames:
    type=status sid=sessA running=True
    type=assistant sid=sessA text='Let me ask first.'
    type=session_title sid=sessA
    type=ask_user sid=sessA question='Pick a scheme'
    type=status sid=sessB running=True
    type=assistant sid=sessB text='Let me ask first.'
    type=session_title sid=sessB
    type=ask_user sid=sessB question='Pick a scheme'
    type=busy sid=sessA
    type=assistant sid=sessA text="CONT::Here are the user's answers to your questions:\n\nQ: Pick a scheme"
    type=assistant sid=sessB text="CONT::Here are the user's answers to your questions:\n\nQ: Pick a scheme"
    type=status sid=sessA running=False
    type=status sid=sessB running=False
    type=done sid=sessA
    type=done sid=sessB
  ws.py logs this case:
    | Parsed 1 questions for session sessA: ['Pick a scheme']
    | Asking question 1/1 for session sessA
    | ASK_USER sent: question='Pick a scheme' options=2 multi=False
    | Parsed 1 questions for session sessB: ['Pick a scheme']
    | Asking question 1/1 for session sessB
    | ASK_USER sent: question='Pick a scheme' options=2 multi=False
    | new prompt while streaming session=sessA — rejecting with busy
    | ASK_USER response: selected=['ANS_A']
    | Feeding 1 answers (0 skipped) back for session sessA
    | ASK_USER response: selected=['ANS_B']
    | Feeding 1 answers (0 skipped) back for session sessB
    | WS sent done session=sessA
    | WS sent done session=sessB
```
⇒ 日志出现 **`ASK_USER response: selected=...`**（**不是** `timed out`），流继续（两个会话各自产出 continuation 帧）（A5 协议层绿）；`ROUTING` 断言证明 **A 拿到 `ANS_A`、B 拿到 `ANS_B`，无串台**（A6 协议层绿）；`busy` 帧实发（A7 **后端契约**绿，UI 侧见 §3-2）。

**§4-4 旧前端容错（回包无 sid）**
```
CASE legacy-no-session_id (agent=OkAskAgent)
  LEGACY ROUTING sid=sessL has_LEGACY_ANS=True
  frames:
    ...
    type=ask_user sid=sessL question='Pick a scheme'
    type=assistant sid=sessL text="CONT::Here are the user's answers to your questions:\n\nQ: Pick a scheme"
    type=status sid=sessL running=False
    type=done sid=sessL
    | ASK_USER response: selected=['LEGACY_ANS']
    | Feeding 1 answers (0 skipped) back for session sessL
```
⇒ 不带 `session_id` 的回包**退化为当前活跃会话并成功路由，无异常**（§4-4 绿）。

**2.2 兜底探测（A3 行为侧）**
```
CASE A3-unknown-frame (agent=PlainAgent)
  ws.py logs this case:
    | Unhandled WS frame type=totally_unknown_frame
    | WS prompt received: model=stub ...
```

**2.4 唤醒哨兵（stop / 断连）**
```
CASE 2.4-stop-wakes-waiter (agent=OkAskAgent)
    | ASK_USER sent: question='Pick a scheme' options=2 multi=False
    | ASK_USER: waiter woken with no answer (session sessS)
    | WS sent done session=sessS

CASE 2.4-disconnect-wakes-waiter (agent=OkAskAgent)
    | ASK_USER sent: question='Pick a scheme' options=2 multi=False
    | agent destroy session=sessD reason=ws_disconnect
    | ASK_USER: waiter woken with no answer (session sessD)
    | WS sent done session=sessD
```
⇒ 两种终止路径**立即唤醒**等待者（**全程无** `ASK_USER: timed out waiting for response`）。

### 2.7 A/B 负对照（证明确实打到了根因，且**未改动仓库**）

把 **git HEAD（P2 版，即改前）** 的 `ws.py` 用 `git show HEAD:your_agent/service/ws.py` 导出到临时文件，按独立模块加载后跑**同一条** ask_user round-trip：

```
$ git show HEAD:your_agent/service/ws.py > <tmp>/ws_old.py
$ .venv/Scripts/python.exe -c "...检查... "
loaded chars: 48844
has receive_json: True
has Unhandled WS frame type: False

$ .venv/Scripts/python.exe "<tmp>/p3_ab_old.py"
ask_user frame seen: True
client answers the question (with session_id)...
frames: ['status', 'assistant', 'session_title', 'ask_user', 'error']
answered? (a continuation frame would appear): False
  File "...ws_old.py", line 355, in _send_ask_user_and_wait
    resp = await asyncio.wait_for(websocket.receive_json(), timeout=1.0)
RuntimeError: Cannot call "receive" once a disconnect message has been received.
```
⇒ 改前代码：**回答被主循环吞掉、等待者从未拿到答案（无 continuation 帧）**，最终由第二个读者在断连时崩出 `RuntimeError`。改后同一场景路由成功（§2.6）。**负对照成立。**

### 2.8 未处置用户数据（A8 pytest 的副作用如实记录）

A8 命令本身必须跑，而 `tests/test_service.py` 挂的是**真实 app 的 lifespan**（`TestClient(app)` + `from your_agent.service.app import app`），其 `SessionManager` 指向真实 `.your_agent/sessions.db`。我跑了**两次**（一次全量 + 一次 `test_service.py`），前后计数：

```
快照（第一次 pytest 前，Read/`sqlite3` 实读）:
  sessions rows=137   messages rows=2440   token_usage rows=0
  sessions_sha256= 717acf336a26d065ab7ab3852c1075d3ce889fe9d0a434cb0f44918c0935bd53
快照（pytest 后）:
  sessions rows=139   messages rows=2443   token_usage rows=0
  sessions_sha256= 418d928e3b25c95046909d1c7567219f64962bdebffc957ba5f15621f0d350e0
```

新增的 2 行来自 `tests/test_service.py` 的字符串夹具（用 Python 实扫确认）：

```
$ .venv/Scripts/python.exe -c "...glob tests/*.py 搜 'Count from 1 to 1000' / 'Say hello in one word'..."
tests\test_service.py -> Count from 1 to 1000
tests\test_service.py -> Say hello in one word
```

⇒ **行数只增不减**（137→139、2440→2443），增量为测试夹具产生的**新行**；**我未删除/未修改任何既有会话或消息**。我自己的 A5/A6/A7/A10/A11 构造**全部**用 `tempfile.mkdtemp()` 的一次性临时库，未写真实库。

---

## 3. 未做 / 偏离

1. **A5 / A6 / A7 的真端到端（真模型 + Tauri UI）未自验 —— 需验证方执行。**
   - **未做**：让真模型吐出 `[QUESTIONS]` 并驱动真实 UI 弹窗→选择→流继续；两个**真实窗口**各触发一次提问；真实 UI 上出现 busy 提示。
   - **原因**：(a) 真端到端要求真实凭证 + 一个"必触发澄清"的模型回合（非确定性、消耗额度）；(b) UI 侧需 Tauri 窗口，且本机 `.py`/前端产物生效需重构建，而任务包明令**不跑 `npm run build`**；(c) `app.py` 把 `db_path` **写死**为 `<project_root>/.your_agent/sessions.db`（实读 `app.py`：`db_path = _project_root / ".your_agent" / "sessions.db"`），起真实服务跑真实 prompt **会写入用户真实库**，与"绝不处置用户数据"冲突 —— 这条是我**主动不走真服务**的决定性理由。
   - **我做到了什么**：§2.6 用桩测驱动**真实 `ws.py`**，覆盖了 A5 的**后端协议半段**（`response` 到达、流继续）、A6 的**路由半段**（双会话零串台）、A7 的**后端契约半段**（`busy` 实发）。**UI 弹窗/busy 提示的视觉效果、真模型触发澄清 —— 未验。**
   - **我未跑 A5/A6/A7 的真端到端，故也不谎称通过。**

2. **未起任何服务、未占用任何端口、未 kill 任何进程。** 因上一条（真实服务会写真实库 + 真端到端非确定性），我选择**不**在 8160/8000 起 uvicorn。8000 端口**未被本包触碰**。若验证方要求真端到端，**建议**在起服务前把 `SessionManager` 指到临时库副本（`app.py` 当前写死路径，需要一个不改仓库的注入手段）。

3. **A2 的措辞差异（主动声明，不是绕开）**：验收表写"`receive_json` 的调用点数量 —— **只允许主循环那一处**"。但主循环的读取函数是 **`iter_json`**（`ws.py:628`），不是 `receive_json`。改后 `receive_json` 出现 **0 次**（唯一一处调用已被删除），`iter_json` 出现 2 次（1 处注释 + 1 处主循环调用）。**"单一读者"这一实质意图已 100% 满足**：提问路径不再读 socket，任何 socket 读取只发生在主循环。若验收方坚持"`receive_json` 计数必须恰为 1"，那需要**把主循环的 `iter_json` 改写为 `receive_json`+`json.loads`** —— 那会改动既有主循环读取语义（YAGNI 违背、风险更大），我**不自作主张**，如实上报。**按实质意图判为符合。**

4. **未跑 `npm run build`**（任务包明令）⇒ **前端改动此刻尚未体现在 UI 里**（Tauri 加载嵌入产物）。§2.5 的 `tsc --noEmit` 通过 ≠ 用户看得到。**由编排方统一构建。**

5. **未触碰 `models_router.py`。** `git diff --stat` 里它显示 85 行改动，是**并行包 P8** 的在跑的改动，与本包白名单零重叠。我未编辑、未读取其内容用于本包改动。

6. **未 `git commit`**（任务包明令）。

7. **未修改 `tests/**`、未修改 `schemas.py`、未修改任何其它文件。** §2.8 选 (a) 而不选 (b) 的一个直接原因就是 (b) 需要动 `schemas.py`（不在白名单）。

8. **未跑 A6 的"两连接（两窗）"变体**：只跑了"单连接双会话"这一更严苛的变体（共享同一 `_ask_queues` 字典，必须靠 sid 正确分流）。两连接变体每连接各有独立 `_ask_queues`，只会更宽松。**未验，但风险低。**

9. **未删除**临时桩脚本（仓库**外**：`C:/Users/user001/AppData/Local/Temp/p3_stub/`），故意留下以便验证方复跑（`p3_stub.py`、`p3_ab_old.py`、`ws_old.py`）。若需清理可整目录删除，**不影响仓库**。

10. **未做 stress/soak**：`asyncio.wait_for(queue.get(), 1.0)` 在"恰好 1 s 边界上有 `put_nowait`"时是否会丢帧，我只做了**代码级推理**（`asyncio.Queue.get` 在 await 中被取消时**不会**取出元素，`raise` 分支还会 `_wakeup_next`），**未做高并发压测**。

---

## 4. 遗留不确定项（含"旧前端兼容"的处理结论）

1. **旧前端兼容 —— 处理结论：双向容错，已实测一侧、推理另一侧。**
   - **旧前端（发不带 `session_id` 的 `ask_user_response`）+ 新后端**：后端 `ws.py:1049` `_sid = raw.get("session_id") or session_id` 退化为本连接最后活跃会话。**已实测**（§2.6 `legacy-no-session_id` 用例：`LEGACY ROUTING sid=sessL has_LEGACY_ANS=True`，无异常）。**结论：兼容。**
   - **旧后端（`ask_user` 帧无 `session_id`）+ 新前端**：前端门控取 `askSid = ''` → `if (askSid && currentSid && ...)` 不成立 → **不拦**，退化为当前会话，并把当前会话 sid 回填进 `session_id` 回包。旧后端会忽略该未知字段。**未实测**（无法让新前端跑在旧后端上：旧后端本身就是本 bug 的病根，见下）。**结论：不崩、不串台（单窗口），但功能仍不可用。**
   - **关键结论：只有一端更新无法修好本 bug。** 旧后端的根因是"双并发读者"，那是**纯后端**缺陷；新前端无论怎么改都救不了旧后端。**因此本次修复要求前后端同批构建发布**（编排方统一 `npm run build` + sidecar 打包）。这**不是**可延后的兼容项，而是**必须同批**。
   - **中间态风险（需编排方注意）**：若只发布新后端而未重建前端（或反之），会出现"后端队列化了、前端却不带 sid 回包"——依赖 §4-1 的退化路径，仍可工作（单窗口），但多窗口下旧前端无 sid 会退化到"最后活跃会话"，**多窗口仍可能串台**。**建议：前后端严格同批。**

2. **`done` 不再跟随 `error` —— 消费方审计结论（含残留）**
   - 全仓库**唯一**的 WS 前端消费点是 `InputArea.tsx` 的 `handleIncomingMessage`（`useWebSocket(WS_URL, handleIncomingMessage)`，`InputArea.tsx:303`）。其 `error` 分支（`:87–89`）**已经**清 `streaming`/`streamingSession`，故去掉 `done` 不产生"卡在生成中"。
   - **残留（低危，如实记录）**：`done` 分支里还有 `state.saveCurrentSession()`（`:33–35`）与 `state.setSessionRunning(finishedId,false)`（`:36`）。`error` 路径现在**不会**执行 `saveCurrentSession()`。影响评估：有 3 s 周期自动保存（`InputArea.tsx:337–342`）兜底；`setSessionRunning(false)` 由仍在发送的 `status running:false` 帧完成（已实测帧序列里 `type=status sid=s_err running=False` 存在）。**结论：可接受，未观察到 UI 卡死路径。**
   - **未覆盖**：除 `InputArea.tsx` 外的其它消费方 —— VSCode 扩展/绿色包是否另有独立 WS 客户端，我**未穷举搜索**（本包白名单不含那些目录，且未在 `desktop/src` 之外发现第二个 `useWebSocket` 调用点）。**若 T10 打包方知悉还有第二客户端，请一并核对它是否仅凭 `done` 判定回合结束。**

3. **2.8 的作用域比 A10 更宽（有意为之，请验证方知悉）**：A10 建议的构造是"让 agent 抛 `AgentError`"，而我把 `_drain_stream` 转发 `ResultMessage(is_error=True)` 得到的 `error` 帧**也**纳入"终态帧唯一"的判定（`ws.py:497–505`）。即：**任何** `error` 帧之后都不再有 `done`。这是把"一个回合只有一个终态帧"真正做实（否则从流内产生的 `error` 之后仍会跟一个 `done`，P1 §6-2 描述的正是这个形态）。**未实测**该分支（我的 A10 用例走的是 `except AgentError` 分支）。**若验证方要覆盖，可加一个"流首帧即 `ResultMessage(is_error=True)`"的桩用例。**

4. **`busy` 提示不做会话门控（有意的选择）**：`busy` 帧在 UI 上无条件 toast。理由：后端只在"**同一会话**正在流式"时拒绝，而用户刚刚是对该会话发起的提交；提示与用户动作强相关，且 toast 携带 sid 已在 `console.debug` 留痕。**若多窗口下认为需要抑制非本窗 toast，这是一处可调点（未调）。**

5. **单实例端口/实例的最新性**：本包**未起服务**，故不存在"旧实例跑旧代码"的偏斜；但**前端改动未构建**（§3-4），若验证方在既有 Tauri/绿色包上验证 UI，**看到的会是旧前端**。**请先由编排方统一构建。**

6. **A2 的计数口径**（同 §3-3）：我按"实质单一读者"判定为符合；若验收方按字面要求 `receive_json` 恰 1 处，**请裁定** —— 我未擅自改主循环读取函数。

7. **`ask_user` 帧新增字段对** **`StreamMessage`** **的影响**：`ask_user` 帧是**裸 dict** 发送（`ws.py:377`，不经 `StreamMessage` 校验），`schemas.py` 的 `StreamMessage` 未含 "busy" 亦然 —— 与 P2 的 `busy` 帧同一既有风格。故本次 `ask_user` 加 `session_id` **无需**动 `schemas.py`。**已实读确认 `StreamMessage`（`schemas.py:17–31`）无 `session_id` 之外的新需求**（`session_id` 字段本已存在，第 25 行）。

---

## 附：验证方复跑清单（建议）

| # | 命令 | 期望 |
|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.ws; print('ok')"` | `ok` |
| A2 | 见 §2.3（`receive_json`=0、`iter_json`=2，主循环 `ws.py:628` 为唯一读取点） | 实质单一读者 |
| A3 | 实读 `ws.py:1059–1064` | `else` + `Unhandled WS frame type=%s` |
| A4 | 实读 `ws.py:377–383` | 含 `"session_id": session_id` |
| A8 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | ≤16 failed（实测 16/168/1） |
| A9 | `cd desktop && npx tsc --noEmit` | 0 错误（实测 exit 0） |
| A10 | `.venv/Scripts/python.exe "<tmp>/p3_stub.py"` 的 `A10-error-turn` 段 | `error` 后无 `done`（实测帧序列 `['status','error','status','session_title']`） |
| A11 | 同上 `A11-normal-turn` 段 | 仍有 `done`（实测末帧 `done`） |
| A5/A6/A7 | 真端到端需您执行（见 §3-1）；桩测可复跑 `A5+A6+A7-ask` 段 | 后端协议层已实测通过 |