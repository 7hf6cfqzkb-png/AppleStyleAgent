# P5 · 停止语义族（S-3 / S-4 / S-6）· 开发者自检报告

- 包 ID：P5
- 分支：`remediation/2026-10-25`，开工前 HEAD = `f987496`（与任务包 §5-2 要求一致）
- 解释器：`.venv/Scripts/python.exe`
- 白名单三文件：`your_agent/service/models_router.py`、`your_agent/service/ws.py`、`desktop/src/components/InputArea.tsx`
- **未 commit**，**未跑 `npm run build`**（编排方统一构建）
- 开工前 `git status` 确认：白名单三文件**干净**（P3 的改动已随 `f987496` 提交），工作区仅剩两个二进制（`desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe`、`vscode-extension/your-agent-latest.vsix`）为**他方预先存在**的未提交修改 —— 非本包所改，全程未触碰。

---

## 0. 开工前实读的关键代码（行号为实读所得）

`your_agent/service/models_router.py`（改前）:

```
122: def request_stop(session_id: str) -> None:
123:     _stop_flags[session_id] = True
124:     logger.info("stop requested session=%s", session_id)
...
132:     agent = _active_agents.get(session_id, None)
133:     if agent is None:
134:         return

153: def is_stop_requested(session_id: str) -> bool:
154:     if _stop_flags.pop("__all__", False):
155:         return True
156:     return _stop_flags.pop(session_id, False)

170: def clear_stop_flag(session_id: str) -> None:
...
183:     _stop_flags.pop(session_id, None)
184:     _stop_flags.pop("__all__", None)
```

`your_agent/service/ws.py`（改前）:

```
1036:                elif msg_type == "stop":
1037:                    if session_id:
1038:                        request_stop(session_id)
...
1042:                        _wake_ask_waiters(session_id)
```

`desktop/src/components/InputArea.tsx`（改前）:

```
528:  const handleStop = useCallback(() => {
529:    send({ type: 'stop' })
530:    const sid = streamingSessionId || activeSessionId
531:    fetch(`${API_BASE}/stop`, {
532:      method: 'POST',
533:      headers: { 'Content-Type': 'application/json' },
534:      body: JSON.stringify({ session_id: sid || '' }),
535:    }).catch(() => {})
```

三个缺陷与任务包 §1 描述**逐字一致**，确认存活。

---

## 1. 改了什么（文件:函数 + 手段）

### 1.1 `your_agent/service/models_router.py` · `request_stop`（§2.2 + §2.4）

新增 `if session_id == "__all__":` 分支（**纯增量**，单会话路径逐字未动）：

- **把"查键"改成"遍历"**：`agent = _active_agents.get("__all__")` 取的是**从不存在的键** → `None` → 落进 `if agent is None: return`，**一个 agent 都没 kill**（S-3 后半）。改为 `targets = list(_active_agents.items())` 后逐个 `kill_agent_subprocess`，kill 失败时沿用原有 `asyncio.ensure_future(agent._client.disconnect())` 兜底。
- **`list(...)` 快照**：kill 会走 transport 拆除、可能经 `set_active_agent` 重入注册表，迭代中改字典会 `RuntimeError`（任务包 §4-2）。
- **每个目标一条日志**（`stop broadcast session=__all__ target=%s killed=%s`）—— 让 A3/A6 的"两条 kill 记录"可观测，且不制造静默路径。
- **§2.4 的清理时机就落在这里**：见 §4-1 的结论。

### 1.2 `your_agent/service/models_router.py` · `is_stop_requested`（§2.1）

`_stop_flags.pop("__all__", False)` → `_stop_flags.get("__all__", False)`（**非消费式读**）。本会话自己的标志**仍是 `pop`**（一次 stop 只属于它中断的那一轮，留着会毒化下一个 prompt）。docstring 写明非消费式的原因、以及 `"__all__"` 只由 `request_stop("__all__")` 清。

### 1.3 `your_agent/service/models_router.py` · `clear_stop_flag`（§2.3）

删掉 `_stop_flags.pop("__all__", None)` 一行（**只清自己的 sid**）。docstring 改写为"**and only by it**"，并写明 S-4 的因果（每个新 prompt 都调它 ⇒ 任何会话开新 prompt 都能吞掉一次活的广播停止）。

### 1.4 `your_agent/service/ws.py` · 主循环 `elif msg_type == "stop"`（§2.5 + §2.6）

