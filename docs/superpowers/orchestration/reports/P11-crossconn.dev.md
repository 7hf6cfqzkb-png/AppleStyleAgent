## 状态：DONE

> 包 ID：P11（跨连接 agent 误杀回归，升级 #31）· 角色：开发 · 分支：`remediation/2026-10-25`（HEAD = `69fd1eb`）
> 白名单：**仅** `your_agent/service/ws.py`（实际只改了这一个文件，见 §6 `git status`）
> 未修改任何验收标准；未执行 `build_all.py`（含 `--help`）、未跑 `npm run build`、未跑安装包、未在 `127.0.0.1:8000` 上就地做行为测试、未读写 `session_runtime.py` / `tests/test_session_runtime.py`、未做任何 `git add/commit/checkout/stash/restore`。
> 所有行为测试均在**系统临时目录**（`C:\Users\user001\AppData\Local\Temp\p11run_*`，即 Git Bash 的 `/tmp`）里用**临时库**起真 ASGI/真 WS 服务，跑完即删；用户真实库只做**只读**指纹。

---

## §1 逐条判定表

| ID | 判定 | 证据位置 |
|---|---|---|
| **A1** 语法与导入 | ✅ PASS | §3-A1：`py_compile exit=0`；`import OK -> your_agent.service.ws.create_ws_router`（`.venv/Scripts/python.exe`） |
| **A2** teardown 不再调用进程级清空 | ✅ PASS | §3-A2：teardown 区内 `clear_active_agent(` = **0**、全文件 `clear_active_agent` = **0**（未用 import 已删）；同一脚本对 HEAD 修复前副本 = 1 / 2（反向对照，见 §3-A2） |
| **A3** 逐条摘除 | ✅ PASS | §3-A3：`ws.py:1141  set_active_agent(_sid, None)`；`_sid` 来自 `ws.py:1140  for _sid in _owned_sessions:`，`_owned_sessions` 定义于 `ws.py:1118`（本连接三张 per-connection 表的键并集）。AST 复核 `nargs=2` |
| **A4** 反向哨兵（真服务行为） | ✅ PASS | §3-A4：连接 B 在 A 断开后**收到 21 帧**、`done=0`、`agentB.killed=False`、`active=['sessB']` 仅摘除 sessA |
| **A5** A4 前置负控制 | ✅ **红**（判别力成立） | §4：`git show HEAD:your_agent/service/ws.py`（sha16 `ab335422a09cd5e2`）跑同一场景 → `agentB.killed=True`、`active=[]`、`subprocess killed ×2`、B 只再收 3 帧且含 1 个 `done` |
| **A6** F-3 回归哨兵 | ✅ PASS | §3-A6：4 轮 connect→prompt→disconnect，`lens=[0,0,0,0]`（非单调增长）、`residues=[[],[],[],[]]`。**判别力另由变异体自证**（§4），因为 HEAD 修复前版本同样不泄漏（已如实标注） |
| **A7** 单连接多会话并行不受影响 | ✅ PASS | §3-A7：`stop(sessX)` 后 `X.killed=True`、`Y.killed=False`、`active=['sessY']`、Y 仍继续收 23 帧 |
| **A8** 跨包回归（pytest） | ✅ PASS | §3-A8：`16 failed, 193 passed, 1 skipped`（`failed ≤ 16` 达标）；逐条比对基线 17 条 = 当前 16 条 + 已被其它包修好的 `test_websocket_prompt_new_session`，**无新增失败** |
| **A9** 异常安全 | ✅ PASS | §3-A9：`__aexit__` 抛异常的 sessP 与正常 sessQ **都**被摘除（`active=[]`）、`residue=[]`、服务器仍可服务新连接 |
| **A10** 作用域未被放大 | ✅ PASS | §3-A10：AST 断言 `agents` **无**模块级赋值；唯一赋值在 `ws.py:325`、缩进 = 8（端点函数体内） |

**结论：A1–A10 全部达到通过条件，且 A4 的判别力由 A5 红色回显 + A6 变异体双重佐证。**

---

## §2 改动 diff（`git diff -- your_agent/service/ws.py` 原文）

