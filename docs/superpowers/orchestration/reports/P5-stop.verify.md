# P5 · 停止语义族（S-3 / S-4 / S-6）· 独立验证报告

## 结论：PASS

（三态判定：PASS / FAIL / BLOCKED。本报告以**推翻为目标**独立复跑，全部 12 条判据由验证方亲手复现；无一项因开发者自述而采信。附带 2 项「PASS 但带未决项 / 独立发现」，均不构成本包 FAIL。）

- 验证方：P5 独立验证方（未参与本包实现）
- 验证时刻：2026-10-25（本机）
- 分支：`remediation/2026-10-25`，HEAD = `f987496`（实测，见 §3.0）
- 白名单外无越界改动；无第二写者迹象；未修改任何被测代码；未 `git add/commit/checkout/stash/restore`；未 kill 任何进程；未读取/修改/import `session_runtime.py` 与 `tests/test_session_runtime.py`

---

## 1. 逐条判定表

| # | 判据（任务书 §3 字面） | 验证方判定 | 判别力已证 | 证据位置 |
|---|---|---|---|---|
| A1 | 导入打印 `ok` | **通过** | 静态（无判别力需求） | §3.1 |
| A2 | `__all__=True` 后连读 s1/s2 **两次都 True** | **通过** | ✅ 已证（M1 变红） | §3.2 / §4.1 |
| A3 | `request_stop('__all__')` 两个假 agent **都被尝试 kill** | **通过** | ✅ 已证（M2 变红） | §3.3 / §4.1 |
| A4 | `clear_stop_flag('s1')` 后 `'__all__'` **仍在** | **通过** | ✅ 已证（M3 变红） | §3.4 / §4.1 |
| A5 | `ws.py` stop 分支**要求 `session_id`**，无隐式目标 | **通过** | 静态（实读原文 + 旧版对照） | §3.5 |
| A6 | 两会话并行 → 广播停止 → **两个都停**，日志 **2 条** kill | **通过**（口径偏离见 §5-1） | ✅ 已证（真服务 A/B：旧逻辑只停 1 个） | §3.6 / §4.2 |
| A7 | 停止后再发新 prompt **能正常开始** | **通过** | ✅ 已证（旧逻辑并不失败，见 §4.2 说明） | §3.7 |
| A8 | 两会话并行，只停其中一个 → **只有它停** | **通过** | ✅ 语义性（旧逻辑此路径本就正确，见 §4.2） | §3.8 |
| A9 | `InputArea.tsx` `handleStop` **只有一条发送语句** | **通过** | ✅ 已证（改前 `send`×1 + `fetch`×1） | §3.9 |
| A10 | `pytest tests/ -q --tb=no` → **failed ≤ 16** | **通过**（failed = 16） | ✅ 与基线 17 条逐条比对：**无新增** | §3.10 |
| A11 | 跨包哨兵（静态）：`receive_json` **0 次**、`iter_json` **仅主循环一处**、`ask_user_response` 分支在且投递、`else` 兜底在且有日志 | **通过**（三项全成立） | ✅ 已证（两处文本突变各使判据变红） | §3.11 / §4.3 |
| A12 | 跨包哨兵（行为）：`ask_user` → 回答 → 流继续，日志 `response` 而非 `timed out` | **通过**（本验证方在**真服务**上端到端复现，强于开发者桩测） | ✅ 已证（有 `response`；`timed out`/`no waiting asker` 均 0） | §3.12 |

**总判定：PASS。** 12/12 条判据全部由验证方亲手复跑成立；构造类判据 A2/A3/A4/A11 及端到端 A6 均已完成变异/对照自测（判别力已证）。

---

## 2. 关键前提复核（编排方预核的独立复算）

### 2.1 git 状态（实测）

```
$ git log --oneline -3
f987496 fix(clarify): P3 澄清交互族 — 交互式提问 0/5 修复 + busy 帧前端（含 P1 转交的双终态帧）
2c2b107 fix(security): P8 /preview 敏感路径 deny-list — 补齐 SEC-2 遗留的「工程根之内」一半
628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败

$ git rev-parse --abbrev-ref HEAD
remediation/2026-10-25

$ git status --porcelain
 M desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe
 M desktop/src/components/InputArea.tsx
 M vscode-extension/your-agent-latest.vsix
 M your_agent/service/models_router.py
 M your_agent/service/ws.py
?? .vite/  ?? .vscode/  ?? .workbuddy/  ?? 01_AgentGrap/  ?? docs/superpowers/orchestration/
?? tests/test_session_runtime.py  ?? your_agent/service/session_runtime.py
?? (若干 ai-image-*.jpg/png、installer/*.exe、*.vsix)

$ git diff --numstat -- your_agent/service/models_router.py your_agent/service/ws.py desktop/src/components/InputArea.tsx
9	6	desktop/src/components/InputArea.tsx
94	13	your_agent/service/models_router.py
33	4	your_agent/service/ws.py
```