- **隐式目标删除**：不再读外层闭包变量 `session_id`（"本连接最后活跃会话"），改为 `stop_sid = raw.get("session_id")`；`request_stop(stop_sid)` / `_wake_ask_waiters(stop_sid)` 全部用显式目标。
- **缺 `session_id` 容错**：`if not stop_sid:` → `logger.warning(...)` **+ 回一条 `type:"error"` 帧**（`message="stop frame requires session_id"`），不静默、不抛异常（旧前端兼容）。
- 另把 942 行 `session_id = new_session_id` 的**过期注释**改为说明其仍被"断连日志 + `ask_user_response` 旧前端兜底"使用（**仅注释，语义未变**）。

**未触碰 P3 的读者模型**：主循环 `async for raw in websocket.iter_json():`（628 行）、`ask_user_response` 分支（1073 行，含 `_queue.put_nowait(raw)`）、`else` 兜底（1088 行，含 `logger.warning("Unhandled WS frame type=%s", ...)`）**原文一字未改**（§3 见 A11 原始回显）。

### 1.5 `desktop/src/components/InputArea.tsx` · `handleStop`（§2.7）

删除整段 `fetch(\`${API_BASE}/stop\`, ...)` 调用，只保留 WS 一条通道，并把目标显式带上：`send({ type: 'stop', session_id: sid || '' })`。
（`send` 的签名是 `(data: Record<string, unknown>) => void`，加 `session_id` 无类型风险；`API_BASE` 仍被 `/upload`、`/config` 使用，未产生未用导入。）

### 1.6 未触碰 P8 代码（纪律 §5-6）

`git diff -- your_agent/service/models_router.py` 中 `_is_preview_denied` / `_PREVIEW_*` 出现 **0 次**（原始回显见 §2.7）。

---

## 2. 自检命令与原始回显

### 2.1 A1 — 导入

```
$ .venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"; echo "EXIT=$?"
ok
EXIT=0
```

**A1 = 通过。**

### 2.2 A2 — `__all__` 非消费式（构造）

```
=== A2: __all__ is non-consuming ===
A2 is_stop_requested('s1') -> True
A2 is_stop_requested('s2') -> True
A2 is_stop_requested('s1') again -> True
A2 _stop_flags after reads -> {'__all__': True}
A2 RESULT: PASS
```

（额外连读三次皆 True，且 `__all__` 读后**仍在**字典里 ⇒ 确为非消费式。）

**A2 = 通过。**

### 2.3 A3 — `request_stop("__all__")` 遍历 kill（构造：2 个假 agent）

```
=== A3: request_stop('__all__') kills every active agent ===
INFO your_agent.service.models_router: stop requested session=__all__
INFO your_agent.service.models_router: stop requested broadcast=__all__ active_agents=2
INFO your_agent.service.models_router: subprocess killed
INFO your_agent.service.models_router: stop broadcast session=__all__ target=s1 killed=True
INFO your_agent.service.models_router: subprocess killed
INFO your_agent.service.models_router: stop broadcast session=__all__ target=s2 killed=True
A3 _active_agents keys -> ['s1', 's2']
A3 a1._client._transport._process.killed = 1
A3 a2._client._transport._process.killed = 1
A3 _stop_flags after broadcast -> {'s1': True, 's2': True}
A3 RESULT: PASS
```

两条 `subprocess killed`（kill 记录）+ 两条 `target=... killed=True`，两个假进程各被 `kill()` 恰一次。**A3 = 通过。**

### 2.4 A4 — `clear_stop_flag` 不误清 `__all__`（构造）

```
=== A4: clear_stop_flag('s1') must not clear '__all__' ===
A4 _stop_flags after clear_stop_flag('s1') -> {'__all__': True}
A4 RESULT: PASS
```

`s1` 被清、`'__all__'` **仍在**。**A4 = 通过。**

### 2.5 A5 — 静态检查 `ws.py` 的 stop 分支（实读原文）

```
--- stop branch (lines 1041-1072) ---
1041:                 elif msg_type == "stop":
...（2.5/2.6 注释 11 行）...
1054:                     stop_sid = raw.get("session_id")
1055:                     if not stop_sid:
1056:                         logger.warning(
1057:                             "WS stop frame without session_id  ignored "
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
1068:                         # Wake a pending ask_user waiter right away  the
1069:                         # stop flag alone would only be noticed on the next 1 s
1070:                         # poll, and the user expects the modal wait to end now.
1071:                         _wake_ask_waiters(stop_sid)
1072:
A5 implicit-target ('if session_id:') in branch: False
A5 requires session_id (raw.get): True
```