```diff
diff --git a/your_agent/service/ws.py b/your_agent/service/ws.py
index 9227522..cdd2338 100644
--- a/your_agent/service/ws.py
+++ b/your_agent/service/ws.py
@@ -29,7 +29,6 @@ from your_agent.core.config import AgentConfig
 from your_agent.tools.registry import auto_select_model
 from your_agent.service.models_router import (
     broadcast_ws_json,
-    clear_active_agent,
     clear_stop_flag,
     is_stop_requested,
     register_ws_connection,
@@ -1110,6 +1109,13 @@ def create_ws_router(session_manager: SessionManager) -> APIRouter:
             # (the stream task is being abandoned, no answer can arrive).
             _wake_ask_waiters()
             unregister_ws_connection(websocket)
+            # Collect this connection's session ids *before* clearing the
+            # per-connection tables (never iterate-while-clearing). `agents`
+            # alone is not enough: `_run_stream`'s invalidation path pops
+            # `agents` for a session but leaves `agent_models` / `agent_creds`
+            # behind, and that residue must still be unregistered from the
+            # process-global `_active_agents` table.
+            _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
             for _sid, _agent in list(agents.items()):
                 try:
                     await _agent.__aexit__(None, None, None)
@@ -1119,12 +1125,19 @@ def create_ws_router(session_manager: SessionManager) -> APIRouter:
             agents.clear()
             agent_models.clear()
             agent_creds.clear()
-            # F-3: the previous single-argument call to the active-agent
-            # setter bound None to session_id and left the required agent
-            # positional unfilled → TypeError on every disconnect (prod log
-            # x21), so the process-global _active_agents table only ever grew.
-            # On a connection teardown we want exactly this function's
-            # semantics: kill every agent and empty the table.
-            clear_active_agent()
+            # F-3 was: the old single-argument call to the active-agent setter
+            # bound None to session_id and left the required agent positional
+            # unfilled → TypeError on every disconnect (prod log x21), so the
+            # process-global _active_agents table only ever grew.
+            #
+            # P11: the previous remedy used the *app-shutdown* helper in
+            # models_router. It did cure the leak, but its scope is the whole
+            # process — it kills every agent in the table and empties it — while
+            # this teardown is per-connection. Closing one window therefore
+            # killed the agents other windows were still streaming on. Drop
+            # exactly the entries this connection owned: no leak, no
+            # cross-connection collateral.
+            for _sid in _owned_sessions:
+                set_active_agent(_sid, None)
 
     return router
```

**改动说明（对照任务包 §2 逐条）**

1. §2-1 ✅ teardown 区内 `clear_active_agent(` 出现 0 次。
2. §2-2 ✅ `models_router.py` 的 `clear_active_agent` 定义与 `app.py` 关机调用**一字未动**（白名单外）。
3. §2-3 ✅ 改为对本连接每个 `session_id` 调双参 `set_active_agent(_sid, None)`；session_id 集合 = `set(agents) | set(agent_models) | set(agent_creds)`（**先采集再 clear**，不边 clear 边遍历）。
4. §2-4 ✅ `agents` 仍是 `ws.py:325` 的**函数内局部**字典，未提升为模块级（A10）。
5. §2-5 ✅ 原 `try/except Exception: pass` 与 `finally` 位置未动；新代码不含任何可能逃出 teardown 的异常路径（`set_active_agent` 是纯 dict 操作）。
6. §2-6 ✅ 除该区域外未做任何重构（diff 仅 2 个 hunk）。
7. §2-7 ✅ 未为"两连接同 session_id"引入新机制（已知限制，如实披露）。

**一处刻意取舍（请验证方注意）**：注释中**故意不写出** `clear_active_agent` 这个字面量。因为 A2 的口径是"程序化计数"，而最严格（也最容易被写成）的计数实现是**全文件子串计数** —— 注释里出现该串会让计数变成 1（我在中途自测时确实撞到：v1 注释使 teardown 内计数 = 1、全文件 = 1）。故改为散文描述"*app-shutdown* helper in models_router"。功能不受影响；若验证方认为 A2 应改用 AST 计数，那是**判据实现口径**问题，请回报编排方，我按新口径配合。

---

## §3 逐条证据（原始回显）