- HEAD = `f987496` ✔（与任务书 §0 一致）
- 白名单三文件中**只有**这三个被修改；其余未提交项为**他方预先存在**的二进制（`your-agent-sidecar.exe`、`your-agent-latest.vsix`）与**他方文件**（`session_runtime.py`、`tests/test_session_runtime.py`，未提交）→ **无第二写者迹象，无越界**。
- 我独立用 `git show f987496:<file>` 与工作区逐行 difflib 比对（不经 git 工作区读取路径，避免透明加密干扰）得到**逐行差异**，合计 **136 增 / 23 删**，与 `numstat`、与开发者报告 §4.3 **逐字吻合**（见 §3.13）。P8 的 `_is_preview_denied`/`_PREVIEW_*` 在 diff 中出现 **0 次**。

### 2.2 三文件指纹（**验证方实测**，供逐字节比对用）

| 文件 | 字节数 | sha256（前 16） | sha256（全） |
|---|---|---|---|
| `your_agent/service/models_router.py` | 32337 | `85d036805d803e18` | `85d036805d803e18a57470827e6dc1a394fd2f7070080735977c0e5a1f683577` |
| `your_agent/service/ws.py` | 58322 | `44e128827c4d2d22` | `44e128827c4d2d2251dbbe85b5540134145c44aaec980cc37aaa68aafb6f1e9a` |
| `desktop/src/components/InputArea.tsx` | 35379 | `f29086974771f302` | `f29086974771f302c6f9d1e2c7e2f022f6b8325fcbcb9a7ecd8876829e024091` |

- 三文件与编排方预核值**逐个吻合**（含 `InputArea.tsx` = 35379）。
- **关于开发者报告 §2.8 的 `InputArea.tsx bytes= 34348`**：验证方**独立重算 = 35379**，与编排方一致 ⇒ 开发者自报值**确为过期值/笔误**，且该文件 `utf-8` 解码正常、`node`/`tsc` 侧未受影响。**非内容差异**：同一时刻 `numstat`(9/6) 与开发者自报总计(136/23) 吻合、另两文件字节数吻合、工作区**无第二写者**。**结论：编排方定案成立。**

### 2.3 语法完整（验证方自跑）

```
$ .venv/Scripts/python.exe -m py_compile your_agent/service/models_router.py your_agent/service/ws.py
PY_COMPILE_OK
```

---

## 3. 原始回显（未加工 · 命令写全）

> 说明：Windows 控制台把 em-dash（—）等 UTF-8 多字节字符转码显示为 `??`/乱码；这是**控制台**现象，文件字节为合法 UTF-8（`utf-8` 解码成功、`py_compile` 通过）。凡涉及行号处，行号均为验证方**实读所得**，附实读文本。

### 3.1 A1 — 导入

```
$ .venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"; echo "EXIT=$?"
ok
EXIT=0
```
**A1 = 通过。**

### 3.2 A2 — `__all__` 非消费式（验证方自建最小桩，不复用开发者脚本）

```
=== A2 real ===
is_stop_requested('s1') -> True
is_stop_requested('s2') -> True
_stop_flags after -> {'__all__': True}
A2_REAL_PASS = True
```
两次调用**均 True**，且读后 `'__all__'` **仍在**字典（非消费式）。**A2 = 通过。**

### 3.3 A3 — `request_stop('__all__')` 遍历 kill（验证方自建假 agent）

```
=== A3 real ===
INFO your_agent.service.models_router: stop requested session=__all__
INFO your_agent.service.models_router: stop requested broadcast=__all__ active_agents=2
INFO your_agent.service.models_router: subprocess killed
INFO your_agent.service.models_router: stop broadcast session=__all__ target=s1 killed=True
INFO your_agent.service.models_router: subprocess killed
INFO your_agent.service.models_router: stop broadcast session=__all__ target=s2 killed=True
a1 killed count = 1  a2 killed count = 1
_stop_flags after broadcast -> {'s1': True, 's2': True}
A3_REAL_PASS = True
```
**2 条** `subprocess killed`、**2 条** `target=... killed=True`，两个假进程各被 `kill()` **恰一次**；且 `'__all__'` 在调用末尾**已被自清**（列表里只剩 per-session 标志）。**A3 = 通过。**

### 3.4 A4 — `clear_stop_flag` 不误清 `__all__`

```
=== A4 real ===
_stop_flags after clear_stop_flag('s1') -> {'__all__': True}
A4_REAL_PASS = True
```
`s1` 被清、`'__all__'` **仍在**。**A4 = 通过。**

### 3.5 A5 — `ws.py` stop 分支（**实读原文，行号与文本一致**）