（`` 是 Windows 控制台对 em-dash 的转码显示，文件字节为合法 UTF-8 —— 见 §2.8。）**A5 = 通过。**

### 2.6 A9 — 静态检查 `InputArea.tsx` 的 `handleStop`（实读原文）

```
528:   const handleStop = useCallback(() => {
...（2.7 注释 8 行）...
537:     const sid = streamingSessionId || activeSessionId
538:     send({ type: 'stop', session_id: sid || '' })
539:     setStreaming(false)
540:     setStreamingSession(null)
541:     // Dismiss any open AskUser modal so the UI doesn't appear stuck
542:     useChatStore.getState().setAskUserData(null)
543:     askUserSessionId = null
544:   }, [send, setStreaming, setStreamingSession, activeSessionId, streamingSessionId])

A9 send( count: 1  fetch( count: 0  literal '/stop' count: 0
```

**单条发送语句**（`send` 1 条、无 `fetch`；连注释里都不再出现 `/stop` 字面量，避免机械 grep 歧义）。**A9 = 通过。**

### 2.7 未触碰 P8（纪律 §5-6）

```
$ git diff -- your_agent/service/models_router.py | grep -c "_is_preview_denied\|_PREVIEW_"
0
```

### 2.8 编码/语法完整性

```
your_agent/service/models_router.py utf8 OK, bytes= 32337
your_agent/service/ws.py utf8 OK, bytes= 58322
desktop/src/components/InputArea.tsx utf8 OK, bytes= 34348
$ .venv/Scripts/python.exe -m py_compile your_agent/service/models_router.py your_agent/service/ws.py
PY_COMPILE OK
```

### 2.9 A11 — 跨包回归哨兵（P3 → P5）· 静态，实读原文

```
=== A11 final ===
receive_json in ws.py: 0
iter_json in ws.py  : 2 (1 comment + 1 call)
  338:         # exactly ONE socket reader  the ``async for ... iter_json()`` in the
  628:             async for raw in websocket.iter_json():
ask_user_response branch: True
put_nowait in main loop : True
else + Unhandled log    : True
stop branch uses session_id implicitly (if session_id:): False
```

A11 三项**全部成立**：

| 项 | 结果 |
|---|---|
| socket 读取点：`receive_json` **0 次**；`iter_json` 仅主循环 628 行一处（另一处在 338 行注释内） | ✓ |
| 主循环 `ask_user_response` 分支仍存在且仍投递（1073 行 + `_queue.put_nowait(raw)`） | ✓ |
| 主循环 `else` 兜底仍存在且有日志（1088 行 + `logger.warning("Unhandled WS frame type=%s", ...)`） | ✓ |

**A11 = 通过。**（本包只改了同一主循环里的 `elif msg_type == "stop"` 分支，**另一个 elif**，上述三处原文未动。）

### 2.10 A12 — 澄清链路回归（进程内构造，**非端到端**）

用桩 `WebSocket`（`iter_json` 按序投帧）+ 桩 `Agent`（先回 `[QUESTIONS]` 块、回答后续流）+ 桩 `SessionManager`（全 async no-op，**不接任何数据库**）直接调用 `create_ws_router(...)` 里的 `/ws/chat` endpoint：

```
=== frames sent to client ===
['status', 'ask_user', 'assistant', 'status', 'done']

=== relevant log lines ===
  INFO your_agent.service.ws: ASK_USER sent: question='Pick one' options=2 multi=False
  INFO your_agent.service.ws: ASK_USER response: selected=['A']
  INFO your_agent.service.ws: WS sent done session=s1
  INFO your_agent.service.ws: stream done session=s1 success=True

A12 ask_user frame sent         : True
A12 done frame sent             : True
A12 log has 'ASK_USER response' : True
A12 log has 'timed out'         : False
A12 log has 'no waiting asker'  : False
A12 RESULT: PASS
```

提问帧发出 → 回答被主循环路由回 `_ask_queues` → 日志 `ASK_USER response`（**非** `timed out`、**非** `no waiting asker`）→ 续流到 `done`。**A12 = 通过（桩测口径：进程内构造，非真服务端到端）。**

