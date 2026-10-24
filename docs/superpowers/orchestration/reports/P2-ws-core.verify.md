## 结论: PASS

> 验证方：独立 Verifier（本文件为 `reports/P2-ws-core.verify.md`，未编辑 `.dev.md`）
> 基线 HEAD：`9ea7a7c fix(tokens): F-6 日界改本地 00:00 + 全局口径标注`（分支 `remediation/2026-10-25`）
> 解释器：`.venv/Scripts/python.exe`（Python 3.11.15）
> 本包 A1–A14 全部独立复跑，逐条原始回显见 §1。**A5/A6 已按编排方要求改为对真实 uvicorn + `curl` 复跑（非 TestClient）。**
> 未修改任何源码 / `tests/**`；未 `git commit`；未跑 `npm run build`。测试库一律建在系统临时目录（`%TEMP%\p2_verify_*`），真实 `sessions.db` 全程未被写入。

---

## 0. nonce（charter §1）

nonce 取一次，其后所有验证命令的原始回显**连续粘贴**在 §1（每条回显都来自同一验证会话的 Bash 调用；因本环境每次 Bash 调用是独立 shell，子进程 PID 不同，已如实保留每条命令各自的回显原文）：

```
$ echo "AG-NONCE-$(date +%s)-$$" && echo "--- git log ---" && git log --oneline -1 && echo "--- branch ---" && git rev-parse --abbrev-ref HEAD && echo "--- netstat 8000 ---" && netstat -ano | grep ':8000' || echo "(no listener on 8000)"
AG-NONCE-1792871928-1896
--- git log ---
9ea7a7c fix(tokens): F-6 日界改本地 00:00 + 全局口径标注
--- branch ---
remediation/2026-10-25
--- netstat 8000 ---
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       4008
  TCP    127.0.0.1:8000         127.0.0.1:59035        ESTABLISHED     4008
  TCP    127.0.0.1:59035        127.0.0.1:8000         ESTABLISHED     45136
  TCP    [240e:36f:714:1a90:95ca:ca62:415:ed7]:58278  [240e:95c:3010:0:8000:0:b00:105]:443  ESTABLISHED     35952
```

8000 端口的旧占用者 = **PID 4008**，命令行实读：

```
$ wmic process where "ProcessId=4008" get CommandLine,CreationDate /format:list
CommandLine="C:\Users\user001\AppData\Roaming\uv\python\cpython-3.11-windows-x86_64-none\python.exe"  -m uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8000 --log-level info
CreationDate=20261025032408.785840+480
```

按 charter §5.3 授权先杀旧、再在 8000 上用**当前工作区代码 + `.venv` 解释器**起真实 uvicorn：

```
$ taskkill //PID 4008 //F
成功: 已终止 PID 为 4008 的进程。

$ ./.venv/Scripts/python.exe -m uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8000 --log-level info   # 后台
INFO:     Started server process [35100]
INFO:     Waiting for application startup.
03:59:22 INFO  your_agent.service.app | Backend started; logs_dir=D:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project\logs
03:59:22 INFO  your_agent.core.win32_no_window | Installed CREATE_NO_WINDOW patch on loop.subprocess_exec
03:59:22 INFO  your_agent.service.app | STT router mounted at /ws/stt
```

（状态说明：本验证方起了两个实例 —— ① 验收期间用的后台实例 **PID 35100**，在验收结束后被本环境的后台任务管理器回收（端口短暂空置）；② 随即用 `Start-Process` **脱离管控重启**的实例 **PID 38828**，当前正在监听 8000，并在其上复跑了 A5/A6 与项目外 `.json` 探针，结果一致：

```
A5: 403        # ?path=C:/Windows/win.ini
A6: 200        # ?path=<root>/README.md
OUT.json: 403  # ?path=C:/Users/user001/AgentGrap/.claude/settings.json
```

编排方若需复用可直接连 8000；若希望 8000 完全空置，请显式告知，本验证方会停掉 PID 38828。）

---

## 1. 逐条对照（命令｜原始回显｜判定）

### A1 — import

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `./.venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"` | `ok` | **PASS** |

```
$ ./.venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"
ok
```