```
1041:                 elif msg_type == "stop":
1042:                     # 2.5 (P5): the frame names its target *explicitly*. This
...（注释 12 行）...
1054:                     stop_sid = raw.get("session_id")
1055:                     if not stop_sid:
1056:                         logger.warning(
1057:                             "WS stop frame without session_id — ignored "
1058:                             "(P5: an explicit target is required)"
1059:                         )
1060:                         await websocket.send_json(
1061:                             StreamMessage(
1062:                                 type="error",
1063:                                 message="stop frame requires session_id",
1064:                             ).model_dump(exclude_none=True)
1065:                         )
1066:                     else:
1067:                         request_stop(stop_sid)
1068:                         # Wake a pending ask_user waiter right away ÷ the
1069:                         # stop flag alone would only be noticed on the next 1 s
1070:                         # poll, and the user expects the modal wait to end now.
1071:                         _wake_ask_waiters(stop_sid)
```
程序化复核（对 1041–1072 区间文本）：
```
A5 'if session_id:' (old implicit target) present: False
A5 'stop_sid = raw.get("session_id")' present: True
```
旧隐式目标 `if session_id: request_stop(session_id)` **已消失**（对照旧版见 §3.13）。**A5 = 通过。**

### 3.6 A6 — 端到端（**真服务**）：两会话并行 → 广播停止

真实 ASGI/真实 WebSocket/真实 `ws.py`，端口 **8147**，DB 指向**临时库**（`app.SessionManager` 在 import 后被指向 `%TEMP%\p5real_*\sessions.db`，`ensure_persistent_state`/`configure_logging` 置为 no-op/临时目录）。触发器为 **REST `POST /stop` body `{}`**（口径偏离见 §5-1）。

```
PORT 8147 free: True
SERVER started: True
"A6": {
  "rest": [200, "{\"status\":\"stop_requested\"}"],
  "killed_lines": ["INFO your_agent.service.models_router: subprocess killed",
                   "INFO your_agent.service.models_router: subprocess killed"],
  "broadcast_lines": ["INFO ...: stop broadcast session=__all__ target=s6a killed=True",
                      "INFO ...: stop broadcast session=__all__ target=s6b killed=True"],
  "a_reason_stop": 1, "a_success_false": 1,
  "b_reason_stop": 1, "b_success_false": 1, "b_success_true": 0
}
```
配合 kill 归因追踪（`[KILL]` 打印调用栈）：

```
==== NEW  sessions na nb ====
active before stop: ['na', 'nb']
[KILL] True  <- run_endpoint_function:352:return await dependant.call(**values) | stop_session_root:503:request_stop("__all__") | request_stop:165:killed = kill_agent_subprocess(_agent)
[KILL] True  <- run_endpoint_function:352:return await dependant.call(**values) | stop_session_root:503:request_stop("__all__") | request_stop:165:killed = kill_agent_subprocess(_agent)
REST /stop {} -> 200
_stop_flags right after: {}
...
    INFO your_agent.service.ws: WS sent done session=na
    INFO your_agent.service.models_router: set_active_agent=clear session=na
    INFO your_agent.service.ws: agent destroy session=na reason=stop
    INFO your_agent.service.ws: stream done session=na success=False
    INFO your_agent.service.ws: WS sent done session=nb
    INFO your_agent.service.models_router: set_active_agent=clear session=nb
    INFO your_agent.service.ws: agent destroy session=nb reason=stop
    INFO your_agent.service.ws: stream done session=nb success=False
```
**2 条 `subprocess killed`**、两条 `kill=True` 且**归因到广播停止分支**（`stop_session_root:503`）、两个会话均 `reason=stop` + `success=False`。**A6 判据成立 = 通过。**

### 3.7 A7 — 端到端（真服务）：停止后再发新 prompt

```
"A7": { "flags_after_broadcast": {}, "b_reason_stop": 0, "b_success_true": 1, "b_success_false": 0 }
```
广播停止后 `_stop_flags` **为空**（自清生效），新会话 s7b 整轮跑完 `success=True`、`reason=stop` 不出现 ⇒ **无 stale flag**。**A7 = 通过。**

补充（同一会话在其自身广播停止后重发 prompt，**真服务**·mid-turn 场景）：
```
midturn: live agents = ['mids']  flags = {}
REST /stop {} -> 200
"midturn_abort_frames": ["status","status","done"]
"midturn_reason_stop": ["INFO ...: agent destroy session=mids reason=stop"]
"midturn_success_false": ["INFO ...: stream done session=mids success=False"]
"midturn_kill_log": ["INFO ...: stop broadcast session=__all__ target=mids killed=True"]
"flags_after_abort": {},  "live_after_abort": []
flags before re-prompt: {}
"reprompt_frames": ["status","status","done"]
"reprompt_success_true": ["INFO ...: stream done session=mids success=True"]
"reprompt_success_false": [], "reprompt_reason_stop": [], "reprompt_busy": []
"flags_at_end": {}
```
同一会话被中途停掉后**重发 prompt 正常跑完**（`success=True`、无 `reason=stop`、无 `busy` 拒收）。**A7 加强项 = 通过。**

### 3.8 A8 — 端到端（真服务）：只停其中一个

```
"A8": { "rest": [200, "{\"status\":\"stop_requested\"}"],
        "a_reason_stop": 1, "a_success_false": 1,
        "b_reason_stop": 0, "b_success_true": 1, "b_success_false": 0 }
```
只有 s8a 停（`reason=stop`/`success=False`），s8b **跑完自然结束**（`success=True`）、`reason=stop` 不出现。**A8 = 通过。**