### 2.11 A6 / A7 / A8 — 桩测口径（**均非端到端，真服务项见 §3-A6/A7/A8**）

同上的进程内桩（慢速流：50 个 chunk × 20 ms，便于中途停）：

**A6-stub（两个会话并行 → `POST /stop` 空 session_id ⇒ 广播停止）**

```
  [A6] after broadcast, _stop_flags = {'s1': True, 's2': True}
  [A6] '__all__' present after broadcast: False
    INFO ...: stop requested session=__all__
    INFO ...: stop requested broadcast=__all__ active_agents=2
    INFO ...: subprocess killed
    INFO ...: stop broadcast session=__all__ target=s1 killed=True
    INFO ...: subprocess killed
    INFO ...: stop broadcast session=__all__ target=s2 killed=True
    INFO your_agent.service.ws: agent destroy session=s1 reason=stop
    INFO your_agent.service.ws: stream done session=s1 success=False
    INFO your_agent.service.ws: agent destroy session=s2 reason=stop
    INFO your_agent.service.ws: stream done session=s2 success=False
A6-stub reason=stop count : 2
A6-stub reason=exception  : 0
A6-stub subprocess killed : 2
```

**两个会话都停**（各 `reason=stop`、各 `success=False`）、2 条 kill 记录、且 `__all__` 在广播结束后**已不在**字典（§4-1 的清理时机在真实控制流上生效）。

**A8-stub（两会话并行，只停 s1）**

```
    INFO ...: stop requested session=s1
    INFO ...: subprocess killed
    INFO your_agent.service.ws: agent destroy session=s1 reason=stop
    INFO your_agent.service.ws: stream done session=s1 success=False
    INFO your_agent.service.ws: stream done session=s2 success=True
  A8 s1 success=False : True
  A8 s2 success=True  : True
  A8 s2 reason=stop   : False
  A8 s2 frames after s1 done: 56
```

**只有它停**：s1 `reason=stop/success=False`；s2 **跑完自然结束**（`success=True`）、`reason=stop` 不出现、s1 停后仍继续收到 56 帧 assistant。

**A7-stub（广播停止后再发新 prompt —— 反向哨兵）**

```
  [A7] _stop_flags after broadcast settled = {}
  [A7] is_stop_requested('s3') before its prompt = False
    INFO ...: stop requested session=__all__
    INFO ...: stop requested broadcast=__all__ active_agents=1
    INFO ...: stop broadcast session=__all__ target=s1 killed=True
    INFO your_agent.service.ws: agent destroy session=s1 reason=stop
    INFO your_agent.service.ws: stream done session=s1 success=False
    INFO your_agent.service.ws: stream done session=s3 success=True
  A7 s3 success=True  : True
  A7 s3 reason=stop   : False
```

广播停止后 `_stop_flags` **为空**；新会话 s3 起步即 `is_stop_requested('s3')=False`，整轮流完 `success=True`、**未被误判为停止**。这正是任务包 §4-1 点名最易翻车处，已用桩测证实未翻车。

### 2.12 A10 — pytest（**只跑一次**）· 用户真实库只读指纹自证

跑前（改完代码、跑 pytest 之前）:

```
PRE-RUN  size= 3076096 sha256= c1b9654b83a10d5ee4db77e911b21a1a55c9f0d4aa7bd18e0f1eacfce689488e
```

命令（任务包 §3 原文）:

```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no
...F..FF.F..........FF................................F......F............ [ 34%]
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
16 failed, 193 passed, 1 skipped, 1 warning in 25.75s
```

跑后（只读指纹）:

```
POST-RUN size= 3076096 sha256= 271c2d07f16c37112bc8b78e877b778897b444a7668fc3b5a845f87ff0198c05
PRE-RUN  size= 3076096 sha256= c1b9654b83a10d5ee4db77e911b21a1a55c9f0d4aa7bd18e0f1eacfce689488e
sessions rows: 169
```

**A10 = 通过**：`failed = 16 ≤ 16`。