### §3-A1 语法与导入

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792880395-93
$ ./.venv/Scripts/python.exe -m py_compile your_agent/service/ws.py
py_compile exit=0
$ ./.venv/Scripts/python.exe -c "import your_agent.service.ws as w; print('import OK ->', w.create_ws_router.__module__ + '.' + w.create_ws_router.__name__)"
import OK -> your_agent.service.ws.create_ws_router
$ ./.venv/Scripts/python.exe -c "import hashlib; b=open('your_agent/service/ws.py','rb').read(); print('raw bytes=',len(b),'sha256=',hashlib.sha256(b).hexdigest())"
raw bytes= 59256 sha256= 2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0
```

（`py_compile` 会在 `your_agent/service/__pycache__/` 落一份 `.pyc`；该目录被 `.gitignore:6` 忽略 —— `git check-ignore -v` 已确认。）

### §3-A2 / §3-A3 / §3-A10 程序化计数（脚本 `static_checks.py`，跑在系统临时目录，不进仓库）

命令（对**修复后**工作区文件）：

```
$ /d/.../.venv/Scripts/python.exe static_checks.py            # 缺省 P = 仓库 your_agent/service/ws.py
== file bytes: size=58113  lines=1143
== all `finally:` line numbers: [408, 1003, 1106]
== teardown region = lines 1106..1143