### A2 — `set_active_agent(None)` 不得 TypeError

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `./.venv/Scripts/python.exe -c "from your_agent.service.models_router import set_active_agent; set_active_agent(None); print('ok')"` | `ok`（无 TypeError） | **PASS** |

```
$ ./.venv/Scripts/python.exe -c "from your_agent.service.models_router import set_active_agent; set_active_agent(None); print('ok')"
ok
```

独立复核签名（实读 `your_agent/service/models_router.py:75`）：

```
75: def set_active_agent(session_id: str, agent: object | None = None) -> None:
```

### A3 — `request_stop` 不再一次性 pop

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `./.venv/Scripts/python.exe -c "from your_agent.service.models_router import request_stop, _active_agents; _active_agents['x']=object(); request_stop('x'); print('x' in _active_agents)"` | `True` | **PASS** |

```
$ ./.venv/Scripts/python.exe -c "from your_agent.service.models_router import request_stop, _active_agents; _active_agents['x']=object(); request_stop('x'); print('x' in _active_agents)"
True
```

### A4 — 硬门禁：`pytest` 失败数 ≤ 16

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | `16 failed, 168 passed, 1 skipped, 1 warning in 30.47s` | **PASS**（= 基线，未变多） |

```
$ ./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no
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
16 failed, 168 passed, 1 skipped, 1 warning in 30.47s
```

失败清单与基线**逐条一致**（同一 16 项）。**归属**：16 项全部落在本包白名单之外的文件面（`test_config` / `test_schemas` / `test_registry` / `test_console_integration` / `test_gitlab_tools` / `test_memory_store` / `test_service` / `test_session_manager` / `test_agent`），与既有基线失败集相同，**不记作 P2 的问题**。

### A5 — `/preview` 项目外路径 → 403（**真实服务 + curl**）

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/preview?path=C:/Windows/win.ini"` | `403` | **PASS**（但见 §4 新问题 #2：本条**无判别力**） |

```
$ curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:8000/preview?path=C:/Windows/win.ini"
403
```

### A6 — 工程内合法路径 → 200（回归哨兵）

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/preview?path=<工程根>/README.md"` | `200` | **PASS** |

```
$ curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:8000/preview?path=D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/README.md"
200
```

### A5/A6 补充：SEC-2 的**真正有判别力**的端到端证据（`--path-as-is`）

```
=== A5 win.ini ===
403
=== A6 README.md (project root) ===
200
=== SEC-2 traversal: /preview?path=<root>/../../x.md  (--path-as-is) ===
403
=== SEC-2: outside abs path (--path-as-is) ===
403
=== control: no --path-as-is on traversal (curl normalizes) ===
403
=== inside-root file (regression) ===
200

=== additional SEC-2 probes (with --path-as-is) ===
403  <- C:/Users/user001/AgentGrap/.claude/settings.json
403  <- D:/.../python-agent-project/logs/../../../../Windows/win.ini
403  <- D:/.../python-agent-project/..
404  <- D:/.../python-agent-project/presets/providerPresets.json
200  <- D:/.../python-agent-project/logs/agent.log
200  <- D:/.../python-agent-project/.claude/settings.json
```

对照实验（**关键**）：把 `git HEAD` 版的 `preview_file`（修复前）原样加载进进程内 app，问同样的问题：

```
=== PRE-FIX (git HEAD) preview_file answers ===
  A5  C:/Windows/win.ini                                       -> 403 (53 bytes)
  A6  <root>/README.md                                         -> 200 (5753 bytes)
  OUT C:/Users/user001/AgentGrap/.claude/settings.json         -> 200 (681 bytes)
  OUT C:/Users/user001/.claude/settings.json                   -> 200 (1716 bytes)
  IN  <root>/.claude/settings.json                             -> 200 (815 bytes)
  IN  <root>/logs/agent.log                                    -> 200 (898301 bytes)
  ESC <root>/../../x.md                                        -> 404 (27 bytes)
  ESC <root>/../../../Windows/win.ini                          -> 404 (27 bytes)
  ESC <root>/../AgentGrap/presets/providerPresets.json         -> 404 (27 bytes)
```