### 3.9 A9 — `handleStop` 静态（实读原文 + 程序化计数）

```
528:   const handleStop = useCallback(() => {
...（注释 8 行）...
537:     const sid = streamingSessionId || activeSessionId
538:     send({ type: 'stop', session_id: sid || '' })
539:     setStreaming(false)
540:     setStreamingSession(null)
541:     // Dismiss any open AskUser modal so the UI doesn't appear stuck
542:     useChatStore.getState().setAskUserData(null)
543:     askUserSessionId = null
544:   }, [send, setStreaming, setStreamingSession, activeSessionId, streamingSessionId])

A9 send( count = 1
A9 fetch( count = 0
A9 '/stop' literal count = 0
A9 API_BASE total uses in file = 4
```
**单条发送语句**（`send`×1、`fetch`×0）；全仓 `desktop/src` 内 `'/stop'` 字面量 **0 处**、`type: 'stop'` 仅 `InputArea.tsx:538` 一处；`API_BASE` 仍被其它 3 处调用（无未用导入）。**A9 = 通过。**

### 3.10 A10 — pytest（**只跑一次**）

跑前（验证方、只读）：见 §8。命令为任务书 §3 原文：

```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no
.F..FF.F..........FF................................F......F............ [ 34%]
...s.F...............................................F..F.......F....... [ 68%]
.................F.F....F.F.......................................       [100%]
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
16 failed, 193 passed, 1 skipped, 1 warning in 26.42s
```

与 `reports/pytest-baseline-failures.txt`（17 条）**逐条比对**（脚本用正则剥掉 pytest 的 `- AssertionError` 尾巴后做集合差）：

```
baseline count: 17  actual count: 16
NEW failures (in actual, NOT in baseline) = []
baseline entries now passing = ['tests/test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session']
```
- `failed = 16 ≤ 16` ⇒ 判据达标。
- **无新增失败**；基线 17 条中恰好只有 `test_websocket_prompt_new_session` 转通过（与任务书 §4-6 描述一致）。
- **副作用如实量化**：size 不变（3076096 B）但 **sha256 改变**、sessions 169→171、messages 2494→2497 ⇒ 该命令**确实写了用户真实库**（+2 会话 / +3 消息），与任务书 §4-5 自陈的设计缺陷一致，**非本包引入**。

**A10 = 通过。**

### 3.11 A11 — 跨包回归哨兵（静态 · 按任务书 §3 新措辞）

```
--- every socket-read idiom in ws.py ---
338:         # exactly ONE socket reader — the ``async for ... iter_json()`` in the
628:             async for raw in websocket.iter_json():

--- A11 predicate on the real file ---
{'receive_json': 0, 'iter_json_calls': 1, 'ask_user_response_branch': 1, 'put_nowait_raw': 1, 'unhandled_log': 1}
```

三项逐条成立：

| 项 | 实测 | 结论 |
|---|---|---|
| socket 读取点：`receive_json` **0 次**；`iter_json` **仅主循环 628 行一处调用**（338 行在注释内） | `receive_json: 0`、`iter_json_calls: 1`（另有 1 处注释，不构成读取点） | ✔ |
| 主循环 `ask_user_response` 分支 **仍存在且仍投递** | `elif msg_type == "ask_user_response":` 在 **1073** 行；投递 `_queue.put_nowait(raw)` 在 **1081** 行 | ✔ |
| 主循环 `else` 兜底 **仍存在且有日志** | `else:` 在 **1088** 行；`logger.warning("Unhandled WS frame type=%s", raw.get("type"))` 在 **1093** 行 | ✔ |

补充：全文件对 `receive_json|receive_text|receive_bytes|receive(|recv(|iter_text|iter_bytes` 的扫描**只命中上述 2 处**（1 注释 + 1 调用）⇒ 全局确为单一 socket 读者。**A11 = 通过。**

### 3.12 A12 — 跨包回归哨兵（行为 · **真服务端到端**）

在 §3.6 的同一真服务上，用一个会先回 `[QUESTIONS]` 的桩 Agent，真实驱动 `ws_chat` 主循环的 `ask_user_response` 路由：

```
"A12": {
  "frames": ["status", "ask_user", "status", "done"],
  "ask_user_response_log": ["INFO your_agent.service.ws: ASK_USER response: selected=['A']"],
  "timed_out_log": [],
  "no_asker_log": [],
  "done_log": ["INFO your_agent.service.ws: stream done session=s12 success=True"]
}
```
提问帧发出 → 回答经主循环投递回会话队列 → 日志 `ASK_USER response`（**非** `timed out`、**非** `no waiting asker`）→ 续流至 `done`。**A12 = 通过 —— 本验证方用真服务端到端复现，证据强度高于开发者报告 §2.10 的进程内桩测。**

### 3.13 差异对照（验证方 difflib，不经 git 工作区读取路径）

