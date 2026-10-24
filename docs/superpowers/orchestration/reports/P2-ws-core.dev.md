# P2 · ws.py / models_router.py 小修综合 — Developer 自检报告

| 项 | 值 |
|---|---|
| 包 ID | P2 |
| 角色 | Developer |
| 基线 | `git log --oneline -1` → `f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理`（分支 `remediation/2026-10-25`） |
| 解释器 | `.venv/Scripts/python.exe` (Python 3.11.15) |
| 改动文件 | `your_agent/service/ws.py`、`your_agent/service/models_router.py`（**仅此两个**，`git status --porcelain` 可见） |
| commit | **未 commit**（遵守纪律 §5） |
| 报告文件 | 本文件（任务 §6 交付物 2 指定路径） |

---

## 1. 改了什么（文件:函数 + 手段）

### `your_agent/service/models_router.py`

| # | 位置 | 手段 |
|---|---|---|
| 2.1 | `set_active_agent`（第 75 行） | 签名 `def set_active_agent(session_id: str, agent: object \| None = None) -> None:` — `agent` 加默认值 `None`，杜绝单参调用再次 TypeError（防御性） |
| 2.2 | `request_stop`（第 132 行） | `_active_agents.pop(session_id, None)` → `_active_agents.get(session_id, None)`。不再一次性消费；清理职责改为显式路径（见下方 ws.py 两处） |
| 2.3 | `kill_agent_subprocess`（第 96–116 行） | 存活判定加固：`process is None` 先短路返回；`alive = process.returncode is None`，若仍 alive 且 transport 暴露 `poll()` 则用 `poll() is None` 交叉复核（`poll()` 自身抛异常时回退到 `returncode`）。anyio `Process` 无 `poll()` → 行为与原实现完全一致 |
| 2.4 | `broadcast_ws_json`（第 48–72 行）+ 新模块常量 `_WS_SEND_TIMEOUT = 2.0`（第 52 行） | 每个 socket 的发送包在 `asyncio.wait_for(..., timeout=2.0)` 内；超时 → `logger.warning` + `_ws_connections.discard(ws)` + **继续**循环给其它 socket（不再 `pass` 掉超时，也不再阻塞全局广播） |
| 2.5 | `create_rest_router.preview_file`（第 431–465 行） | 新增 `allowed_roots = [get_project_root().resolve()]` + `get_meipass()`（dev 态为 `None`，容忍）。用 `target.relative_to(root)`（win32 下大小写不敏感）做**目录包含判定**，判定发生在 `exists()` **之前**（避免用 404/403 差异做存在性探针）；`resolve()` 同时中和 `..` 与符号链接逃逸。不在允许根内 → `403 "Preview restricted to the project directory"` |

### `your_agent/service/ws.py`

| # | 位置 | 手段 |
|---|---|---|
| 2.6 | import 块（第 32 行） | 新增 `clear_active_agent` 导入 |
| 2.6 | `ws_chat` 的 `finally`（第 983–991 行） | 末行 `set_active_agent(None)` → `clear_active_agent()`。断连 teardown 语义正确（kill 全部 + 清空 `_active_agents`），F-3 的 TypeError 消失，全局表不再只增不减 |
| 2.7 | `_stream_and_forward`（第 492 行） | `_session_warnings.pop(new_session_id, None)` → `_session_warnings.pop(session_id, None)`（用本函数自身参数，不再读外层循环变量） |
| 2.7 | `_run_stream`（第 894 行起） | 签名改为 `async def _run_stream(session_id: str, prompt_text: str):`；删除 `_sid = new_session_id  # capture for nonlocal`；函数体内**全部** 11 处 `_sid` 引用改成本次会话的参数 `session_id`；第 900 行 `_stream_and_forward(_agent, prompt_text, session_id)` 的 `prompt_text` 亦改为本函数参数；调用点 `asyncio.create_task(_run_stream(new_session_id, prompt_text))`（第 955 行）显式绑定两个标量 |
| 2.7b | `_run_stream` 闭包读逐变量复核（编排方 addendum 第 3 步） | AST 遍历判定：体内除 5 处**可变容器/参数引用**（`agents`、`agent_models`、`_streaming_sessions`、`_stream_and_forward`、`websocket`）外，**无任何"会被重绑定的外层标量"直接引用**（`prompt_text`/`new_session_id`/`_sid`/`config` 均 0 次）。判定表见 §4.7，安全的引用**保留未改** |
| 2.7 | `_run_stream` finally 内的新增清理（第 946–951 行） | agent 销毁分支补 `set_active_agent(session_id, None)` — 补偿 2.2 不再 pop 后 `_active_agents` 的清理时机（风险 #2 要求） |
| 2.8 | busy 守卫（第 781–802 行） | `_streaming_sessions` 命中时**不再** `request_stop`，改为 `await websocket.send_json({"type": "busy", "session_id": new_session_id})` + `continue`（不启动新流、不杀旧流）。**位置被上移到 agent build/reuse 块之前** —— 原因见 §3 偏离 3 |
| 2.8 | `_streaming_sessions.add`（第 884 行） | 保留在 agent 构建成功之后（紧接 `create_task`），并加注释说明为何不跟守卫放一起：构建期异常若已 add，会把会话永久标记为 streaming，之后整条连接都被 busy 拒绝 |
| 2.9 | `_drain_stream` 的 token 记录块（第 387–414 行） | `model=getattr(sdk_msg, "model", "") or ""` 删除。改为从 `model_usage`（`{model_id: ModelUsage}`）取 key，多模型用 `", "` join；取不到时 `logger.warning(...)` 显式告警（不再静默吞成空串）。`model=model` 传入 `save_token_usage` |
| 2.10 | 新模块级 `_title_tasks: dict[str, asyncio.Task]`（第 50 行） | 句柄字典**放在模块级**而非 `ws_chat` 闭包内，这样"双窗口同发同一会话首条消息"才能真正互斥；`prior_user_count == 0 and new_session_id not in _title_tasks` 判定后立刻 `create_task` + 写回句柄（两步之间无 await，asyncio 单线程模型下即为原子）；`add_done_callback` 用默认参数 `_sid=new_session_id` 绑定 id 防新增 late-binding，任务结束后自动清表防泄漏 |
| 2.11 | `_run_stream` 的 `invalidate_agent` / `invalidation_reason`（第 898–900 行；外层原第 891–892 行） | **删除**外层第 891–892 行原来的 `invalidate_agent = False` / `invalidation_reason: str | None = None`（addendum2 后该处只剩注释），并在 `_run_stream` 体内**去掉 `nonlocal invalidate_agent, invalidation_reason`**，把这两个名字改为函数**局部变量**（体内首两条语句，L899/L900）。消除同一连接上并发 `_run_stream` 任务共享同一单元格 → 一个流的 stop/budget 判决不再决定**另一会话**的 teardown。理由/证据见 §4.8 与 §2 A11/A12 |