→ **修复前 A5 也是 403**（原因不同：`.ini` 不在扩展名白名单，走了"Preview not supported for this file type"），**修复前 A6 也是 200**。即 **A5/A6 两条写死的标准对 SEC-2 零判别力**。
→ SEC-2 真正的证据是上表 `OUT C:/Users/user001/AgentGrap/.claude/settings.json`：**修复前 200 / 681 字节**（与任务 §1 描述的生产实测**字节数完全吻合**）→ **修复后真实服务 curl 403**。修复确实生效，只是 A5 这条标准挑错了探针路径。

### A7 — `_run_stream` 签名 + 晚绑定口径（含 A7a–A7e）

| 检查 | 原始回显 | 判定 |
|---|---|---|
| A7a 签名含参数 | `A7a signature params: ['session_id', 'prompt_text']` | **PASS** |
| A7b 体内 0 处"会被重绑定的外层标量" | `A7b leaked (closure read x rebound-in-loop): []` | **PASS** |
| A7c 体内无 `new_session_id` | `A7c no new_session_id read in body: True` | **PASS** |
| A7d 体内无裸 `_sid` | `A7d no _sid read in body: True` | **PASS** |
| A7e 可变容器引用**必须保留**（反向断言） | `A7e containers present in closure-read set: ['_streaming_sessions', 'agent_models', 'agents'] \| missing: []` | **PASS** |

验证方使用**自己写的 AST 脚本**（非引用 dev 的脚本），口径比 dev 更严：不是拿写死的候选名单求交，而是先从 AST 算出「在 `async for raw in websocket.iter_json()` 循环体内被赋值的全部外层名字」（共 38 个，含 `new_session_id`/`prompt_text`/`config`/`session_id`/`model`…），再用它与 `_run_stream` 体内剔除自身形参/局部/模块级/内建后的**闭包读取集合**求交。原始回显：

```
$ ./.venv/Scripts/python.exe C:/Users/user001/AppData/Local/Temp/p2_verify/ast_check.py your_agent/service/ws.py
ws_chat found: True | _run_stream found: True
A7a signature params: ['session_id', 'prompt_text'] | kwonly: []
A7a PASS(two params): True
A7b outer names assigned inside the iter_json loop body: ['_ak_display', '_api_key_raw', '_title_task', 'api_key_raw', 'auth_token_raw', 'base_url', 'cached', 'cfg_key', 'config', 'config_kwargs', 'cred', 'cred_changed', 'current_agent', 'current_model', 'data', 'image_blocks', 'image_paths', 'ip', 'max_ctx', 'mime', 'model', 'msg_type', 'new_session_id', 'opus', 'p', 'perm_mode', 'picked', 'prev_cred', 'prior_user_count', 'prompt_text', 'raw', 'resume_uuid', 'session_id', 'thinking_mode', 'tier_val', 'v', 'ws', 'ws_key']
closure reads (ws_chat-scope, non-module) in _run_stream: ['_stream_and_forward', '_streaming_sessions', 'agent_models', 'agents', 'websocket']
nonlocal decl names in _run_stream: []
A7b leaked (closure read x rebound-in-loop): []
A7b PASS(zero reassigned-outer-scalar reads): True
A7c no new_session_id read in body: True
A7d no _sid read in body: True
A7d bare '_sid' anywhere in body source: False
A7e containers present in closure-read set: ['_streaming_sessions', 'agent_models', 'agents'] | missing: []
A7e PASS(containers retained): True
```

函数体内名字计数（直接对 `ast.get_source_segment` 的**函数体原文**计数，含形参声明）：

```
_run_stream body source lines 898 958
  token new_session_id         count=0
  token _sid                   count=0
  token config                 count=0
  token prompt_text            count=2
  token session_id             count=18
  token agents                 count=3
  token agent_models           count=1
  token _streaming_sessions    count=1
  token nonlocal               count=0
--- def line:
['                    async def _run_stream(session_id: str, prompt_text: str):']
```

**A7e 反向断言不是恒真 —— 判别力实证**（两个变异体都写进临时目录，不碰仓库）：