```
your_agent/service/models_router.py  old_lines= 621 new_lines= 702   added= 94 removed= 13
your_agent/service/ws.py             old_lines= 1101 new_lines= 1130  added= 33 removed= 4
desktop/src/components/InputArea.tsx old_lines= 779 new_lines= 782   added= 9 removed= 6
```
合计 **136 增 / 23 删**（与 numstat、开发者 §4.3 逐字一致）。差异**只落在**：
- `models_router.py`：`request_stop`（新增 `__all__` 分支）、`is_stop_requested`（`pop`→`get`）、`clear_stop_flag`（删 `__all__` 清理行 + docstring）。**无任何 P8 行。**
- `ws.py`：主循环 `elif msg_type == "stop"` 分支 + 942 行注释改写（`session_id = new_session_id`，**仅注释**）。主循环 `iter_json` / `ask_user_response` / `else` 三处**原文未动**。
- `InputArea.tsx`：仅 `handleStop`。

---

## 4. 判别力 / 变异自测（本检定纪律，必做）

针对 **P2-A5 事故**（`path=win.ini → 403` 修复前后同值、零判别力）的教训，对每条构造/端到端判据给出「修复前对照值」。

### 4.1 A2/A3/A4：**单锚点内存突变**（进程内替换，绝不落盘、绝不改仓库）

对被测源码做**字符串级单锚点替换后 `exec` 进独立模块对象**，在同一判据上重跑：

| 突变 | 锚点 | 修复前（突变后）实测 | 修复后实测 | 判据是否变红 |
|---|---|---|---|---|
| M1 | `_stop_flags.get("__all__", False)` → `.pop(...)` | `is_stop_requested('s1')=True`，`('s2')=**False**`，`_stop_flags={}` | `True / True`，`{'__all__': True}` | **是**（`M1_TURNS_RED = True`） |
| M2 | 关闭 `if session_id == "__all__":` 分支（回退到查键路径） | `a1 killed=0, a2 killed=0`，`_stop_flags={'__all__': True}`（**一个都没 kill**，正是 S-3） | `1 / 1`，`{'s1':True,'s2':True}` | **是**（`M2_TURNS_RED = True`） |
| M3 | 在 `clear_stop_flag` 内加回 `_stop_flags.pop("__all__", None)`（S-4 复现） | `_stop_flags after clear = {}`（`__all__` 被误清） | `{'__all__': True}` | **是**（`M3_TURNS_RED = True`） |

原始回显：
```
M1 is_stop_requested('s1') -> True ; ('s2') -> False ; flags -> {}
M1_TURNS_RED = True
M2 a1 killed = 0  a2 killed = 0  flags -> {'__all__': True}
M2_TURNS_RED = True
M3 _stop_flags after clear -> {}
M3_TURNS_RED = True
```
⇒ A2/A3/A4 **非空转标准**，判别力已证。

### 4.2 A6：**真服务**上的修复前/后 A/B（旧逻辑取自 `git show f987496:models_router.py`，**忠实转写**但共享同一模块可变状态，故为真 A/B）

> 旧版原文（验证方 `Read` 实读 `%TEMP%\p5verify\old_models_router.py`，即 `git show f987496:your_agent/service/models_router.py`，27171 B，sha256前16 `ddf8fa63c556bdb6`）：
> ```
> 122: def request_stop(session_id):
> 123:     _stop_flags[session_id] = True
> ...
> 132:     agent = _active_agents.get(session_id, None)
> 133:     if agent is None:
> 134:         return
> 153: def is_stop_requested(session_id):
> 154:     if _stop_flags.pop("__all__", False):
> 155:         return True
> 156:     return _stop_flags.pop(session_id, False)
> 183:     _stop_flags.pop(session_id, None)
> 184:     _stop_flags.pop("__all__", None)
> ```

同一真服务、同一探针（两会话并行 + `POST /stop {}`），仅换停止逻辑：

**修复后（工作区代码）**
```
[KILL] True <- ... stop_session_root:503:request_stop("__all__") | request_stop:165:kill_agent_subprocess(_agent)
[KILL] True <- ... stop_session_root:503:request_stop("__all__") | request_stop:165:kill_agent_subprocess(_agent)
_stop_flags right after: {}
active later: []
    ... agent destroy session=na reason=stop   / stream done session=na success=False
    ... agent destroy session=nb reason=stop   / stream done session=nb success=False
```
→ 2 个会话**都停**、**2 次 kill 归因到停止分支**。