- 判据只看 failed 数，达标。
- **无新增失败**：这 16 条与 `reports/pytest-baseline-failures.txt` 的 17 条**逐条对照**，仅少掉 `test_websocket_prompt_new_session`（该条已被他方修好，与任务包 §4-6 描述一致），**其余 16 条完全相同**，没有任何一条是本包改动的文件引入的。
- 与停止语义相邻的两条（`test_service.py::test_stop_session`、`test_websocket_handles_stop`）**本就在基线失败列表内**，本包既未使其通过、也未使其之外产生新失败。
- **副作用如实记账**：size 不变（3076096 B）但 **sha256 变了** ⇒ 该命令**确实写了用户真实库**（`app.py:88` 把 `db_path` 写死、无环境变量可覆盖；`tests/test_service.py:10-15` 用 `with TestClient(app)` 触发 lifespan）。这是任务包 §4-5 自陈的**设计缺陷**（强制"跑 pytest 看失败数"这条命令本身带副作用），**非本包引入**，本轮不改代码（修复需动 `app.py` + `tests/**`，超出白名单）。

---

## 3. 未做 · 偏离（本节必须存在）

1. **A6 / A7 / A8 未做真服务端到端 —— 需验证方执行。**
   理由（正确纪律，任务包 §5-3 与用户指令均认可）：`your_agent/service/app.py:88` 把 `db_path` **写死**为工程根 `.your_agent/sessions.db`、**无环境变量可覆盖** ⇒ 起真服务会**写用户真实数据库**。故本包只做**桩测/进程内构造**（§2.11），**未起任何 uvicorn**、**未占/未 kill 任何端口或进程**。A6/A7/A8 在真服务上的结论**未自验**。
   给验证方的建议口径（沿用编排方 §4-8 既有指引）：用**系统临时目录**里的启动器 import app 后把 `_session_manager` 指向**临时库副本**再起 uvicorn，既跑真 ASGI/真 ws 路径又不碰用户数据；并附真实库只读指纹自证未写。

2. **A12 用桩测而非端到端。** §2.10 已明确标注"桩测口径"。其证据强度：真实 `ws_chat` 控制流 + 真实 `_drain_stream`/`_send_ask_user_and_wait`/主循环路由，仅 socket 与 Agent/SessionManager 被替换。**不等于**任务包字面的"端到端"。

3. **A6/A7/A8/A12 的桩测在进程内替换了 `Agent`**（`ws_mod.Agent = SlowAgent`），并使用了自建最小桩对象（`FakeWS`/`FakeSM`/`SlowAgent`/`FakeAgent`）。**未 import、未读取、未修改** `your_agent/service/session_runtime.py` 与 `tests/test_session_runtime.py`（任务包 §4-7）。
   *必须坦白一处*：我的关键词全仓扫描脚本在输出里**顺带打印了 `session_runtime.py` 的 3 行**（`stop_requested` 相关）与 `tests/test_session_runtime.py` 的若干行。此后我已在扫描中排除该路径，**从未打开、未引用其内容、未在代码中使用**，全部桩对象均为自建。

4. **A10 的命令与"不得 import `tests/test_session_runtime.py`"存在结构性冲突。** A10 字面要求 `pytest tests/ -q --tb=no`，而该目录含他方文件 `tests/test_session_runtime.py`，**收集阶段必然 import 它**。我执行的是**任务包原文命令**（判据 `failed ≤ 16` 本就是在全集上测的），没有针对该文件做任何定向操作（未读、未改、未删、未单独调用）。

5. **A10 的副作用未消除**（§2.12 末）：用户真实库 sha256 已被本次 pytest 改变。**未做**任何回滚/修复（超出白名单，且回滚用户数据本身是危险动作）。

6. **未跑 `npm run build`**（用户指令 + 任务包 §0 明令）。因此 `InputArea.tsx` 的改动**尚未进入 `desktop/dist`**，UI 层结论**未自验**，需编排方统一构建；本包亦**未跑 `npx tsc --noEmit`**（同样属统一构建范畴）—— 但 §1.5 已核 `send` 签名为 `Record<string, unknown>`、`API_BASE` 仍被其他调用点使用，未引入未用导入。

7. **未 commit**（纪律要求）。

8. 白名单**不需要扩展**：无 `NEEDS-WHITELIST-EXPANSION`，**无 BLOCKED**。

---

## 4. 遗留不确定项

### 4.1 §2.4 —— `__all__` 标志的清理时机（本包最易翻车处的结论）

**结论（已实现并写进注释）**：

> **由谁清**：**只有** `request_stop("__all__")` 自己。
> **何时清**：在**同一次 `request_stop("__all__")` 调用的末尾**（kill 循环之后、`return` 之前）。