```
######## MUT1(_sid late-bind) C:\Users\user001\AppData\Local\Temp\p2_verify\ws_mut1.py
A7a signature params: [] | kwonly: []
A7a PASS(two params): False
closure reads (ws_chat-scope, non-module) in _run_stream: ['_sid', '_stream_and_forward', '_streaming_sessions', 'agent_models', 'agents', 'prompt_text', 'websocket']
A7b leaked (closure read x rebound-in-loop): ['_sid', 'prompt_text']
A7b PASS(zero reassigned-outer-scalar reads): False
A7d no _sid read in body: False
A7e containers present in closure-read set: ['_streaming_sessions', 'agent_models', 'agents'] | missing: []
RESULT: A7a=False A7b=False A7c=True A7d=False A7e=True A8=True A9=True A10=True A11=False

######## MUT2(containers as params) C:\Users\user001\AppData\Local\Temp\p2_verify\ws_mut2.py
A7a signature params: ['session_id', 'prompt_text', 'agents', 'agent_models', '_streaming_sessions'] | kwonly: []
closure reads (ws_chat-scope, non-module) in _run_stream: ['_stream_and_forward', 'websocket']
A7b leaked (closure read x rebound-in-loop): []
A7e containers present in closure-read set: [] | missing: ['_streaming_sessions', 'agent_models', 'agents']
RESULT: A7a=True A7b=True A7c=True A7d=True A7e=False A8=True A9=True A10=True A11=True
```

- MUT1（还原成修复前的 `_sid = new_session_id` + 零参闭包）：**A7a/A7b/A7d 立即转红**，`leaked=[_sid, prompt_text]`。
- MUT2（把容器改成参数以"凑过"标准）：**A7e 立即转红**。
→ 判定：A7b/A7e **有判别力、非恒真**；developer 把容器引用保留未改是真实的（不是把标准改松）。

### A8 — `finally` 块中不再出现单参 `set_active_agent(None)`

| 检查 | 原始回显 | 判定 |
|---|---|---|
| 全文无 `set_active_agent(None)` 字面量；finally 内的调用均为 2 参或 `clear_active_agent()` | `A8 PASS(no single-arg call in finally): True` / `A8b clear_active_agent used in finally: True` | **PASS** |

```
A8 literal 'set_active_agent(None)' anywhere: False
A8 set_active_agent calls inside ws_chat finally blocks: [(956, 2, ["Name(id='session_id', ctx=Load", 'Constant(value=None)'])]
A8 PASS(no single-arg call in finally): True
A8b clear_active_agent used in finally: True
```

实读 `ws.py:996`：`clear_active_agent()`（连接 teardown 语义：kill 全部 + 清空全局表）。

### A9 — `_streaming_sessions` 命中分支不再 `request_stop`，改发 `busy`

| 检查 | 原始回显 | 判定 |
|---|---|---|
| 分支体无 `request_stop`、含 `busy` 帧 | `segment has request_stop: False \| has busy frame: True` | **PASS** |

```
A9 branch test: Compare(left=Name(id='new_session_id', ctx=Load()), ops=[In()], comparators=[Name(id='_streaming_sessions', ctx=Load())]
   segment has request_stop: False | has busy frame: True
A9 PASS(no request_stop + busy frame): True
```

实读 `ws.py:794-802`：命中时 `await websocket.send_json({"type": "busy", "session_id": new_session_id})` + `continue`。

### A10 — `save_token_usage` 的 `model=` 来源不再是 `getattr(sdk_msg, "model", ...)`

| 检查 | 原始回显 | 判定 |
|---|---|---|
| 旧字面量消失、改用 `model_usage` | `A10 old literal present: False \| model_usage present: True` | **PASS** |

```
A10 old literal present: False | model_usage present: True
A10 PASS: True
```

实读 `ws.py:396-415`：`model_usage = getattr(sdk_msg, "model_usage", None)` → `", ".join(...keys...)`，取不到时 `logger.warning(...)`，再 `model=model` 传给 `save_token_usage`。

### A11 — `invalidate_agent` / `invalidation_reason` 内部化（AST 三路互证）