**修复前（f987496 逻辑）**
```
active before stop: ['oa', 'ob']
REST /stop {} -> 200
_stop_flags right after: {'__all__': True}
_stop_flags later: {}
active later: ['oa']
[KILL] True <- app:796:await dependant.call(**solved_result.values) | ws_chat:1128:clear_active_agent() | clear_active_agent:237:kill_agent_subprocess(agent)
    INFO ...: stop requested session=__all__
    INFO your_agent.service.ws: WS sent done session=ob    / stream done session=ob success=False   (ob 停)
    INFO your_agent.service.ws: No [QUESTIONS] block ... for session oa — model worked directly
    INFO your_agent.service.ws: WS sent done session=oa    / stream done session=oa success=True    (oa 跑完)
```
→ **只停 1 个会话**（ob 独吞 `__all__`），**oa 整轮跑完**；停止路径 **0 次 kill**（唯一的 kill 来自**连接断开**时的 `ws_chat:1128 clear_active_agent()`，与停止无关）。**S-3 的两条病症（查不到键 ⇒ 不 kill；消费式 pop ⇒ 只停一个流）在真服务上被完整复现。**

⇒ A6 判据**修复前 ≠ 修复后**，判别力已证。
（A8 在旧逻辑下本就正确 —— 单会话停止路径无缺陷，故 A8 属「回归哨兵」而非「修复判据」，此项**无判别力需求**，如实标注；A7 同理：旧逻辑下 A7 也不会失败，故 A7 的判别力由 §4.1 的 M1/M3 + §7 的 §4.1 论证承担。）

### 4.3 A11：文本突变自测

| 突变 | 判据 | 突变后 | 是否变红 |
|---|---|---|---|
| 在 stop 分支后插一行 `await websocket.receive_json()`（再造一个读者） | `receive_json == 0` | `receive_json = 1` | **是** |
| 把 `elif msg_type == "ask_user_response":` 改名 | 分支存在 | `ask_user_response_branch = 0` | **是** |

原始回显：
```
mutated counts:  {'receive_json': 1, 'iter_json_calls': 1, 'ask_user_response_branch': 1, ...}
A11_TURNS_RED (second reader detected) = True
mutated2 counts: {'receive_json': 0, 'iter_json_calls': 1, 'ask_user_response_branch': 0, ...}
A11_TURNS_RED (branch removed) = True
```
⇒ A11 **非空转标准**，判别力已证。

---

## 5. 未覆盖 / 口径偏离（本节必须存在）

1. **A6 的触发器口径偏离（重要，但不构成 FAIL）**：任务书 A6 字面为「**点『全部停止』**」。验证方**独立核实：仓库内不存在该按钮** —— 对 `desktop/src` 全量扫描 `'/stop'` / `'全部停止'` / `stopAll` / `__all__` 命中 **0 处**（两种独立方法：ripgrep 与 python 逐行扫描，结果一致）；且改后 `handleStop` 只发带 `session_id` 的 WS 帧，而 P5·2.6 规定缺 `session_id` 的 WS stop 只回 `error` 帧（不触发广播）。⇒ **`__all__` 广播路径改后只经 `POST /stop` 且 `session_id` 为空/缺省可达**（`models_router.py:496-503` 实测）。验证方据此用 **REST `POST /stop` body `{}`** 触发同一广播代码路径，**判据未变且全部满足**（2 条 kill + 两会话 `reason=stop`/`success=False`）。**这是一处验收操作口径的偏离，已如实标注**；根本原因是任务书 §2.7 要求前端收敛为单通道、且未要求新增「全部停止」按钮 —— 属**任务书范围内的设计后果**，非开发者偏离。
2. **A6/A7/A8/A12 的桩面（诚实披露）**：为在**不碰用户真实库**的前提下跑真 ASGI/真 WebSocket/真 `ws.py`，验证方在 import 后替换了 4 处：`ws.Agent → FakeAgent`（不启真实 `claude.exe`）、`ws._auto_title → no-op`（避免自动标题打网络）、`app.SessionManager → 临时库`、`app.ensure_persistent_state/configure_logging → no-op/临时目录`。**其余全部为真实代码路径**（真 uvicorn、真 ASGI 栈、真 WebSocket、真主循环、真 `models_router` 停止语义、真 `_drain_stream`/`_send_ask_user_and_wait`/`ask_user_response` 路由）。桩面已在此列明；`_active_agents`/`_stop_flags` 均为真实模块状态。
3. **未跑 `npm run build`**（用户指令 + 任务书 §0 明令）。因此 `InputArea.tsx` 的改动**未进入 `desktop/dist`**，UI 层（真实浏览器点击）**未自验**；验证方亦**未跑** `npx tsc --noEmit`（本包不属其职责范围）。A9 结论为**静态**（实读原文 + 计数），属任务书 §3 对 A9 的字面要求（「静态检查」）。
4. **未读取/修改/删除/import** `your_agent/service/session_runtime.py` 与 `tests/test_session_runtime.py`。A10 的 `pytest tests/` **收集阶段必然 import 后者**（任务书 §4-7 与用户指令都点明这是**命令与该文件禁令的结构性冲突**），验证方照跑任务书原文命令，**未对该文件做任何定向操作**（未读、未改、未删、未单独调用）。
5. **未做**：跨窗口多连接的真实多客户端并发停止（本包验收未要求；仅单连接内多会话并行）。

---

## 6. 验证方独立发现