即：广播标志**作用域限定于该次调用之内** —— 置位 → 把停止**扇出为每个当前活跃会话自己的 `_stop_flags[sid]=True`** → 逐个 kill → **立即清除 `"__all__"`**。

**理由（为什么这才是对的）**：

1. **永久驻留会砸掉主流程**：任务包 §4-1 点名的病症是"下一个 prompt 一起步就被判为停止"。若 `__all__` 只置不清，而 `is_stop_requested` 又是非消费式读，则**之后任何会话的任何新 prompt** 在第一轮流迭代就会 `return True` → 空回复 + 静默销毁 agent。**本包的桩测 A7 已实测证明不会发生**（`_stop_flags` 广播后为空、s3 `success=True`）。
2. **不能靠 `clear_stop_flag` 清** —— 那正是 S-4（任何会话开新 prompt 都会吞掉活的广播）。
3. **ref-count / TTL 已评估后否决**：ref-count 要在热路径上新增共享可变状态、且要跨模块（ws.py 的 `_streaming_sessions` 是连接内闭包局部，models_router 看不到），复杂且易错；TTL 是**时间驱动**，负载下必然 flaky。二者都比"作用域内自清"脆弱。
4. **为什么扇出到 per-session 后仍需要 `__all__`**：① A2 明确要求 `__all__` 键被非消费式读（本包无权改验收标准）；② 它保住了"广播停止"这一 API 语义（`POST /stop` 空 `session_id` 路径，`models_router.py:stop_session_root`），旧调用方不会被破坏；③ 真实控制流里，被 kill 的流在 `_run_stream` 的 `except` 里靠 `is_stop_requested(sid)` 把异常**归类为 stop（干净收尾、不报 error 帧）而非 exception** —— 这一步由 per-session 标志兜住，即使 `__all__` 已清。

**残留不确定项（如实列出）**：

- 该作用域内自清意味着 `"__all__"` 的"可观测窗口"只有一次 `request_stop` 调用的时长。由于 `request_stop` 是**同步函数**、而事件循环单线程，在置位与清除之间**不可能有新流开始**；现有流则由 per-session 标志覆盖。**我推演认为无缝隙**，但**未在真服务上验证**（A6 真服务项未自验）。
- `request_stop("__all__")` 只对**当下在 `_active_agents` 里**的会话扇出标志。若某会话"已注册 agent 但本轮尚未开始流"，它的 per-session 标志会滞留到**它下一次 prompt** 时被 `clear_stop_flag` 清掉 —— 这是既有机制（`ws.py:670`）刻意设计的行为，非遗漏；但**该路径亦未在真服务上验证**。

### 4.2 其它

- **A6 的"点『全部停止』"在 UI 上的入口**：前端 `handleStop`（§2.7 后）**只发带 `session_id` 的 WS stop**，仓库内**没有**"全部停止"按钮（`desktop/src` 全量检索 `/stop` 仅命中改前 `InputArea.tsx`）。`__all__` 广播路径改后只经 `POST /stop` 且 `session_id` 为空才可达。若验证方在真服务上要复现 A6，需**直接打 REST**（`curl -X POST /stop -d '{}'` 或 `{"session_id":""}`），而不是点前端按钮。这是一处**验收操作口径**的不确定，**需编排方/验证方确认**（我按任务包 §2.7 的字面要求实现，未擅自给前端加"全部停止"按钮）。
- **`POST /stop` 的跨连接越权**（任务包 §1 提过 P2 已处理 pop 语义）本包未再动；本包只做了"前端收敛为单通道"。
- **`tests/test_service.py:168` 的 `ws.send_json({"type":"stop"})`（无 `session_id`）**：改后该帧会走 §1.4 的容错分支（回 error 帧）。该测试**本就在基线失败列表内**（未使其通过亦未变差），但请验证方注意：**它是一条"旧前端兼容"的真实用例**，其失败原因与本包无关。

### 4.3 交付物清单

- 代码改动：`git diff` 可见，**未 commit**。最终 `git diff --stat`（白名单三文件）：

```
 desktop/src/components/InputArea.tsx |  15 +++--
 your_agent/service/models_router.py  | 107 ++++++++++++++++++++++++++++++-----
 your_agent/service/ws.py             |  37 ++++++++++--
 3 files changed, 136 insertions(+), 23 deletions(-)
```

- 未改动的其它未提交项（他方预先存在，本包未触碰）：`desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe`、`vscode-extension/your-agent-latest.vsix`。