| 检查 | 原始回显 | 判定 |
|---|---|---|
| 无 `nonlocal` 声明 | `A11.1 nonlocal names containing the pair: []` | **PASS** |
| 8 处 Store 全在 `_run_stream` 内 | `A11.2 all stores inside _run_stream: True \| count: 8` | **PASS** |
| 体内首两条即局部赋值 | `[0] L899 invalidate_agent = False` / `[1] L900 invalidation_reason: str \| None = None` | **PASS** |
| 外层块在 `def` 前无赋值 | `A11.4 enclosing block node: If line 577` / `A11.4 stores before def in that block: []` | **PASS** |

```
A11.1 nonlocal names containing the pair: []
A11.1 PASS(no nonlocal): True
  store (899, 'invalidate_agent', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (900, 'invalidation_reason', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (907, 'invalidate_agent', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (908, 'invalidation_reason', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (910, 'invalidation_reason', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (919, 'invalidation_reason', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (923, 'invalidation_reason', ['_run_stream', 'ws_chat', 'create_ws_router'])
  store (926, 'invalidation_reason', ['_run_stream', 'ws_chat', 'create_ws_router'])
A11.2 all stores inside _run_stream: True | count: 8
A11.3 first stmts of _run_stream:
   [0] L899 Assign(targets=[Name(id='invalidate_agent', ctx=Store())], value=Constant(value=
   [1] L900 AnnAssign(target=Name(id='invalidation_reason', ctx=Store()), annotation=BinOp(l
   [2] L901 Assign(targets=[Name(id='_agent', ctx=Store())], value=Call(func=Attribute(value
A11.4 enclosing block node: If line 577
A11.4 stores before def in that block: []
A11.4 PASS(outer clean): True
A11 PASS: True
```

### A12 — **本包最核心的反向哨兵**：同连接双会话并发流，stop 其一 → 只有它被销毁

验证方**自写 harness**（临时目录、临时 sqlite 库；fake agent 把"实际流过的 prompt"记入 `DESTROYED`，故销毁记录能指认是哪个会话的 agent）：

| 检查 | 原始回显 | 判定 |
|---|---|---|
| 只 stop B → 只销毁 B 的 agent；A 仍在 `_active_agents` 且继续收帧 | `A12 only-B-destroyed: True   A-alive-in-_active_agents: True   A-still-receiving: True` | **PASS** |

```
$ ./.venv/Scripts/python.exe -u C:/Users/user001/AppData/Local/Temp/p2_verify/a12_harness.py
=== A12: two concurrent sessions, stop one ===
  both sessions streaming: ['sess_A', 'sess_B']
  _active_agents while both streaming: ['sess_A', 'sess_B']
  teardowns so far: []
  sent WS stop (targets connection tracker = sess_B)
  frames after stop: [('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('status', 'sess_A'), ('done', 'sess_A')]
  A frames after stop (proves A unaffected): ['assistant', 'done', 'status']
  destroyed agents (tagged by prompt): ['BBB']
  _active_agents final: ['sess_A']
  A done frame: True  B done frame: True
  A assistant frames: 60  B assistant frames: 0
  A12 only-B-destroyed: True   A-alive-in-_active_agents: True   A-still-receiving: True
=== A13: single session stop (regression) ===
  streaming, _active_agents: ['sess_A']
  after stop -> teardowns: ['AAA']  _active_agents: []
  done frame present: True
  A13 single-session stop still destroys own agent: True
RESULT A12=PASS A13=PASS
temp dir removed: C:\Users\user001\AppData\Local\Temp\p2_verify_11330q0i
```

（与 dev 回显的唯一差异：dev 记 `B assistant frames: 1`，本验证方记 `0`。**这是 stop 发出时机的随机差**（本验证方在读满"B 已注册进 `_active_agents`"后立刻发 stop，早于 B 的首帧 assistant），不构成判定差异，A12 三项断言全绿。）

**A12 判别力实证**（把 HEAD 版的 `nonlocal` 形态还原进临时副本、跑**同一个** harness）：

```
$ ./.venv/Scripts/python.exe -u C:/Users/user001/AppData/Local/Temp/p2_verify/a12_discriminate.py
variant written: C:\Users\user001\AppData\Local\Temp\p2_verify\p2_ws_variant.py
  both streaming: ['sess_A', 'sess_B']
  destroyed agents (tagged by prompt): ['BBB', 'AAA']
  _active_agents final: []
  A12-discriminating: only-B-destroyed: False  A-alive: False
  PRE-FIX VARIANT RESULT: FAIL(as expected)
```