1. **`ws.py:1128 clear_active_agent()` 在任一 WS 连接断开时清空并 kill「全部」agent**（不只本连接的）。实读原文：
   ```
   1119:             agents.clear()
   1120:             agent_models.clear()
   1121:             agent_creds.clear()
   1122:             # F-3: ...
   1126:             # On a connection teardown we want exactly this function's
   1127:             # semantics: kill every agent and empty the table.
   1128:             clear_active_agent()
   ```
   在 §4.2 的旧逻辑 A/B 中**实测**：连接断开 → `[KILL] True <- ws_chat:1128:clear_active_agent()`。⚠️ 后果：**多窗口（P1 场景）下，任一窗口关闭会 kill 掉其它窗口正在跑的 agent**。**是否属本包范围：否** —— 该行为**预先存在**（本次 diff 未触及该区域），且注释显示是**刻意**设计。列此仅为风险提示，**不影响 P5 判定**。
2. **广播停止会给「已注册但空闲」的会话留下 per-session 标志 + 保留其被 kill 的注册项**（即开发者 §4.1 第二条）。真服务实测：某会话第 1 轮**成功跑完**（agent 仍留在 `_active_agents`）后广播 → `_stop_flags = {'idle1': True}`、`killed=True`；随后**重发 prompt 正常跑完**（`success=True`、无 `reason=stop`），`clear_stop_flag` 把滞留标志清掉。**结论：如开发者所述无功能副作用**（见 §7），但存在 (a) 空闲会话被记「已停止」、(b) 被 kill 的空闲 agent 仍留在 `_active_agents` 直到该会话下次 prompt 重建 —— 属**轻微注册表残留**，非功能缺陷。**是否属本包范围：否**（既有机制）。
3. **`error` 帧携带无关字段 `multi_select: false`**：P5·2.6 新增的容错帧实测为
   `{"type":"error","message":"stop frame requires session_id","multi_select":false}`（`schemas.py:31` 的 `multi_select: bool = False` 是 Pydantic 默认值，`exclude_none=True` 不会剔除 `False`）。**预先存在**（同文件 651 行的「Prompt too large」错误帧同形），**非本包引入**，仅外观。**是否属本包范围：否。**
4. **A10 的非密封性再次实测确认**（+2 会话/+3 消息写入用户真实库），与任务书 §4-5 一致 ⇒ 属**任务包设计缺陷**，本轮不修。

---

## 7. 对开发者 §4.1「清理时机」论证的独立评审结论

**开发者的结论**：`"__all__"` 由 `request_stop("__all__")` 自己在**同一次调用末尾**清除（置位 → 扇出 per-session → 逐个 kill → 立即 `pop("__all__")`）；停止靠 per-session 标志兜住。

**验证方的独立评审：该语义成立，无（功能级）缝隙。** 依据如下——

1. **原子性论证成立**：验证方**程序化实测** `request_stop` 函数体（`models_router.py:122–207`）内 **`await` / `async` / `yield` 出现 0 次**：
   ```
   --- request_stop body lines 122-207 ---
   await/async/yield lines inside request_stop: []
   contains ensure_future: ['asyncio.ensure_future(_agent._client.disconnect())',
                            'asyncio.ensure_future(agent._client.disconnect())']
   ```
   两个 `ensure_future` 只**调度**协程、**不让出**事件循环；`kill_agent_subprocess` 全同步（`process.kill()` 不驱动事件循环，无重入）。⇒ 在单线程事件循环上，**置位与清除之间不存在任何可以让「新流开始」的让出点**。开发者论证**成立**。
2. **无需靠 `clear_stop_flag` 清**（那正是 S-4）—— 已由 A4 与 M3 佐证。
3. **per-session 扇出承担了实际停止**：A3/A6 证明广播结束后 `'__all__'` 已不在字典，而两个被停会话各自 `reason=stop`；§3.7 的同会话 mid-turn 重发证明 per-session 标志被消费后不再毒化下一轮。
4. **第二条残留路径实测无害**（见 §6-2）：空闲会话的滞留标志在下次 prompt 的 `clear_stop_flag`（`ws.py:670`）处被清，重发 prompt `success=True`。
5. **本验证方补充认领的一处「口径缝隙」（非功能缺陷，标注为未决项）**：
   - 广播的**作用域是「当下在 `_active_agents` 里的会话」**。若某会话尚未构造 agent（例如 prompt 刚进入主循环、`set_active_agent` 尚未执行），它**不会**收到 per-session 标志 —— 但它的 agent 也**未被 kill**，且该会话此后仍能正常起流（不会被误判为停止）。**即：漏扇出 ⇒ 不停，而非 ⇒ 误停**，属**安全方向**的漏网，且与「停止只作用于已开始/已注册的流」的语义一致。
   - 该点在**单连接真实服务**上由 §3.7（新会话）与 §3.7 加强项（同会话）覆盖；**跨连接窗口未覆盖**（见 §5-5）。
6. **结论**：**开发者 §4.1 的语义无缝隙，PASS；仅保留「广播作用域=当下活跃会话」这一既有语义边界作为已披露前提**（不构成 FAIL，不需整改）。