---

## 2. 自检命令与原始回显（未加工原文）

### 基线确认

```
$ git log --oneline -1
f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理
```

### A1 / A2 / A3 — 真实回显

```
$ ./.venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"
ok
$ ./.venv/Scripts/python.exe -c "from your_agent.service.models_router import set_active_agent; set_active_agent(None); print('ok')"
ok
$ ./.venv/Scripts/python.exe -c "from your_agent.service.models_router import request_stop, _active_agents; _active_agents['x']=object(); request_stop('x'); print('x' in _active_agents)"
True
```

→ **A1 PASS / A2 PASS（无 TypeError） / A3 PASS（`True`）**

### A4 — 真实回显（完整 failure 清单）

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
16 failed, 168 passed, 1 skipped, 1 warning in 25.57s
```

→ **A4 PASS：`16 failed, 168 passed, 1 skipped`，与验收标准给出的基线（168 passed / 16 failed / 1 skipped）逐项一致，未变多。**
（`tests/test_service.py` 连跑两次稳定为 `3 failed, 10 passed`，不是抖动。）

### A7–A10 — 静态检查（脚本化，真实回显）

**（a）首轮口径**（addendum 之前）：

```
A7 signature: PASS async def _run_stream(session_id: str)
A8 literal 'set_active_agent(None)' absent from whole file: PASS
A8b 'clear_active_agent()' present: PASS
A9 hit branch: no request_stop: PASS
A9b hit branch: busy frame: PASS
A10 literal 'getattr(sdk_msg, "model"' absent: PASS
A10b model_usage used: PASS
2.7 _run_stream clean of new_session_id/_sid: PASS
AST ws.py: ok
AST models_router.py: ok
```

**（b）addendum 之后的最终口径（编排方扩大的 A7：体内 0 处重绑定外层标量 + 安全容器引用必须保留）**：

```
$ ./.venv/Scripts/python.exe - <<'EOF'   # AST 遍历，非字符串计数
A7a signature has both params: PASS -> (session_id: str, prompt_text: str)
A7b zero reads of reassigned outer scalars: PASS leaked={}
A7c no new_session_id in body: PASS
A7d no bare _sid in body: PASS
A7e mutable-container refs RETAINED: PASS closure=['_stream_and_forward', '_streaming_sessions', 'agent_models', 'agents', 'websocket']
A8 no bare set_active_agent(None) / has clear_active_agent(): PASS
A9 busy branch: no request_stop + busy frame: PASS busy_frames=1
A10 model from model_usage, old literal gone: PASS
AST ok
call site: ['asyncio.create_task(_run_stream(new_session_id, prompt_text))']
```
（A7b 口径：AST 收集 `_run_stream` 体内全部 `Name(Load)`，剔除自身参数/`nonlocal` 声明/自身局部/模块级名字/内建名后，与 `{prompt_text, new_session_id, session_id, _sid, config, model}` 求交 → 空集。A7e 反向断言：`agents`/`agent_models`/`_streaming_sessions` 仍在闭包读取集合内，**没有被为了过标准而改成参数**。A9 截取 `if new_session_id in _streaming_sessions:` 到 `current_agent = agents.get(` 之间的分支体；A10 全文搜不到 `getattr(sdk_msg, "model"` 字面量。）

→ **A7 PASS / A8 PASS / A9 PASS / A10 PASS**

**（c）addendum 后的 A4 复跑与 2.7 运行时复验**：

```
### A1/A2/A3
ok
ok
True
### A4
FAILED tests/test_service.py::TestWebSocketIntegration::test_websocket_handles_stop
FAILED tests/test_session_manager.py::TestSessionCreate::test_create_sets_auto_title_from_first_30_chars
16 failed, 168 passed, 1 skipped, 1 warning in 28.47s
```

```
addendum 2.7 frames: (同一连接、sess_A/sess_B 并发)
    {'type': 'status',  'session_id': 'sess_A', 'running': True}
    {'type': 'status',  'session_id': 'sess_B', 'running': True}
    {'type': 'assistant', 'text': 'echo[AAA]', 'session_id': 'sess_A'}
    {'type': 'assistant', 'text': 'echo[BBB]', 'session_id': 'sess_B'}
    {'type': 'status',  'session_id': 'sess_A', 'running': False}
    {'type': 'status',  'session_id': 'sess_B', 'running': False}
    {'type': 'done',    'session_id': 'sess_A'}
    {'type': 'done',    'session_id': 'sess_B'}
addendum 2.7 echo per session: {'sess_A': 'echo[AAA]', 'sess_B': 'echo[BBB]'}
addendum A -> own prompt: True
addendum B -> own prompt: True
```
（`data/` 自检库跑完即删，工作树不留残留。）

### A11–A14 — addendum2 新增验收（原始回显）

**A11 — 静态取证（AST，非字符串计数）**：`_run_stream` 内两名字不再是 `nonlocal`；外层循环体不再对这两个名字赋值。

```
$ ./.venv/Scripts/python.exe -c "<AST: 收集 ast.Nonlocal 节点 + 全部 Name(Store) 及其所属函数>"

=== A11.1: nonlocal decls mentioning the two names, anywhere ===
  nonlocal decls referencing ['invalidate_agent', 'invalidation_reason'] -> []
  A11.1 PASS(no nonlocal): True

=== A11.2: every Store to those names, with enclosing function ===
  line 899  invalidate_agent       in _run_stream
  line 900  invalidation_reason    in _run_stream
  line 907  invalidate_agent       in _run_stream
  line 908  invalidation_reason    in _run_stream
  line 910  invalidation_reason    in _run_stream
  line 919  invalidation_reason    in _run_stream
  line 923  invalidation_reason    in _run_stream
  line 926  invalidation_reason    in _run_stream
  all stores inside _run_stream: True
  stores NOT in _run_stream: []

=== A11.3: first statements of _run_stream ===
  [0] L899 invalidate_agent = False
  [1] L900 invalidation_reason: str | None = None
  [2] L901 _agent = agents.get(session_id)

=== A11.4 (corrected): the enclosing block that directly contains def _run_stream ===
  enclosing block node: If line 577
  def _run_stream at L898, index 43 of 46 statements in that block
  stores to the two names in that block before the def -> []
  A11 outer-body-clean: True

=== A11.5: source lines 890-901 (verbatim, def region) ===
  890:                     # Stream agent response in a background task.
  891:                     # NB: invalidate_agent / invalidation_reason are *locals*
  892:                     # of _run_stream, NOT outer cells shared through nonlocal.
  893:                     # One _run_stream task per prompt runs concurrently with
  894:                     # the others on this connection, so a shared cell let one
  895:                     # stream's stop verdict decide a *different* session's
  896:                     # teardown — and, since 2.2 deregistered that innocent
  897:                     # session from _active_agents as well.
  898:                     async def _run_stream(session_id: str, prompt_text: str):
  899:                         invalidate_agent = False
  900:                         invalidation_reason: str | None = None
  901:                         _agent = agents.get(session_id)
AST ok
```

**关于 A11.5 与 A11.1 的口径澄清**：L891–897 是注释（`#` 开头），其中**提及**了 `nonlocal` 一词；但 AST 里 `ast.Nonlocal` 节点数 = **0**（A11.1 `[]`），即"提及"不是"声明"。因此 A11 用 AST 判定（`ast.Nonlocal` 存在性 + `Name(Store)` 的所属函数），不用字符串搜索，避免被注释误判。

→ **A11 PASS**（三处子断言全绿：非 nonlocal、外层块在 `def` 前无赋值、体内首两条即局部赋值）

**A12 — 行为取证（本包最核心的新增证据）**：同一连接两个会话并发流，令其中一个（`sess_B`，即该连接的 stop 跟踪器指向的那个）以 stop 结束 —— **只有它**的 agent 被销毁，另一个（`sess_A`）不受影响、仍在 `_active_agents`、仍继续收帧。

```
$ ./.venv/Scripts/python.exe -u C:/Users/user001/AppData/Local/Temp/p2_a12_harness.py
=== A12: two concurrent sessions, stop one ===
  both sessions streaming: ['sess_A', 'sess_B']
  _active_agents while both streaming: ['sess_A', 'sess_B']
  teardowns so far: []
  sent WS stop (targets connection tracker = sess_B)
  frames after stop: [('assistant', 'sess_B'), ('assistant', 'sess_A'), ('status', 'sess_B'), ('done', 'sess_B'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('assistant', 'sess_A'), ('status', 'sess_A'), ('done', 'sess_A')]
  A frames after stop (proves A unaffected): ['assistant', 'done', 'status']
  destroyed agents (tagged by prompt): ['BBB']
  _active_agents final: ['sess_A']
  A done frame: True  B done frame: True
  A assistant frames: 11  B assistant frames: 1
  A12 only-B-destroyed: True   A-alive-in-_active_agents: True   A-still-receiving: True
=== A13: single session stop (regression) ===
  streaming, _active_agents: ['sess_A']
  after stop -> teardowns: ['AAA']  _active_agents: []
  done frame present: True
  A13 single-session stop still destroys own agent: True
RESULT A12=PASS A13=PASS
```

harness 说明：fake agent 的 `__aexit__` 会把它**实际流过的 prompt** 记入 `DESTROYED`（`AAA`=sess_A，`BBB`=sess_B），因此销毁记录能直接指认"被拆的是哪个会话的 agent"，不会张冠李戴。`sess_A` 在 stop 之后仍收到 11 个 `assistant` 帧 + `done`，`_active_agents final` 保留 `sess_A`。

**A12 判别力对照（证明该断言真的抓得住缺陷、不是恒绿）**：把 `ws.py` 临时还原成修订前的 `nonlocal` 形态（外层 891–892 赋值 + 体内 `nonlocal` + 无局部变量），同一 harness 立即转红：

```
=== A12: two concurrent sessions, stop one ===
  destroyed agents (tagged by prompt): ['BBB', 'AAA']
  _active_agents final: []
  A12 only-B-destroyed: False   A-alive-in-_active_agents: False   A-still-receiving: True
=== A13: single session stop (regression) ===
  after stop -> teardowns: ['AAA']  _active_agents: []
  A13 single-session stop still destroys own agent: True
RESULT A12=FAIL A13=PASS
```

修前：**只 stop 了 B，A 的 agent 也被销毁**（`['BBB','AAA']`）、`_active_agents` 被清空 —— 正是 §4.8 预测的"方向二"。随后从备份还原并复验（AST：998 行、`_run_stream` 首三条语句 = Assign/AnnAssign/Assign、`ast.Nonlocal` 数 = 0），还原态重跑 harness 得 `A12=PASS A13=PASS`（上方回显即还原态）。还原校验以**内容/AST 为准**（Read 原文 + ast 双重确认），未依赖 md5（下见说明）。

> 说明（如实记录）：还原前记录的备份 md5 为 `7052a153540f60e31e3343f7fd1e41a3`，还原后重算为 `be13714dc29056518058d2cb2a820d3a`，两者不一致。我无法确证原因（该值系压缩前上下文所记，可能采自不同的中间态）；因此**没有**用 md5 断言还原成功，而是改用"Read 原文逐行比对 + `ast.parse` + `ast.Nonlocal` 计数 + harness 行为回显"四重证据确认当前 `ws.py` 就是修订后（已修复）的版本。

**A13 — 回归（单会话 stop 仍销毁自己的 agent）**：见上方 harness 第二段，`after stop -> teardowns: ['AAA']  _active_agents: []`、`done` 帧照常 —— 非"永不销毁"。

**A14 — 回归（`pytest` 失败数仍 ≤16）**：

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
16 failed, 168 passed, 1 skipped, 1 warning in 21.08s
```

失败清单与基线逐条一致（同一 16 项），无新增失败。

→ **A11 PASS / A12 PASS（含判别力对照）/ A13 PASS / A14 PASS（16 ≤ 16）**

### A5 / A6 — 用 in-process TestClient 自验（未起 8000 服务，见 §3 偏离 1）

```
$ ./.venv/Scripts/python.exe - <<'EOF'   # create_rest_router + TestClient.get("/preview")
get_project_root() = D:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project
get_meipass()      = None
A5  C:/Windows/win.ini                           -> 403
A6  <root>/README.md                             -> 200
OUT <root>/../nope.json                          -> 403
OUT C:/Users/user001/.claude/settings.json       -> 403
IN  <root>/your_agent/service/ws.py              -> 200
IN  <root>/logs/agent.log                        -> 200
ESC <root>/../../x.md                            -> 403
```

→ **A5 PASS（403）/ A6 PASS（200）** — 但**未用 uvicorn + curl 跑过**，属"已尽力自验、仍需验证方复跑"。

### 行为级补充自验（非验收项，但直接支撑 2.2/2.3/2.4/2.7/2.8）

```
2.4 elapsed=2.00s (expect ~2.0, NOT 30)  fast_received=[{'type': 'probe'}]  slow_discarded=True
2.2 kill-attempts: first_stop=1 second_stop=2 (expect 1 and 2)  entry_retained=True
2.3 alive (rc=None, poll=None)     -> killed=True (expect True) p.killed=True
2.3 stale-dead (rc=None, poll=0)   -> killed=False (expect False) p.killed=False
2.3 dead  (rc=0, poll=0)           -> killed=False (expect False) p.killed=False
2.3 no poll() (rc=None)            -> killed=True (expect True) p.killed=True
2.3 no process at all              -> killed=False (expect False) p.killed=None
```
（2.4：慢 socket 30s 不发，广播仍在 2.00s 内返回，快 socket 收到帧，慢 socket 已被 discard。2.2：同会话两次 `request_stop` 都真正尝试 kill（1→2），条目保留。）

2.8（同一连接、同一 session 连发两条 prompt，慢 agent 2.5s）：

```
2.8 setup: ['status']
2.8 mid-stream agent teardowns before 2nd prompt (expect 0): 0
   [after-2nd-prompt] busy frame raw = {'type': 'busy', 'session_id': 'sess_p2_a'}
2.8 frames after 2nd same-session prompt: ['assistant', 'busy', 'status', 'done']
2.8 -> busy received                          : True
2.8 -> first turn still produced assistant    : True
2.8 -> first turn still ended with done       : True
2.8 -> no error frame                         : True
2.8 -> mid-stream teardowns after refusal (0) : 0
```

2.7（同一连接、两个会话并发流，fake agent 回显自己收到的 prompt，可检出串线）：

```
    {'type': 'status', 'session_id': 'sess_A', 'running': True}
    {'type': 'status', 'session_id': 'sess_B', 'running': True}
    {'type': 'assistant', 'text': 'echo[AAA]', 'session_id': 'sess_A'}
    {'type': 'assistant', 'text': 'echo[BBB]', 'session_id': 'sess_B'}
    {'type': 'status', 'session_id': 'sess_A', 'running': False}
    {'type': 'done', 'session_id': 'sess_A'}
    {'type': 'status', 'session_id': 'sess_B', 'running': False}
    {'type': 'done', 'session_id': 'sess_B'}
2.7 echo per session: {'sess_A': 'echo[AAA]', 'sess_B': 'echo[BBB]'}
2.7 busy frames (expect none)          : []
```

### 白名单合规

```
$ git status --porcelain
 M desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe
 M desktop/src/components/ContextIndicator.tsx
 M vscode-extension/your-agent-latest.vsix
 M your_agent/core/agent.py
 M your_agent/core/config.py
 M your_agent/service/app.py
 M your_agent/service/models_router.py
 M your_agent/service/session_manager.py
 M your_agent/service/ws.py
 ...
$ git diff --stat -- your_agent/service/ws.py your_agent/service/models_router.py
 your_agent/service/models_router.py |  76 ++++++++++++++++++--
 your_agent/service/ws.py            | 134 ++++++++++++++++++++++++++++--------
 2 files changed, 174 insertions(+), 36 deletions(-)
```

**我改动的只有白名单内两个文件。** 其余 `M` 条目（`core/agent.py`、`core/config.py`、`service/app.py`、`service/session_manager.py`、`desktop/src/components/ContextIndicator.tsx`、sidecar exe、vsix）**不是我改的** —— 本工作树被 W2 并行 agent / 其它包共享，这些文件在我作业期间由其它 agent 改动（与 P2 同波次并行、文件面不重叠）。我未触碰 `tests/**`、`desktop/**`、`app.py`。

**交付前最后一次 `git status --porcelain`（上方那批发现在作业期间由其它 agent 又把改动撤回了）：**

```
 M desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe
 M vscode-extension/your-agent-latest.vsix
 M your_agent/service/models_router.py
 M your_agent/service/ws.py
?? .vite/ ... ?? docs/superpowers/orchestration/ ...
```

即当前工作树上只剩 **白名单内两个文件** 由我改动；自检脚本临时产生的 `data/_p2_selftest.db`、`data/_p2_ws_selftest.db` 已删除（`data/` 目录整个移除，原始 `git status` 中不存在该目录）。在该最终树态上重跑 A4：`16 failed, 168 passed, 1 skipped in 25.30s`（与 §2 一致）。

---

## 3. 未做 / 偏离（必须存在）

1. **A5/A6 未用真实服务 + curl 验证。** 任务 §3 注明"服务启停由验证方负责"，且头部禁止我 kill 占用 8000 端口的进程。为不碰该端口，我用 `create_rest_router` + `TestClient` 在进程内打同一路由（回显见 §2）。结论一致（403/200），但**严格按验收口径（`curl` 真实服务）仍属未自验**，请验证方复跑。
2. **2.8 的守卫位置偏离任务文字描述。** 任务 §2.8 描述的是修改"新 prompt 落在 `_streaming_sessions` 中"的**既有分支**（原第 818 行处）。我先按原位实现并做了端到端验证，结果发现原位实现**仍会杀旧流**：该分支位于 agent build/reuse 块**之后**，而 reusing 分支会因 `not _is_agent_alive(current_agent)`（或 model/凭据变化）走 rebuild 路径执行 `await current_agent.__aexit__(...)`，把正在跑的 agent 拆掉 —— 实测 `mid-stream teardowns` = 1。因此把守卫上移到 build/reuse 块**之前**（现第 781 行）。上移后实测 `mid-stream teardowns` = 0，且 `assistant`/`done` 帧照常，验收标准 A9 仍满足。**副作用**：被拒绝的 prompt 仍会走 `ensure_session` + `save_message`（用户输入留在 DB，刷新后不丢），但不会再触发任何 agent 工作。这是我主动做的实现选择，不是任务授权范围外的新功能。
3. **A4 基线与任务给出的数字有出入（如实报告，未改验收标准）。** 任务 §3 写基线 `168 passed / 16 failed / 1 skipped`；但基线快照文件 `reports/pytest-baseline-failures.txt` 实际列了 **17** 行 `FAILED`。我做了对照实验（把两个文件 `git checkout --` 回滚后跑全量）：得到 `17 failed, 167 passed, 1 skipped`，比任务给定基线**多 1 个**（`test_websocket_prompt_new_session`）。该对照实验是在**其它 agent 已改动 `app.py`/`session_manager.py`/`core/*.py` 的共享工作树上**跑的，因此不能当作干净基线，仅作参考。**我的交付态实测为 `16 failed, 168 passed, 1 skipped`，满足"≤16"硬门禁。**（回滚用的备份为 `cp` 复制后再 `git checkout --`，已用 md5 校验还原，见 §2 后续静态检查全绿。）
4. **`prompt_text` 晚绑定 —— 已由编排方裁决为真缺陷并修复（addendum）。** 我原先把"`_run_stream(session_id: str, prompt_text: str)`"当作偏离 A7 字面口径而刻意不做，编排方实读复核后裁定它是真缺陷（F-4 只关了一半），并扩大了 A7。现已按最小改动修复：签名加 `prompt_text: str` 参数、第 900 行改用参数、第 955 行 `asyncio.create_task(_run_stream(new_session_id, prompt_text))`；并按编排方第 3 步要求做了闭包读的逐变量复核（§4.7），**安全的可变容器引用一律保留未改**。详见 §4.2、§4.7。此条从"未做"转为"已做"。
5. **未动**：`tests/**`、`desktop/**`、`app.py`、`your_agent/service/ws.py.txt`（见 §4）。未 `git commit`。
6. **无 NEEDS-WHITELIST-EXPANSION**：本包所有改动均在白名单内完成（含 addendum），不需要扩展。
7. **addendum 未扩面的自我约束**：编排方第 3 步明确"不要为了凑数去改安全的引用"，我**没有**把 `agents`/`agent_models`/`_streaming_sessions`/`_stream_and_forward`/`websocket` 改成参数（A7e 反向断言已锁死这一点）。复核中发现的另一处**同类但不同机制**的缺陷（`invalidate_agent`/`invalidation_reason` 的 `nonlocal` 跨流共享）先只上报待裁决 —— **编排方 addendum2 已裁决为真缺陷，本轮已修**（见 §1 行 2.11、§4.8），新增 A11–A14 取证见 §2。

---

## 4. 遗留不确定项

### 4.1 §2.7 逐处判定清单（本次交付的核心要求）

先纠正任务包一处事实：任务 §1 F-4 写"`_drain_stream` 内还有一处 `_session_warnings.pop(new_session_id, None)`"。实读代码（改前第 461 行原文）：该行位于 **`_stream_and_forward`**（现 `async def` 在 L472），不在 `_drain_stream`。`_drain_stream`（现 `async def` 在 **L372**）**自身不含任何 `new_session_id` 引用**，它本来就用参数 `session_id`。已按实际位置修复。

**判定口径**：本次会话（stream 自己的会话）→ 用参数 `session_id`；当前活跃会话（连接级循环变量，标识"最后一条 prompt"）→ 保留 `new_session_id`。

| # | 位置（实际读到的行） | 原文 | 判定 | 处置 |
|---|---|---|---|---|
| 1 | `_stream_and_forward` 第 492 行 | `stored_warning = _session_warnings.pop(session_id, None)` | **本次会话** | ✅ 已改（原为 `new_session_id`） |
| 2 | `_drain_stream` 全体（现 L372 起至 `_stream_and_forward` 前） | 无 `new_session_id` 引用 | — | 无需改（任务包此处描述有误） |
| 3 | `_run_stream` 第 894 行 | `async def _run_stream(session_id: str, prompt_text: str):` | — | ✅ 新增两个入参（`prompt_text` 于 addendum 追加） |
| 4 | 第 896 行 | `_agent = agents.get(session_id)` | **本次会话** | ✅ 已改（原 `_sid`） |
| 5 | 第 900 行 | `ok = await _stream_and_forward(_agent, prompt_text, session_id)` | **本次会话**（两个实参都必须是本次会话的） | ✅ 已改：`session_id` 原 `_sid`；`prompt_text` 原读外层循环变量，addendum 改为参数 |
| 6 | 第 917 行 | `if is_stop_requested(session_id):` | **本次会话** | ✅ 已改（原 `_sid`） |
| 7 | 第 919 行 | `logger.info("Stream aborted by stop for session %s: %s", session_id, e)` | **本次会话** | ✅ 已改 |
| 8 | 第 922 行 | `logger.exception("Unexpected stream error for session %s: %s", session_id, e)` | **本次会话** | ✅ 已改 |
| 9 | 第 928 行 | `_streaming_sessions.discard(session_id)` | **本次会话** | ✅ 已改 |
| 10 | 第 930 行 | `{"type": "status", "session_id": session_id, "running": False}` | **本次会话** | ✅ 已改 |
| 11 | 第 934 行 | `StreamMessage(type="done", session_id=session_id)` | **本次会话** | ✅ 已改 |
| 12 | 第 936 行 | `logger.info("WS sent done session=%s", session_id)` | **本次会话** | ✅ 已改 |
| 13 | 第 938 行 | `logger.warning("WS failed to send done session=%s", session_id, exc_info=True)` | **本次会话** | ✅ 已改 |
| 14 | 第 944 行 | `agents.pop(session_id, None)` | **本次会话** | ✅ 已改 |
| 15 | 第 945 行 | `agent_models.pop(session_id, None)` | **本次会话** | ✅ 已改 |
| 16 | 第 951 行 | `set_active_agent(session_id, None)` | **本次会话** | ✅ 新增（2.2 联动清理） |
| 17 | 第 952 行 | `logger.info("agent destroy session=%s reason=%s", session_id, invalidation_reason)` | **本次会话** | ✅ 已改 |
| 18 | 第 953 行 | `logger.info("stream done session=%s success=%s", session_id, not invalidate_agent)` | **本次会话** | ✅ 已改 |
| 19 | 第 955 行 | `asyncio.create_task(_run_stream(new_session_id, prompt_text))` | — | ✅ 在创建点显式绑定两个标量（`prompt_text` 于 addendum 追加） |
| 20 | 第 605 行 | `new_session_id = raw.get("session_id") or _generate_session_id()` | **外层循环变量（当前活跃 prompt）** | ⛔ 保留（定义处） |
| 21 | 第 616–876 行（prompt 作用域内全部 30 处：`clear_stop_flag`、`ensure_session`、`count_messages`、`save_message`、`session_auto_model`、`agents`/`agent_models`/`agent_creds`、`set_active_agent`、`_title_tasks`、busy 守卫、status 广播…） | 同上 | **当前活跃 prompt** | ⛔ 保留（它们本就在"处理这条 prompt"的同步作用域内，非闭包体） |
| 22 | 第 888 行 | `session_id = new_session_id  # track last active session for stop/disconnect` | **连接级"最后活跃会话"跟踪器**（`elif msg_type == "stop"` 与断连 finally 用它） | ⛔ 保留语义：这是连接级状态，不应被 stream 会话污染 |
| 23 | 第 778 行 | `lambda _t, _sid=new_session_id: _title_tasks.pop(_sid, None)` | — | ✅ 新写代码主动用默认参数绑定，避免新引入 late-binding |

机器校验（AST 口径，见 §2(b)）：`_run_stream` 函数体内对"会被重绑定的外层标量"的直接引用 = **0 处**（`prompt_text`/`new_session_id`/`_sid`/`config`/`model` 全 0）；对可变容器的引用 **5 处保留**。

### 4.2 `prompt_text` 晚绑定 —— 已由编排方裁决为真缺陷并已修复（addendum）

- 原缺陷位置：`ws.py` 第 900 行 `ok = await _stream_and_forward(_agent, prompt_text, session_id)`，`prompt_text` 来自第 578 行 `prompt_text = raw.get("text", "")`（外层循环变量），而 `_run_stream` 由第 955 行 `asyncio.create_task(...)` 派成**游离任务** → 与 `_sid` 属性完全同类。
- **裁决**：编排方实读复核后确认为真缺陷（"F-4 只关了一半"），并要求修复 + 扩大 A7。
- **修复（最小改动，3 处）**：
  1. 第 894 行签名 → `async def _run_stream(session_id: str, prompt_text: str):`
  2. 第 900 行 → 引用函数参数 `prompt_text`（形参同名即遮蔽外层变量，无需改调用表达式）
  3. 第 955 行 → `asyncio.create_task(_run_stream(new_session_id, prompt_text))`
- 验证：AST 闭包读集合已不含 `prompt_text`（§2(b) `A7b leaked={}`）；并发双会话回显实验仍为 `{'sess_A': 'echo[AAA]', 'sess_B': 'echo[BBB]'}`、两个 `done` 各自带正确 `session_id`（§2(c)）。

### 4.3 `_session_warnings` 在现网代码里根本没有写入点

`grep _session_warnings` 全仓结果：

```
your_agent\service\ws.py.txt:275:        _session_warnings: dict[str, str] = {}
your_agent\service\ws.py.txt:377:            stored_warning = _session_warnings.pop(new_session_id, None)
your_agent\service\ws.py.txt:758:                                    _session_warnings[session_id] = msg
your_agent\service\ws.py:333:        _session_warnings: dict[str, str] = {}
your_agent\service\ws.py:492:            stored_warning = _session_warnings.pop(session_id, None)
```

活代码 `ws.py` 只有声明与读取，**没有赋值点**；唯一写入点 `_session_warnings[session_id] = msg` 仅存在于镜像文件 `your_agent/service/ws.py.txt:758`。所以 §2.7 在该处的修复目前是**防御性**的（路径当前不可能命中）。同时注意：`ws.py.txt` 是与 `ws.py` **不同版本**的旁挂镜像（行数/内容差异明显），它仍含 `new_session_id` 的缺陷写法。`ws.py.txt` 不在我的白名单内，**未改动**，请编排者确认是否需要重跑导出（CLAUDE.md 记忆：改 `ws.py` 后本机 `.py.txt` 镜像需重导出）。

### 4.4 `clear_active_agent()` 在断连 finally 的语义（任务已知风险 #1，已按指定实现）

任务 §2.6 明确要求此处用 `clear_active_agent()`（kill 全部 + 清空全局表）。需知悉：`_active_agents` 是**进程级全局**，因此窗口 B 断开连接时会连带 kill 窗口 A 的 agent —— 这正是 S-5 ② "跨连接越权" 的同一根因，本轮按任务指定语义接受，未扩展改动面。若下一周期引入 SessionRuntime，建议把 `_active_agents` 的所有权改成连接级。

### 4.5 `_active_agents` 的清理覆盖面（2.2 联动）

- 已覆盖：agent 销毁/失效路径（第 951 行 `set_active_agent(session_id, None)`）、连接断开（`clear_active_agent()`）、app 关闭（原有 `clear_active_agent()`）。
- **未覆盖（刻意）**：agent 正常跑完但被复用/保留的会话 —— 条目会一直留到该会话被销毁或断连。这是"并行会话各留一个活 agent"设计的应有语义，不是 F-3 的只增不减；`_active_agents` 现在最多随**同时打开的会话数**增长，不再无界。
- 未做实证：`request_stop` 改为 `get` 后，REST `/stop` 对同一会话可重复生效（行为级已验证 kill 尝试 1→2）；但**跨窗口越权 kill**（窗口 A 通过 `/stop` 打到窗口 B 的全局条目）本轮**未修**，属 S-5 ② 的完整方案，本包范围外。

### 4.6 其他

- `kill_agent_subprocess` 的 `poll()` 语义变更：若某 transport 的 `poll()` 在 `returncode is None` 时返回非 None，则本实现**不再 kill**（判定为已死）。这是 2.3 "加固"的题中之义，但属行为变更；anyio `Process` 无 `poll()`，实际链路（`.venv` 里的 SDK）行为与改前一致。
- `/preview` 在允许根**内部**的 `logs/agent.log`、`.claude/*` 仍返回 200（实测见 §2）。任务列出的越权样本指向的是**另一个安装根**（`C:\Users\user001\AgentGrap\...`），已 403；若意图是连工程根内的日志/配置也要屏蔽，需要额外 deny-list —— 超出本包 2.5 的"允许根目录"口径，未做。
- `_title_tasks` 现在是模块级全局：某连接断开后其未完成的 `_auto_title` 任务仍会跑完（它只用 `session_manager` + `broadcast_ws_json`，不持有 websocket 语义），属可接受；若要求断连即取消，需把任务注册到连接作用域。
- 前端尚未识别 `busy` 帧（P3 负责）——本轮只发帧，用户侧目前看到的是"没有新响应"，符合任务风险 #4 的约定。
- **跨包契约保持（对验证方有用）**：P1 在其报告中声明依赖"`ws.py` 现有 `except AgentError` 会自动把新增的 `StreamIdleTimeoutError` 转成 `type="error"` 帧"。我本次重构**完整保留了 `_run_stream` 内的 `except AgentError as e:` 分支**（仅把分支体里的 `_sid` 换成 `session_id`），该契约未被我破坏（分支现位于第 913–915 行）。P1 报告亦确认其未触碰 `ws.py`/`models_router.py`，两边无文件面冲突。

### 4.7 addendum 逐变量判定表：`_run_stream` 体内读取的全部非局部名字

**取证方式**：`ast` 解析 `ws.py` → 定位 `create_ws_router.ws_chat._run_stream` → 收集体内全部 `Name(Load)`，剔除
（a）自身形参 `session_id`/`prompt_text`、（b）`nonlocal` 声明名、（c）自身局部（`_agent`/`ok`）、（d）模块级名字（`logger`/`StreamMessage`/`is_stop_requested`/`broadcast_ws_json`/`set_active_agent`/`BudgetExhaustedError`/`AgentError`/`json` 等）、（e）内建名、（f）`except ... as e` 的 `e`（局部）。
**判据**：名字在 `ws_chat` 作用域内的绑定行缩进 = 16 空格 ⇒ 位于主 `async for` 循环体内 ⇒ **每次迭代被重新赋值** ⇒ 晚绑定风险。

机器回显（§2(b) 同一次运行）：

```
closure reads (from ws_chat scope) :
  name=_stream_and_forward   read_at=[900]        binds=(ws_chat param)   REBOUND=False -> KEEP_REF
  name=_streaming_sessions   read_at=[928]        binds=['L335(indent=8)'] REBOUND=False -> KEEP_REF
  name=agent_models          read_at=[945]        binds=['L327(indent=8)'] REBOUND=False -> KEEP_REF
  name=agents                read_at=[896, 944]   binds=['L326(indent=8)'] REBOUND=False -> KEEP_REF
  name=websocket             read_at=[906,915,933,924] binds=(ws_chat param) REBOUND=False -> KEEP_REF
```

| 变量名 | 类型 | 是否会被重绑定 | 判定 | 处理 |
|---|---|---|---|---|
| `session_id` | str（**形参**） | 否（任务级固定） | 本次会话标识 | ✅ 已参数化（原 `_sid` 闭包别名） |
| `prompt_text` | str（**形参**） | 否（任务级固定） | 本次会话的 prompt | ✅ **addendum 参数化**（原先读外层，缩进 16 的循环内赋值） |
| `_agent` | Agent | 否（函数内局部） | 本次会话的 agent | ✅ 局部变量（原 `agents.get(_sid)` 结果） |
| `ok` | bool | 否（函数内局部） | 本轮结果 | ✅ 局部变量 |
| `invalidate_agent` | bool | **否**（addendum2 后为 `_run_stream` **函数局部**，每个任务独立；已删除 `nonlocal`） | 见 §4.8 —— 原为**跨任务共享单元**（晚绑定家族、机制不同），已内部化 | ✅ **已改：函数局部变量**（A11/A12 锁定） |
| `invalidation_reason` | str \| None | **否**（同上） | 同 §4.8 | ✅ **已改：函数局部变量**（A11/A12 锁定） |
| `agents` | dict[str, Agent] | 否（L326 定义一次，只做增删改查） | **可变容器，读引用安全** | ✅ 保留引用（A7e 锁定） |
| `agent_models` | dict[str, str] | 否（L327 定义一次） | **可变容器，读引用安全** | ✅ 保留引用（A7e 锁定） |
| `agent_creds` | dict[str, tuple] | 否（L328 定义一次） | 体内**未被读取**（0 次） | — 无需处理 |
| `session_auto_model` | dict[str, str] | 否（L331 定义一次） | 体内**未被读取**（0 次） | — 无需处理 |
| `_session_warnings` | dict[str, str] | 否（L333 定义一次） | 体内**未被读取**（0 次，只被 `_stream_and_forward` 读） | — 无需处理 |
| `_streaming_sessions` | set[str] | 否（L335 定义一次） | **可变容器，读引用安全** | ✅ 保留引用（A7e 锁定） |
| `_prompt_queues` | dict | 否（L336 定义一次） | 体内**未被读取**（0 次） | — 无需处理（且全文件未被使用，疑似历史残留） |
| `websocket` | WebSocket（`ws_chat` 形参） | 否 | 连接对象，本就是连接级 | ✅ 保留引用 |
| `_stream_and_forward` | 闭包函数对象 | 否（L472 定义一次） | 函数对象不可变绑定 | ✅ 保留引用 |
| `config` | AgentConfig | 是（缩进 16，每轮重建） | 体内**未被读取**（0 次） | — 无需处理（已被 `_auto_title` 按实参取走） |
| `new_session_id` | str | 是（缩进 16） | 体内**未被读取**（0 次） | — 已由 `session_id` 形参取代 |

**结论**：`_run_stream` 体内**不存在**对"会被重绑定的外层标量"的直接引用（A7b：`leaked={}`）；对可变容器的 3 处引用（`agents`/`agent_models`/`_streaming_sessions`）与 2 处不可变绑定（`websocket`/`_stream_and_forward`）**原样保留**，未为凑标准而改（A7e 反向断言）。§4.8 的 `nonlocal` 对已由编排方裁决为真缺陷并修复，现为 `_run_stream` 函数局部（本表上两行，A11/A12 锁定）。

### 4.8 `invalidate_agent` / `invalidation_reason` 用 `nonlocal` 被并发 stream 共享 —— 已由编排方裁决为真缺陷并修复

（与 §4.2 属**同一缺陷家族**——游离任务读取/写入外层可变单元——但机制不同：不是"意外读到循环变量"，而是**显式 `nonlocal` 共享单元**。我在 addendum1 的最小改动清单外发现它，先按纪律上报待裁决；编排方 addendum2 实读复核后裁决为真缺陷，本轮已修。）

**修订前实读证据（第 891–892 行 / 895 行 / 902 行 / 939 行…，均为主循环缩进 16 的每次迭代重置）：**

```
891:                    invalidate_agent = False                     # 外层：每次 prompt 起始重置
892:                    invalidation_reason: str | None = None
894:                    async def _run_stream(session_id: str, prompt_text: str):
895:                        nonlocal invalidate_agent, invalidation_reason # 声明共享外层单元
...
902:                                invalidate_agent = True            # 写：共享单元
939:                            if invalidate_agent:                   # 读：共享单元
```

**危害**：同一连接上两个会话并发流时，两个 `_run_stream` 任务共用**同一个** `invalidate_agent` 单元。
- 方向一：第 891 行在**每次 prompt 起始**重置为 `False` — 会话 B 开始时会抹掉会话 A 刚置上的失效标记 → A 的 agent 该销毁却没销毁（下次复用死 agent）。
- 方向二：A 置 `True` 后，B 的 `finally` 第 939 行读到 `True` → **B 会拆掉自己健康的 agent**，并（因本包新增的第 951 行）把 B 从 `_active_agents` 一并注销。
- 即：本包 2.2/2.6 的清理修复**放大了**这条既有缺陷的影响面（原先只多留个死引用，现在会连带错误注销）——因此编排方裁定"不允许让目标场景（并行会话）比改前更糟"，必须本轮修。

**已执行修法（3 行，纯内部化，无外部依赖，对外语义零变化）**：

```diff
-                    invalidate_agent = False                  # ← 外层两行删除
-                    invalidation_reason: str | None = None
                     # Stream agent response in a background task.  (注释保留)
                     async def _run_stream(session_id: str, prompt_text: str):
-                        nonlocal invalidate_agent, invalidation_reason
+                        invalidate_agent = False
+                        invalidation_reason: str | None = None
                         _agent = agents.get(session_id)
```

现处：外层第 891–897 行仅剩注释（`invalidate_agent = False` / `invalidation_reason: str | None = None` 两行已删除）；`_run_stream` 体内第 899/900 行为函数**局部变量**（首两条语句），`nonlocal` 声明已删除。

**"无其它读取点"的取证方式（复述）**：对整份 `ws.py` 做 AST 遍历 —— (a) 收集所有 `ast.Nonlocal` 节点，与 `{invalidate_agent, invalidation_reason}` 求交 → 空集（`nonlocal` 已彻底消失）；(b) 收集所有 `Name(Store)` 且 `id` 属于这两个名字的节点，逐个回溯其**所属函数**（沿 parent 链上溯到最近的 `FunctionDef`/`AsyncFunctionDef`）→ 全部 8 处（L899/900/907/908/910/919/923/926）所属函数均为 `_run_stream`，**`_run_stream` 之外 0 处**；(c) 定位"直接包含 `def _run_stream` 的那个语句块"，检查其 `def` 之前的语句 → 0 处赋值。三路互证 ⇒ 内部化对外语义不变。原始回显见 §2 A11.1/A11.2/A11.4。

**验证**：AST 静态（§2 A11）+ 并发双会话行为（§2 A12，`destroyed agents: ['BBB']`、`_active_agents final: ['sess_A']`）+ 单会话回归（§2 A13）+ `pytest` ≤16（§2 A14）；并用"还原到修前形态 → harness 转红 `A12=FAIL`"证明该断言具备判别力（§2 A12 判别力对照）。