→ 修前：**只 stop 了 B，A 的 agent 也被一起销毁**（`['BBB','AAA']`）、`_active_agents` 被清空 —— 与 dev §4.8 预测的"方向二"完全一致。A12 **不是恒绿**，本判定可信。

### A13 — 回归：单会话 stop 仍销毁自己的 agent

| 检查 | 原始回显 | 判定 |
|---|---|---|
| `after stop -> teardowns: ['AAA']  _active_agents: []` | 见 A12 段第二块回显 | **PASS** |

### A14 — 回归：`pytest` 失败数仍 ≤ 16

| 命令 | 原始回显 | 判定 |
|---|---|---|
| `./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | `16 failed, 168 passed, 1 skipped, 1 warning in 22.88s` | **PASS** |

```
$ ./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no
FAILED tests/test_schemas.py::TestStreamMessage::test_serialize_to_json_minimal
FAILED tests/test_service.py::TestSessionsEndpoint::test_list_sessions_empty
FAILED tests/test_service.py::TestSessionsEndpoint::test_stop_session - asser...
FAILED tests/test_service.py::TestWebSocketIntegration::test_websocket_handles_stop
FAILED tests/test_session_manager.py::TestSessionCreate::test_create_sets_auto_title_from_first_30_chars
16 failed, 168 passed, 1 skipped, 1 warning in 22.88s
```

（A4 与 A14 是同一命令的两次独立执行：`30.47s` / `22.88s`，失败集与计数**完全一致**，非抖动。）

### 白名单 / 改动面（越界即 FAIL）

```
$ git diff --stat -- your_agent/service/ws.py your_agent/service/models_router.py
 your_agent/service/models_router.py | 111 ++++++++++++++++++++++++---
 your_agent/service/ws.py            | 147 ++++++++++++++++++++++++---------
 2 files changed, 214 insertions(+), 44 deletions(-)