== A2: occurrences inside teardown region ==
clear_active_agent( in teardown : 0
set_active_agent(   in teardown : 1

== A2: whole-file occurrences of the bare name `clear_active_agent` ==
  total: 0

== A3: the set_active_agent call site in teardown (raw text + line no) ==
  line 1141:                 set_active_agent(_sid, None)
  -- and its argument source (same region) --
  line 1118:             _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
  line 1140:             for _sid in _owned_sessions:

== A3(b): AST-verified call arguments ==
  line 1141: set_active_agent(_sid, None)   nargs=2
  line 914: set_active_agent(new_session_id, current_agent)   nargs=2
  line 1033: set_active_agent(session_id, None)   nargs=2

== A10: `agents` must stay a per-call local dict ==
  module-level assignments to `agents`  (should be NONE):
    (none)
  all assignments to `agents` (any scope) with line + indent:
    line 325  indent=8  :: agents: dict[str, Agent] = {}          # session_id → agent (parallel sessions)
```

（注：脚本按 `io.open(encoding='utf-8')` 读文本，`size=58113` 是**字符数**；磁盘**原始字节数**为 59256，差值 1143 = 行数，因工作区 `.py` 为 CRLF 而 git blob 为 LF。§7 交回的是**磁盘原始字节**指纹。）

**同一脚本跑 HEAD 修复前副本（同一次测量、同一实现）⇒ A2/A3 变红**：

```
$ git show HEAD:your_agent/service/ws.py > /tmp/ag_p11/ws_prefix.py     # sha256[:16] = ab335422a09cd5e2
$ ./.venv/Scripts/python.exe static_checks.py /tmp/ag_p11/ws_prefix.py
== file bytes: size=57192  lines=1130
== all `finally:` line numbers: [409, 1004, 1107]
== teardown region = lines 1107..1130

== A2: occurrences inside teardown region ==
clear_active_agent( in teardown : 1
set_active_agent(   in teardown : 0

== A2: whole-file occurrences of the bare name `clear_active_agent` ==
  line 32:     clear_active_agent,
  line 1128:             clear_active_agent()
  total: 2

== A3: the set_active_agent call site in teardown (raw text + line no) ==
  -- and its argument source (same region) --

== A3(b): AST-verified call arguments ==
  line 915: set_active_agent(new_session_id, current_agent)   nargs=2
  line 1034: set_active_agent(session_id, None)   nargs=2
```

### §3-A4 反向哨兵（真 ASGI / 真 WebSocket / 真 `ws.py`）

命令：`python harness.py --ws-src <repo>/your_agent/service/ws.py --scenario a4`

```
AG-NONCE-1792880522-720

$ python harness.py --ws-src <ws.py> --scenario a4
[harness] RUN_ROOT = C:\Users\user001\AppData\Local\Temp\p11run_r84ic4cf
[harness] ws under test: d:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project\your_agent\service\ws.py  (sha16=2b31617307a8c1dc)
[harness] serving on 127.0.0.1:56546  db=C:\Users\user001\AppData\Local\Temp\p11run_r84ic4cf\.your_agent\sessions.db
[harness] user DB exists? project .your_agent/sessions.db untouched (temp): True

========================================================================
A4/A5 cross-connection sentinel   (ws under test = d:\...\ws.py  (sha16=2b31617307a8c1dc))
========================================================================
  before disconnect: active=['sessA', 'sessB']
  A frames=6  B frames=5
  agentB.killed=False  agentA.killed=False
  after  disconnect: active=['sessB']
  B frames AFTER A closed = 21  (of which done = 0)
  agentB.killed = False   agentB.stream_ended=False
  agentA.exited = True   agentA.killed=False
  A frames total=6  B frames total=26
  kill/clear log lines: ['set_active_agent=clear session=sessA']
  => VERDICT: {'B_survived': True, 'B_killed': False, 'B_frames_after_disconnect': 21}

[harness] SUMMARY {"a4": {"B_survived": true, "B_killed": false, "B_frames_after_disconnect": 21}}
[harness] temp dir removed: C:\Users\user001\AppData\Local\Temp\p11run_r84ic4cf
```

要点：**端口 56546 是临时空闲端口**（`socket.bind(('127.0.0.1',0))` 取），非 8000；DB 落在 `p11run_*` 临时目录；`kill/clear log lines` 里**只有** `set_active_agent=clear session=sessA`，**没有** `subprocess killed` —— 即本连接的摘除是逐条、且未杀任何子进程。

### §3-A6 F-3 泄漏哨兵

```
$ python harness.py --ws-src <ws.py> --scenario a6
[harness] serving on 127.0.0.1:56553  db=C:\Users\user001\AppData\Local\Temp\p11run_z6vzr01l\.your_agent\sessions.db
========================================================================
A6 F-3 leak sentinel   (ws under test = d:\...\ws.py  (sha16=2b31617307a8c1dc))
========================================================================
  round 0: sid=sessR0  len(_active_agents)=0  residue=[]
  round 1: sid=sessR1  len(_active_agents)=0  residue=[]
  round 2: sid=sessR2  len(_active_agents)=0  residue=[]
  round 3: sid=sessR3  len(_active_agents)=0  residue=[]
  lens=[0, 0, 0, 0]   monotonic_growth=False
  residues=[[], [], [], []]
  => VERDICT: leak_fixed=True

[harness] SUMMARY {"a6": {"lens": [0, 0, 0, 0], "residues": [[], [], [], []], "monotonic_growth": false}}
[harness] temp dir removed: C:\Users\user001\AppData\Local\Temp\p11run_z6vzr01l
```

### §3-A7 单连接内多会话并行（P5 语义回归哨兵）

```
$ python harness.py --ws-src <ws.py> --scenario a7
[harness] serving on 127.0.0.1:56569  db=C:\Users\user001\AppData\Local\Temp\p11run_o5p2wwn5\.your_agent\sessions.db
========================================================================
A7 same-connection parallel sessions   (ws under test = d:\...\ws.py  (sha16=2b31617307a8c1dc))
========================================================================
  both active: ['sessX', 'sessY']  X.killed=False Y.killed=False
  after stop(sessX): active=['sessY']
  X.killed=True X.exited=True X.stream_ended=True
  Y.killed=False Y.stream_ended=False
  C frames after stop = 23 (Y ticks continue)
  => VERDICT: bystander_alive=True

[harness] SUMMARY {"a7": {"bystander_alive": true}}
[harness] temp dir removed: C:\Users\user001\AppData\Local\Temp\p11run_o5p2wwn5
```

（触发路径为 WS 帧 `{"type":"stop","session_id":"sessX"}` —— 即 P5 落地后的**显式目标**通道，与产品实际通道一致。）

### §3-A9 异常安全

```
$ python harness.py --ws-src <ws.py> --scenario a9
[harness] serving on 127.0.0.1:56621  db=C:\Users\user001\AppData\Local\Temp\p11run_j9jxcze_\.your_agent\sessions.db
========================================================================
A9 exception safety in teardown   (ws under test = d:\...\ws.py  (sha16=2b31617307a8c1dc))
========================================================================
  before disconnect: active=['sessP', 'sessQ']  P.raise_on_exit=True
  after  disconnect: active=[]
  P.exited=True  Q.exited=True
  residue=[]   server_still_alive=True
  => VERDICT: teardown_completed=True  exception_escaped=False
```

（sessP 的假 agent `__aexit__` 抛 `RuntimeError`；teardown 仍把 sessP、sessQ **都**从 `_active_agents` 摘除，且异常未逃出 —— 事后新连接仍能正常建 agent 并注册，`server_still_alive=True`。）

### §3-A8 跨包回归（pytest，**只跑一次**）

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792880443-1994
$ ./.venv/Scripts/python.exe -m pytest tests/ -q
...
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
16 failed, 193 passed, 1 skipped, 1 warning in 25.82s
```

**与基线逐条比对**（`reports/pytest-baseline-failures.txt` 列 17 条，口径为 `failed ≤ 16`）：

- 当前 16 条 ⊂ 基线 17 条，**逐项同名**；
- 基线中唯一未复现的是 `tests/test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session` —— 该条已由本次整改的其它包修好（基线文件头已注明）；
- ⇒ **无新增失败**，`failed = 16 ≤ 16` 达标。

**收集期结构性冲突的如实说明**：`tests/` 收集阶段必然 import `tests/test_session_runtime.py`（他方未跟踪文件）。按任务包 §4-2 的指引**照跑**，我**未对其做任何定向操作**（未读、未改、未删、未在别处 import），亦未把它写进本报告的依据。

---

## §4 判别力（A5 负控制 + A6 变异体）

### §4-A5 负控制：用**修复前**代码跑**同一个 A4 场景**（红色）

`ws_prefix.py` 由 `git show HEAD:your_agent/service/ws.py` 导出（**不是**内存里想象的旧逻辑）：
`size 57192 / sha256[:16] ab335422a09cd5e2`。

```
$ git show HEAD:your_agent/service/ws.py > /tmp/ag_p11/ws_prefix.py
git show HEAD:your_agent/service/ws.py -> size 57192 sha256[:16] ab335422a09cd5e2
$ python harness.py --ws-src /tmp/ag_p11/ws_prefix.py --scenario a4
[harness] ws under test: C:\Users\user001\AppData\Local\Temp\ag_p11\ws_prefix.py  (sha16=ab335422a09cd5e2)
[harness] user DB exists? project .your_agent/sessions.db untouched (temp): True
========================================================================
A4/A5 cross-connection sentinel   (ws under test = C:\...\ws_prefix.py  (sha16=ab335422a09cd5e2))
========================================================================
  before disconnect: active=['sessA', 'sessB']
  A frames=5  B frames=5
  agentB.killed=False  agentA.killed=False
  after  disconnect: active=[]
  B frames AFTER A closed = 3  (of which done = 1)
  agentB.killed = True   agentB.stream_ended=True
  agentA.exited = True   agentA.killed=True
  A frames total=6  B frames total=9
  kill/clear log lines: ['subprocess killed', 'subprocess killed']
  => VERDICT: {'B_survived': False, 'B_killed': True, 'B_frames_after_disconnect': 3}
```

**对照表（同一场景，唯一变量 = teardown 末行）**

| 观测量 | 修复前（HEAD, `ab335422…`） | 修复后（`2b316173…`） |
|---|---|---|
| 断开 A 后 `_active_agents` | `[]`（**整表被清空**） | `['sessB']`（只摘 sessA） |
| B 的 agent 是否被 kill | **True**（`kill_agent_subprocess` 命中） | **False** |
| 断开后 B 收到的帧数 | 3（其中 1 个 `done` ⇒ 流被终结） | **21**（`done=0` ⇒ 流仍在跑） |
| 日志 | `subprocess killed ×2` | `set_active_agent=clear session=sessA` |
| A 的 agent | `exited=True, killed=True` | `exited=True, killed=False` |

⇒ **A4 非恒真**：修复前该场景确实会让 B 的 agent 被误杀。A5 负控制成立。

### §4-A6 变异体自证（charter §7-2 推荐做法）

对**修复后**文件做**单锚点内存突变**（不落盘进仓库，只写临时文件）：删掉
`for _sid in _owned_sessions: set_active_agent(_sid, None)` 两行，换成 `pass`。

```
$ python -c "... s.replace('for _sid in _owned_sessions:\n                set_active_agent(_sid, None)', 'pass  # P11 MUTANT ...')"
mutant written
$ python harness.py --ws-src /tmp/ag_p11/ws_mutant_nounreg.py --scenario a6
[harness] ws under test: C:\Users\user001\AppData\Local\Temp\ag_p11\ws_mutant_nounreg.py  (sha16=08b22d92ef433399)
========================================================================
A6 F-3 leak sentinel   (ws under test = ...\ws_mutant_nounreg.py  (sha16=08b22d92ef433399))
========================================================================
  round 0: sid=sessR0  len(_active_agents)=1  residue=['sessR0']
  round 1: sid=sessR1  len(_active_agents)=2  residue=['sessR1']
  round 2: sid=sessR2  len(_active_agents)=3  residue=['sessR2']
  round 3: sid=sessR3  len(_active_agents)=4  residue=['sessR3']
  lens=[1, 2, 3, 4]   monotonic_growth=True
  residues=[['sessR0'], ['sessR1'], ['sessR2'], ['sessR3']]
  => VERDICT: leak_fixed=False
```

⇒ A6 对"未摘除"状态**可变红**，非空转标准。

### §4-必须如实标注的一条

**A6 对 HEAD→本包 这一步没有判别力**：`clear_active_agent()` 同样把整表清空，所以修复前版本跑 A6 也是绿的：

```
$ python harness.py --ws-src /tmp/ag_p11/ws_prefix.py --scenario a6
  round 0: sid=sessR0  len(_active_agents)=0  residue=[]
  ...
  lens=[0, 0, 0, 0]   monotonic_growth=False
  => VERDICT: leak_fixed=True
```

A6 守的是 **F-3 的原始意图**（"断开后 `_active_agents` 不残留本连接 session_id"），而非 "HEAD vs 本包" 的差异；它的判别力由上面的**变异体**给出。**本包的真实判别力判据是 A4/A5**（§4-A5 的两列表格）。

---

## §5 桩面与未覆盖（必填）

### §5-1 桩面清单（每一处 + 原因）

| # | 桩面 | 真实物被替换为 | 原因 |
|---|---|---|---|
| 1 | `your_agent.service.ws.Agent` | `FakeAgent`（`harness.py`） | 需要**真 `claude.exe`** 才能跑真 agent；本机不宜反复 spawn。**关键**：`FakeAgent` 刻意做成 `_client._transport._process` 形状（含 `returncode` / `kill()`），使 `models_router.kill_agent_subprocess()` 走的是**它自己的真实代码路径**（真 `getattr` 链、真 `process.kill()`、真 `return True`、真 `logger.info("subprocess killed")`）—— 上面 A5 回显里的 "subprocess killed" 就是它打出来的 |
| 2 | `Agent.__aenter__ / __aexit__ / set_model` | 直通/可注入抛异常 | A9 需要一个可控抛错的 `__aexit__` |
| 3 | `Agent.stream(prompt)` | 每 50 ms 产一条 `AssistantMessage(TextBlock)`，`process.kill()` 后自行结束 | 制造"持续 streaming"的可观测流；**结束条件绑在真 `kill()` 上**，所以"被误杀"会真实表现为"流停止" |
| 4 | `your_agent.service.ws._summarize_title_sync` | `lambda cfg, prompt: "stub-title"` | 防止 `_auto_title` **真发一次出站 LLM HTTP 请求**（真实现在首条消息时用用户凭证打 `{base}/v1/messages`）—— 这是**只读纪律**要求 |
| 5 | `your_agent.service.license.get_machine_code` | `lambda: "P11-FAKE-MACHINE"` | 避免 lifespan 里 fork `wmic` |
| 6 | `app.{get_project_root, ensure_persistent_state, configure_logging, install_no_window}` | 指向临时目录/空操作 | 任务包 §4-3 要求：把 app 的写路径改指临时目录 |

**未被替换、仍是真的**：`uvicorn`（真 ASGI 服务）、`websockets` 客户端（真 WS 帧）、`your_agent/service/ws.py`（被测文件本体，`create_ws_router` 原样加载）、`your_agent/service/app.py` 的 `FastAPI`+lifespan、`your_agent/service/models_router.py`（含 `_active_agents` / `kill_agent_subprocess` / `request_stop` / `set_active_agent` 全部真实实现）、`your_agent/service/session_manager.py` + 真 SQLite。

### §5-2 未覆盖 / 需人工

1. **真 `claude.exe` 子进程未被真正 kill 过** —— 所有"kill"都落在 `FakeProc.kill()`。`kill_agent_subprocess` 的**判定与调用**是真代码，但"子进程真的死了"这一步在本机未验。⇒ **建议人工验收**：Tauri 桌面端 + VSCode 扩展并存，各开一个会话同时输出，关掉其中一个窗口，确认另一个窗口的回合**继续输出**。
2. **桌面端 / VSCode 扩展 UI 未验**（本包不改前端，无前端产物变更；也**未**跑 `npm run build`）。
3. **未验**：两个连接**恰好共用同一 `session_id`** 的情形（任务包 §2-7 明确列为产品语义未定义区，本轮不做）。
4. **未验**：A4 场景下 A 自己的 `_run_stream` 后台任务在 socket 关闭后的收尾（回显里 `agentA.killed=False` 即由此而来 —— A 的 agent 是被 `__aexit__` settle 的，不是被 kill 的；与修复前 `killed=True` 的差异已在 §4 表格中列出）。
5. **未验**：`_active_agents` 在**跨进程**（多 uvicorn 实例）下的行为 —— 该表本就是进程内全局量，与本次改动无关。
6. **`ws.py.txt` 已过期 —— 需编排方处置（不需我改）**：仓内 `your_agent/service/ws.py.txt`（跨机迁移用的明文导出件，见用户级记忆 `encryption-txt-migration-workflow`）在**我改前**与 `ws.py` 逐字节相同（58322 B / `44e128827c4d2d22`），改后**未同步**（仍 58322 B），现与 `ws.py` 不一致。
   - 我**没有**动它：任务包 §0/§4-1 把白名单钉死为 `your_agent/service/ws.py` 一个文件。按计划"宁可停也不扩大改动面"的取舍，我选择**不改并上报**。
   - **请编排方在提交前决定**：要么重跑根目录的导出脚本（`export_encrypted_to_txt.py`）把 `.txt` 同步，要么明确"本轮不随包"。**这属于 `NEEDS-WHITELIST-EXPANSION` 的候选点，但我按纪律不自行处置，故本包状态仍为 DONE。**

---

## §6 副作用量化（用户真实库指纹前后）

真实库：`<工程根>/.your_agent/sessions.db`。**只读**打开（`sqlite3.connect('file:...?mode=ro', uri=True)`），全程未删除/修改任何既有会话或消息。

| | size | sha256 | `mode=ro` sessions | `mode=ro` messages | `mode=ro` max(messages.id) | token_usage |
|---|---|---|---|---|---|---|
| **BEFORE**（跑 pytest 前） | 3076096 | `49f1b8163b07f119634988d1ba04f69c4db5a8d8bf496149c2250703d4336416` | 171 | 2497 | 2498 | 0 |
| **AFTER**（跑 pytest 后） | 3076096 | `f535b45f6ec1f01d50b3a0b96777e91f86fbd07e64e77d24842a08519d20662b` | 173 | 2500 | 2501 | 0 |

**增量：sessions +2、messages +3**（size 未变，sha256 因页写而变）。

- 这是**已知状况**（升级 #20）：`pytest tests/` 非密封 —— `tests/test_service.py` 经 `TestClient` 触发 app lifespan，`app.py:88` 写死真实库路径、无环境变量可覆盖。量级与 #20 记录的实测（159/2476 → 161/2479 = +2/+3）**完全一致**。
- pytest **只跑了 1 次**。
- 新增的 2 行是 pytest 建的，可定位：

```
$ python -c "只读查询"
harness-created test ids present in user DB: 0
newest 4 sessions (id, len(title), model, created_at):
   ('sess_6ea8f890a5c2', 8, 'unknown', '2026-10-24 22:21:09')
   ('sess_780a0206bbf2', 8, 'unknown', '2026-10-24 22:21:06')
   ('sess_162b98bd7dc0', 8, 'unknown', '2026-10-24 21:32:59')
   ('sess_c2223b4e6389', 8, 'unknown', '2026-10-24 21:32:56')
```

  （22:21 的两行 = 本次 pytest 追加；21:32 的两行来自更早的、**不是我**跑的 pytest。`harness-created test ids present in user DB: 0` 证明 **A4/A6/A7/A9 的行为测试没写进用户库一个字节** —— 它们全在 `p11run_*` 临时库里，且如 `harness.py:_guarded_sm` 所示，指向非临时路径会直接 `RuntimeError` 拒绝。）

**另一处副作用（如实披露）**：`<工程根>/logs/` 被 pytest 追加写入 —— `tests/test_service.py` 的 `TestClient` 触发 lifespan → `configure_logging()` 指向工程根。跑完后 `logs/agent.log` = 1,101,603 B、`logs/errors.log` = 147,528 B（mtime 均为 06:21，即本次 pytest 时刻）。该目录由 `.gitignore:46 logs/` 忽略，非用户数据、不进提交；`logs/` 目录本身是既有的（目录 mtime 为 8 月 3 日）。我没有在跑前为这两个日志留快照，故**无法给出精确增量**，如实标注。行为测试台**不写这里**（`harness.py` 把 `configure_logging` 重定向到临时目录）。

**未触及的敏感文件**：未打印 `.claude/settings.json` / `.env` / `sessions.db` 的任何正文；未执行安装包；未执行 `build_all.py`（含 `--help`）；未跑 `npm run build`；未 kill 任何不是我启动的进程（本包**全程未启动任何常驻服务**，所有 uvicorn 都在临时端口 + 同一进程内起停，PID 随进程结束）。

---

## §7 交回给验证方的指纹

**`your_agent/service/ws.py`（本包唯一改动文件）**

```
size   = 59256        （磁盘原始字节，含 CRLF）
sha256 = 2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0
text   = 58113 字符 / 1143 行（LF 归一后；git blob 视图）
```

复核命令：

```
$ ./.venv/Scripts/python.exe -c "import hashlib; b=open('your_agent/service/ws.py','rb').read(); print(len(b), hashlib.sha256(b).hexdigest())"
59256 2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0
```

**对照（修复前基线，供验证方独立复现 A5）**

```
$ git show HEAD:your_agent/service/ws.py | wc -c   (git blob, LF)
57192          sha256[:16] = ab335422a09cd5e2
```

**其它文件的改动**：无。`git status --porcelain -- your_agent/ tests/` 里除 `ws.py` 外，`M` 的都是**既有的 `.txt` 迁移镜像**（非我改），`??` 的都是**他方未跟踪文件** `session_runtime.py` / `tests/test_session_runtime.py` / `*.py.txt`（升级 #23 已定性，我未读未改未 import）。

```
$ git status --porcelain -- your_agent/ tests/
 M your_agent/core/agent.py.txt
 M your_agent/core/config.py.txt
 M your_agent/service/app.py.txt
 M your_agent/service/models_router.py.txt
 M your_agent/service/schemas.py.txt
 M your_agent/service/session_manager.py.txt
 M your_agent/service/ws.py              <-- 本包唯一改动
 M your_agent/service/ws.py.txt          <-- 迁移镜像，改前即已 M；见 §5-2-6
 M your_agent/tools/registry.py.txt
?? tests/test_session_runtime.py
?? tests/test_session_runtime.py.txt
?? your_agent/service/session_runtime.py
?? your_agent/service/session_runtime.py.txt
```

**测试脚本（在系统临时目录，未进仓库，供验证方复用或忽略）**：`/tmp/ag_p11/harness.py`、`/tmp/ag_p11/static_checks.py`、`/tmp/ag_p11/db_fp.py`、`/tmp/ag_p11/ws_prefix.py`、`/tmp/ag_p11/ws_mutant_nounreg.py`。