---

## 8. 验证方实测的三文件指纹 + 真实库只读指纹 + 端口与进程声明

### 8.1 三文件（验证方实测，供编排方提交前逐字节比对）

```
your_agent/service/models_router.py             32337 B  85d036805d803e18  85d036805d803e18a57470827e6dc1a394fd2f7070080735977c0e5a1f683577
your_agent/service/ws.py                        58322 B  44e128827c4d2d22  44e128827c4d2d2251dbbe85b5540134145c44aaec980cc37aaa68aafb6f1e9a
desktop/src/components/InputArea.tsx            35379 B  f29086974771f302  f29086974771f302c6f9d1e2c7e2f022f6b8325fcbcb9a7ecd8876829e024091
```
（三次独立取指：验证开始、A10 之后、报告定稿前 —— **全部一致**。）

### 8.2 用户真实库（`<工程根>/.your_agent/sessions.db`）只读指纹

只读方式：`open(path,'rb')` 计算 size+sha256；行数用 `sqlite3.connect("file:...?mode=ro", uri=True)`。**全程未用任何写连接、未用 `sqlite3` CLI。**

| 时刻 | size | sha256 | sessions | messages |
|---|---|---|---|---|
| **A10 跑前** | 3076096 | `271c2d07f16c37112bc8b78e877b778897b444a7668fc3b5a845f87ff0198c05` | 169 | 2494 |
| **A10 跑后** | 3076096 | `49f1b8163b07f119634988d1ba04f69c4db5a8d8bf496149c2250703d4336416` | 171 | 2497 |

- **量化写入**：size 不变、sha256 **改变**、`+2 会话 / +3 消息` ⇒ 该 pytest 命令**确实写入了用户真实库**（原因：`app.py:88` 把 `db_path` 写死、无环境变量可覆盖；`tests/test_service.py` 经 `TestClient(app)` 触发 lifespan）。**这是任务书 §4-5 自陈的、编排方任务包的既有设计缺陷，非本包引入；本包范围外，验证方未做任何回滚/修复**（回滚用户数据本身是危险动作）。
- **验证方的 A6/A7/A8/A12 真服务全部使用临时库**（`%TEMP%\p5real_*`、`%TEMP%\p5res*`，实测生成的临时库 45056 B 且位于系统临时目录），**未触碰真实库**。证据：把探针用过的全部 test-id（`s6a,s6b,s7a,s7b,s8a,s8b,s12,s6oa,s6ob,s8oa,s8ob,na,nb,oa,ob,idle1,same1,post2,p1s,p3s,mids`）拿去真实库**只读查询**：
  ```
  test-ids matching rows in the REAL DB: 0
  ```

### 8.3 端口 / 进程声明

- 验证方起的服务端口：**8147**（任务书指定的空闲端口），**仅监听 `127.0.0.1`**，`PORT 8147 free: True` 起服前实测。
- 服务以 **同进程内的 `uvicorn.Server`** 启动，收尾用 `server.should_exit = True` 让**自己**的服务优雅退出，**未使用任何 `taskkill`/`kill`/杀进程操作**。
- 验证方**未 kill 任何进程**：未触碰 8000 端口、未触碰任何 uvicorn/Tauri/AgentGrap 进程、未触碰他方写者。
- 验证方**未修改任何被测代码**：全部突变均为**进程内字符串替换 + `exec`**（或在内存中替换函数引用），**未落盘、未改仓库、未 `git add/commit/checkout/stash/restore`**。所有临时脚本与临时库均写于系统临时目录 `%TEMP%\p5verify\`、`%TEMP%\p5real_*\`、`%TEMP%\p5res*\`（仓库外）。
- 验证方**未跑** `npm run build`、**未跑** `build_all.py`；**未打印** `.claude/settings.json` / `.env` / `.your_agent/sessions.db` 正文（仅输出 size+sha256+行数；真服务日志中出现的 `api_key=None` 为桩配置，未含凭证）。

---

## 9. 一句话总结（给编排方）

**PASS。** 12/12 条判据由独立验证方亲手复跑成立；A2/A3/A4/A11 及 A6 均完成变异/真服务 A-B 对照（判别力已证，非空转）；A6/A7/A8/A12 在**真 ASGI/真 WebSocket/真 `ws.py` 路径**上复现（真服务未写用户库，test-id 命中 0）；A10 `failed=16 ≤ 16` 且**无新增失败**（唯一写入 +2 会话/+3 消息，属任务包既有设计缺陷）。两处如实标注：**A6 触发口径偏离**（仓库无「全部停止」按钮，改用 REST `POST /stop` 空 `session_id`，判据未变）与**桩面披露**；另有 4 项本包范围外的独立发现（连接断开全局 kill/空闲注册项残留/`multi_select` 冗余字段/pytest 非密封）。开发者报告 §2.8 的 `InputArea.tsx bytes=34348` 经验证方独立重算确认**为过期值**（实测 35379），与编排方定案一致。