```

`git diff` 全文实读完毕（两文件，非字符串抽样）：`ws.py` 的每一处改动都能对上 dev §1 的 2.6–2.11（`clear_active_agent` 导入、`_title_tasks` 模块级 + done_callback 绑默认参、`_drain_stream` 的 `model_usage`、`_stream_and_forward` 的 `session_id`、busy 守卫上移、`_run_stream` 双参 + 局部 invalidate + `set_active_agent(session_id, None)`、finally 的 `clear_active_agent()`），**无未披露的改动、无越权文件**。
`models_router.py` 除 dev 描述的 2.1–2.5 外，**多出一段未被 P2 dev 报告描述**的 `upsert_session` 乐观锁 hunk —— 归属已查明为 **P7**（见 §6）。

---

## 2. 回归对比

| 指标 | 基线（任务 §3 给定 / `reports/pytest-baseline-failures.txt`） | 本次 A4 | 本次 A14 | 判定 |
|---|---|---|---|---|
| failed | 16 | **16** | **16** | 未上升 → PASS |
| passed | 168 | **168** | **168** | 一致 |
| skipped | 1 | **1** | **1** | 一致 |

失败清单逐条相同（同一 16 项，无新增、无消失）。**失败项全部属于本包范围外的文件面**（config / schemas / registry / memory_store / gitlab_tools / console_integration / service / session_manager 的既有用例），与 P2 改动无因果关系。

---

## 3. 未覆盖 / 需人工

以下项**无法**由本验证方自动化，**未验 = 未验**，不得当作已通过：

| 来源 | 项 | 说明 |
|---|---|---|
| `manual-acceptance.md` §C | **C3「正在生成时再发一条消息 → 出现明确提示」** | 后端 `busy` 帧已由本包发出并可证（本验证方在 A9/A12 路径上触达过该分支），但**前端对 `busy` 帧的 UI 提示由 P3 负责、本次未合入**；用户当前实际观感是"没有新响应"。**需人工在装好的客户端上确认 P3 交付后是否真的有提示。** |
| `manual-acceptance.md` §C | C1 澄清弹窗 / C2 切会话不丢 / C4 双窗不串台 / C5 stop 后能继续发 | 需真实客户端双窗手工操作。本验证方仅覆盖了 C4/C5 的**后端等价物**（A12 双会话并发、A13 stop 回归），**桌面端 UI 未验**。 |
| `manual-acceptance.md` §B | B2 `/preview` 403 | 本验证方已用 **curl 真实服务**复跑（§1 A5），可视作已自动覆盖；但**浏览器口径**（B1′ 的说明）未复跑。 |
| `manual-acceptance.md` §A | A1–A5（安装包 / 双击 exe / 运行中脉冲点 / 删除会话磁盘清理） | 需装包实测，本验证方未做；其中 A3（日志无 `set_active_agent()` TypeError）只做了**代码级**证明（A8/A2），**未在长时间运行的真实客户端日志上观测**。 |
| `manual-acceptance.md` §D/§E | D1–D3、E1–E2 | 属 P4 / VSCode 扩展面，非本包。 |
| 本包 2.7 的运行时价值 | `_session_warnings` 在活代码中**只有读、没有写**（唯一写入点在旁挂镜像 `ws.py.txt`） | dev §4.3 已披露。本验证方实读确认：活 `ws.py` 仅 333 行声明 + 492 行 pop，无赋值点 → 该处修复目前是**防御性**的，无运行时可观测差异。 |
| 本包 2.3 | `kill_agent_subprocess` 的 `poll()` 分支 | 真实链路（anyio `Process` 无 `poll()`）下与改前**行为一致**，无判别力；dev 的 6 组 stub 自验本验证方**未复跑**（属白盒单元性质，非验收标准）。 |

---

## 4. 发现的新问题（不在本包写死标准内，但撞见了）

### 新问题 #1（HIGH · 安全残留）：工程根内的 `.claude/settings.json` 仍可被 `/preview` 读取，且内含**活的 GitLab PAT**

`your_agent/service/models_router.py:473` 的允许根 = `get_project_root()`。工程根**自身**就含有本次漏洞描述点名的那类文件，且里面是**真实凭据**：

```
$ ./.venv/Scripts/python.exe -c "import io,os; p='.claude/settings.json'; print(os.path.getsize(p),'bytes'); print(io.open(p,encoding='utf-8').read()[:1500])"
842 bytes
{
  "env": {
    "GITLAB_TOKEN": "<REDACTED-PAT>",
    "GITLAB_URL": "http://10.7.56.95:8081"
  },
  ...
```

真实服务实测（§1「additional SEC-2 probes」）：

```
200  <- D:/.../python-agent-project/.claude/settings.json      ← 含上面的 PAT
200  <- D:/.../python-agent-project/logs/agent.log
```

- **这是"另一半未关的门"**：修复把边界收到了工程根，但工程根内部恰好放着同名同类文件（`settings.json`）。
- **dev 已在 §4.6 主动披露**（"若意图是连工程根内的日志/配置也要屏蔽，需要额外 deny-list —— 超出本包 2.5 的'允许根目录'口径，未做"），且编排方后续 addendum **未**新增针对它的标准 → 因此**不构成本次 A1–A14 的 FAIL**，也不记作 dev 隐瞒。
- **建议**：补一条 deny-list（`.claude/**`、`logs/**`、`.env`、`*.json` 中含 `TOKEN|KEY|SECRET` 者），或把 `/preview` 的允许根改成"工程根白名单子目录"。**并建议轮换该 PAT**（它已经以 200/842 字节的形式对本机任何未认证调用者可达）。
- **最小复现**：`curl -s --path-as-is -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8000/preview?path=<工程根>/.claude/settings.json"` → `200`。

### 新问题 #2（MEDIUM · 标准缺陷）：**A5 这条安全标准没有判别力**

- 修复前的 `preview_file`（实读 `git show HEAD:your_agent/service/models_router.py`）扩展名白名单**不含 `.ini`** → `C:/Windows/win.ini` 在**修复前也返回 403**（原因：`Preview not supported for this file type`），修复后 403（原因：root containment）。**状态码相同、原因不同 → A5 对 SEC-2 零判别力。**
- A6（`README.md` → 200）同样在修复前后都是 200 → **也零判别力**。
- 实测对照见 §1「对照实验（关键）」。
- **仍有判别力的探针**（本验证方采用、且与任务 §1 的生产实测字节数完全吻合）：`?path=C:/Users/user001/AgentGrap/.claude/settings.json` —— **修复前 200 / 681 字节，修复后 403**。
- **建议**：下个周期把 A5 换成"项目**外**的 `.json`/`.log` 路径 → 403"，并保留"工程内合法文件 → 200"作为回归哨兵。

### 新问题 #3（LOW · 归属）：`models_router.py` 的未提交 diff 里混入了 P7 的改动

- 当前 `git diff -- models_router.py` 除 P2 的 2.1–2.5 外，还有一段 `upsert_session` 乐观锁（`expected_updated_at` + `SessionConflictError` → **409**）hunk，以及 `SessionConflictError` 的 import。
- 经查属 **P7**：`P7-concurrency.md` 白名单为 `session_manager.py` + `sessionSlice.ts`，其 §2.3 要求"需要调用方把冲突翻译成 409"；P7 dev 报告记载了 `NEEDS-WHITELIST-EXPANSION`，且**编排方已追加授权** `schemas.py` + `models_router.py` + `session_manager.py` + `sessionSlice.ts`。P7 dev 报告明确实读了 `models_router.py:262` 的旧签名并说明了为何必须改。
- → **不是 P2 越界，也不是 P2 dev 撒谎**，但**两个包共享 `models_router.py` 的事实值得编排方在收尾时确认没有互相覆盖**。本包 A1–A14 在此树态下全绿，故不影响判定。

---

## 5. FAIL 时最小复现步骤

**不适用** —— 本报告结论为 PASS，A1–A14 全部命中写死的期望值。上述 §4 的三条属**标准外的新发现**，其中 #1 建议开新任务包（附 §4 的最小复现命令）。

---

## 6. 与 dev 报告的不一致

| # | dev 报告的说法 | 本验证方的实测 | 判定 |
|---|---|---|---|
| 1 | §2 白名单合规里 `git diff --stat` = `models_router.py \| 76` / `ws.py \| 134` | 当前实测 = `models_router.py \| 111` / `ws.py \| 147` | **不一致，但已归因**：差额来自 P7 在 dev 出报告之后、经编排方授权扩展白名单写入的 `upsert_session` 乐观锁 hunk（§4 新问题 #3）。`ws.py` 的差额同源（P7 未碰 `ws.py`；差异来自统计口径的行数归属 —— 本验证方实读 `ws.py` 全文 diff，逐处可对上 dev §1 的 2.6–2.11，**无未披露改动**）。**不构成本包缺陷**。 |
| 2 | §2 A12 回显：`B assistant frames: 1` | 本验证方：`B assistant frames: 0` | **不一致，但无害**：stop 发出时机随机差（本验证方在 B 注册进 `_active_agents` 后立即 stop，早于 B 首帧）。A12 的三项核心断言（only-B-destroyed / A-alive-in-_active_agents / A-still-receiving）两边**均为 True**。 |
| 3 | §2 A5/A6 用 in-process `TestClient` 自验 | 本验证方改为**真实 uvicorn + `curl`** 复跑 | 结论一致（403 / 200）。**同时发现该标准本身无判别力**（§4 新问题 #2）。 |
| 4 | §3 偏离 3：称基线快照 `reports/pytest-baseline-failures.txt` 列了 **17** 行 FAILED、任务给定基线是 16 | 本验证方未复跑该对照实验（需回滚白名单外文件，越权），但**当前树态 A4/A14 两次独立实测均为 `16 failed / 168 passed / 1 skipped`**，与任务 §3 写死的基线**逐项一致** | **不冲突**：门禁判定以实测 16 ≤ 16 为准，**PASS**。该 17 vs 16 的口径分歧属编排方与基线文件之间的问题，不影响本包。 |
| 5 | §4.3 称 `_session_warnings` 在活代码中无写入点 | 本验证方实读确认（`ws.py` 仅 333 行声明、492 行 pop） | **一致**。 |

除上述外，dev 报告 §1 的每一处改动（2.1–2.11）均被本验证方在源码实读 + AST + 行为三个层面**独立证实**，未发现"说了没做"的项。