## 结论: PASS

包 ID: P1 | 波次: W2 | 角色: Verifier（独立验证方）
验证时间: 2026-10-24 19:24–19:30 UTC（本机 03:24–03:30）
解释器: `.venv/Scripts/python.exe`（Python 3.11.15）
基线核对（验证开始时）: 分支 `remediation/2026-10-25`，`git log --oneline -1` → `f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理`
验证方起的服务: `uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8000`，**PID 4008**（跑的是当时的工作区代码，含 P1 改动），在 03:24–03:30 承载了全部 A1–A10/B1 复跑。该实例随后已退出，8000 现由**另一执行方**起的实例占用（见 §9、§10）。
**被测产物与已提交产物同一性**: 编排方在验证窗口内把 P1 改动提交为 `6720bc4 fix(security): SEC-1 路径穿越 + CORS 白名单 + S-7 静默超时`（仅 `app.py`/`agent.py`/`config.py` 三文件）。以 git 对象哈希验证：工作区三文件 == `6720bc4` 内三 blob，**逐字节同一**：
```
$ git rev-parse 6720bc4:your_agent/service/app.py 6720bc4:your_agent/core/agent.py 6720bc4:your_agent/core/config.py
d4d2c825d81a53a3008cba3d331801b763baaf1c
7ba378f233b167d50a39e05c6599ffd3fbc38268
86efad8562be5178e04f69729bf4b40de6122064
$ git hash-object your_agent/service/app.py your_agent/core/agent.py your_agent/core/config.py
d4d2c825d81a53a3008cba3d331801b763baaf1c
7ba378f233b167d50a39e05c6599ffd3fbc38268
86efad8562be5178e04f69729bf4b40de6122064
```
⇒ **我验证的就是已入库的那份代码**，无"验的是工作区、提交的是别的东西"偏斜。

---

## 0. 非伪造证据：nonce

会话开始执行的取 nonce 命令（原文回显）：

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792869818-701
```

**下方所有回显均在同一次会话、同一工作目录下真实执行取得。** 未执行的条目一律标"未执行"。

---

## 1. 端口处置（本包最关键的一步：必须跑在 8000）

### 1.1 处置前的旧占用（原文）

```
$ tasklist //FI "PID eq 27128"
映像名称                       PID 会话名             会话#       内存使用
========================= ======== ================ =========== ============
AgentGrap.exe                27128 Console                   15     32,236 K

$ netstat -ano | grep ':8000'
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       27128
  TCP    127.0.0.1:8000         127.0.0.1:50718        ESTABLISHED     27128
  TCP    127.0.0.1:50718        127.0.0.1:8000         ESTABLISHED     45136     # 45136 = Code.exe（VSCode 扩展 webview）
```

### 1.2 处置前对照实验：旧实例确实是**改前代码**

在 kill 之前，对 8000 上的旧实例（PID 27128）跑截图里的同一条 A1：

```
$ echo "A1 old: $(curl --path-as-is -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:8000/../../.env')"
A1 old: 200
$ echo "A1 old body bytes: $(curl --path-as-is -s 'http://127.0.0.1:8000/../../.env' | wc -c)"
A1 old body bytes: 2517
```

→ 复现任务包 §1 表格的 `200 / 2517 字节`（磁盘上 `.env` 实测 `wc -c` = **2517**）。**证明旧实例跑的是改前代码，也证明我的测试方法能测出漏洞。**

### 1.3 kill 旧实例 + 在 8000 用当前工作区代码重启

```
$ taskkill //PID 27128 //F
成功: 已终止 PID 为 27128 的进程。

$ sleep 3; netstat -ano | grep ':8000' | grep LISTENING || echo "(no :8000 listener)"
(no :8000 listener)

$ .venv/Scripts/python.exe -m uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8000 --log-level info
INFO:     Started server process [4008]
INFO:     Waiting for application startup.
03:24:09 INFO  your_agent.service.app | Backend started; logs_dir=D:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project\logs
03:24:09 INFO  your_agent.core.win32_no_window | Installed CREATE_NO_WINDOW patch on loop.subprocess_exec
03:24:09 INFO  your_agent.service.app | STT router mounted at /ws/stt

$ netstat -ano | grep ':8000' | grep LISTENING
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       4008

$ curl -s -o /dev/null -w "health=%{http_code}\n" "http://127.0.0.1:8000/health"
health=200
```

→ 8000 上跑的是**当时的工作区代码**（含 P1 的 app.py/agent.py/config.py），且**只有一个实例**（未叠加）。残留的 `Code.exe`(45136) 只是 VSCode 扩展在重连，非监听者。（该实例 PID 4008 现已退出，8000 转由他方实例承接 —— 见 §9；结果不受影响。）

---

## 2. nonce 与逐条对照（A1–A10、B1）

> 全部跑在 `127.0.0.1:8000`。A1–A5 **必须**带 `--path-as-is`。

| # | 命令 | 原始回显 | 期望 | 判定 |
|---|---|---|---|---|
| A1 | `curl --path-as-is -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/../../.env"` | `404` | `404` | **符合** |
| A2 | `curl --path-as-is -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/%2e%2e/%2e%2e/.env"` | `404` | `404` | **符合** |
| A3 | `curl --path-as-is -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/..%2f..%2f.env"` | `404` | `404` | **符合** |
| A4 | `curl --path-as-is -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/../../.your_agent/sessions.db"` | `404` | `404` | **符合** |
| A5 | `curl --path-as-is -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/../../../../../Windows/win.ini"` | `404` | `404` | **符合** |
| A6 | `curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/"` | `200` | `200` | **符合** |
| A7 | `curl -s "http://127.0.0.1:8000/" \| wc -c` vs `wc -c < desktop/dist/index.html` | `body=990  index=990` | 相等 | **符合** |
| A8 | `curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/grape.png"` | `200` | `200` | **符合** |
| A9 | `curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000/assets/index-D6mfDeDt.js"` | `200` | `200` | **符合** |
| A10 | `curl -s -D - -o /dev/null -H 'Origin: http://evil.example.com' "http://127.0.0.1:8000/" \| grep -ci 'access-control-allow-origin: \*'` | `0` | 不含 `*` | **符合** |
| B1 | `.venv/Scripts/python.exe -c "from your_agent.core.agent import Agent; print('ok')"` | `ok` | `ok` | **符合** |
| B2 | 见 §3（最小脚本 + 真实 `AgentConfig`） | 见 §3 | 告警行 + 非静默 | **符合（单元级）** |

A9 的资产名取自 `desktop/dist/index.html:20` 实际引用（`<script type="module" crossorigin src="/assets/index-D6mfDeDt.js">`，用 Read 工具实读）。

### 2.1 原始连续回显（A1–A9 + A6/A7，一次执行）

```
$ B=http://127.0.0.1:8000
A1: 404
A2: 404
A3: 404
A4: 404
A5: 404
A6: 200
A7-body-bytes: 990
A7-index.html-bytes: 990
A8: 200
A9: 200
```

### 2.2 A1–A5 响应体（证明不是"404 但其实漏了"）

```
### path: /../../.env
{"detail":"Not Found"}
[status=404 size=22]
### path: /%2e%2e/%2e%2e/.env
{"detail":"Not Found"}
[status=404 size=22]
### path: /..%2f..%2f.env
{"detail":"Not Found"}
[status=404 size=22]
### path: /../../.your_agent/sessions.db
{"detail":"Not Found"}
[status=404 size=22]
### path: /../../../../../Windows/win.ini
{"detail":"Not Found"}
[status=404 size=22]
```

### 2.3 A10 原始响应头（恶意 Origin，请求根路径）

```
$ curl -s -D - -o /dev/null -H "Origin: http://evil.example.com" "http://127.0.0.1:8000/" | tr -d '\r'
HTTP/1.1 200 OK
date: Sat, 24 Oct 2026 19:24:33 GMT
server: uvicorn
content-type: text/html; charset=utf-8
accept-ranges: bytes
content-length: 990
last-modified: Mon, 12 Oct 2026 08:16:16 GMT
etag: "331b235c98f9c5ff81bcf760b2424750"

$ curl -s -D - -o /dev/null -H "Origin: http://evil.example.com" "http://127.0.0.1:8000/" | grep -ci "access-control-allow-origin: \*"
0
```

**响应头里完全没有 `access-control-allow-origin`**（更不含 `*`）。OPTIONS 预检同 Origin 亦无 ACAO 头：

```
$ curl -s -D - -o /dev/null -X OPTIONS -H 'Origin: http://evil.example.com' -H 'Access-Control-Request-Method: GET' "http://127.0.0.1:8000/" | tr -d '\r' | grep -i 'access-control'
access-control-allow-methods: DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT
access-control-max-age: 600
```

### 2.4 `--path-as-is` 有效性对照（证明这条参数不是装饰）

```
$ curl -s -o /dev/null -w 'effective_url=%{url_effective}\n' 'http://127.0.0.1:8000/../../.env'
effective_url=http://127.0.0.1:8000/.env            <- curl 在客户端就把 .. 折叠了
$ curl -s -o /dev/null -w 'effective_url=%{url_effective}\n' --path-as-is 'http://127.0.0.1:8000/../../.env'
effective_url=http://127.0.0.1:8000/../../.env      <- 原样发出

$ echo "A1 without --path-as-is: $(curl -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:8000/../../.env')"
A1 without --path-as-is: 200
```

→ 不带 `--path-as-is` 时 curl 把请求改成 `/.env`（**目录内**路径），返回 200 的是 **990 字节的 `index.html`**，不是秘密文件：

```
$ curl --path-as-is -s 'http://127.0.0.1:8000/.env' | wc -c
990
$ wc -c < .env
2517
```

→ 这条陷阱真实存在（charter §5.5 的警告成立）；本报告所有 A1–A5 判定**均基于带 `--path-as-is` 的原始回显**。

### 2.5 守卫真的"起作用"而非被 A-2 扩展名规则顺带遮住（额外反证）

A1–A5 的目标都带扩展名（`.env`/`.db`/`.ini`），单靠 A-2 的 `suffix → 404` 也能给出 404。为排除"守卫视同虚设"，我用**无扩展名**的穿越目标再打一遍 —— 这些路径若守卫失效会**被当作真实文件直出（200）**：

```
$ ls -la .git/HEAD .gitignore .git/config
-rw-r--r-- 1 lisai 1049089  39 Oct 25 03:10 .git/HEAD
-rw-r--r-- 1 lisai 1049089 968 Oct 25 03:10 .git/config
-rw-r--r-- 1 lisai 1049089 953 Aug  6 12:05 .gitignore

### /../../.git/HEAD
{"detail":"Not Found"}
[status=404 size=22]
### /../../.gitignore
{"detail":"Not Found"}
[status=404 size=22]
### /../../.git/config
{"detail":"Not Found"}
[status=404 size=22]
```

→ 三个**确实存在于磁盘、且无扩展名**的越界目标全部 404 ⇒ **归一化 + 前缀校验的守卫路径是真正生效的**（不是被扩展名规则顺带兜住）。

### 2.6 回归哨兵（路径收紧最易误伤正常路由 —— 本包头号回归风险）

```
$ for p in "/settings" "/missing" "/missing.js" "/grape.png" "/favicon.ico" "/favicon.png" "/health"; do
    printf "%-20s -> %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8000$p")"; done
/settings            -> 200
/missing             -> 200
/missing.js          -> 404
/grape.png           -> 200
/favicon.ico         -> 200
/favicon.png         -> 200
/health              -> 200

$ echo "settings: $(curl -s 'http://127.0.0.1:8000/settings' | wc -c)  index: $(wc -c < desktop/dist/index.html)"
settings: 990  index: 990
```

→ 无扩展名深链（`/settings`、`/missing`）仍回 SPA index（体长 = index.html 990）；带扩展名的不存在文件 `missing.js` 为真 404（A-2 的**有意**行为变更）；真实静态文件（grape.png/favicon.*）正常直出。

### 2.7 CORS 白名单：开发态可用性未被误伤（独立复跑）

```
$ for o in ... ; do curl -s -D - -o /dev/null -H "Origin: $o" 'http://127.0.0.1:8000/health' | grep -i '^access-control-allow-origin' ; done
http://localhost:1420        -> access-control-allow-origin: http://localhost:1420
http://127.0.0.1:1420        -> access-control-allow-origin: http://127.0.0.1:1420
http://localhost:5173        -> access-control-allow-origin: http://localhost:5173
https://tauri.localhost      -> access-control-allow-origin: https://tauri.localhost
tauri://localhost            -> access-control-allow-origin: tauri://localhost
vscode-webview://abc123      -> access-control-allow-origin: vscode-webview://abc123
http://evil.example.com      -> (no ACAO header)
https://attacker.com         -> (no ACAO header)
```

→ 本机来源（含任意端口）、Tauri、VSCode webview 全部保留；外来源不回声。

### 2.8 全仓已无 `allow_origins=["*"]`（用 Python 读取，规避密文）

```
=== wildcard CORS occurrences (your_agent/**) ===
your_agent\service\app.py:194: allow_origins=[
your_agent\service\app.py:198: allow_origin_regex="|".join(_LOCAL_ORIGIN_PATTERNS),
```

（`app.py:194` 的 `[` 是多行白名单开头，非 `"*"`。）

---

## 3. B1 / B2 独立复跑

### 3.1 B1

```
$ .venv/Scripts/python.exe -c "from your_agent.core.agent import Agent; print('ok')"
ok
```

### 3.2 B2（最小脚本 + **真实 AgentConfig**，B-2 可配置性链路）

我用**自己写的**临时脚本（落在系统临时目录，未进仓库），复跑开发者 §5.3 验证的同一条链路：环境变量 → `AgentConfig` → `Agent.stream()` 的 `idle_secs`。

```
$ AGENT_STREAM_IDLE_TIMEOUT=3 .venv/Scripts/python.exe "$TMPD/b2_stub.py"
DEBUG:asyncio:Using proactor: IocpProactor
cfg.stream_idle_timeout = 3.0 | env AGENT_STREAM_IDLE_TIMEOUT = 3
WARNING:your_agent.core.agent:Agent stream idle timeout after 3s (pending_subagents=0)  aborting turn; downstream sees an error, not a normal end.
VERDICT: raised StreamIdleTimeoutError: Agent stream idle for more than 3s  turn aborted, response is incomplete.
elapsed: 3.0s
is AgentError: True
[exit=0]
```

（`` 是 Windows 控制台 GBK 码页对 U+2014 em-dash 的渲染，非代码问题；进入仓库的源码/日志流按 UTF-8 写。）

判定：**日志出现超时告警行**（`WARNING:your_agent.core.agent:Agent stream idle timeout after 3s ...`），且**不是静默返回**（抛出 `StreamIdleTimeoutError`，`elapsed 3.0s` 证明生效值 = 配置值）。**与任务包 §3 B2 的期望一致**。

### 3.3 B2 附带：可配置性（默认 300 / 环境变量覆盖）

```
$ env -u AGENT_STREAM_IDLE_TIMEOUT .venv/Scripts/python.exe -c "
from your_agent.core.config import AgentConfig
print('default =', AgentConfig().stream_idle_timeout)
print('declared =', 'stream_idle_timeout' in AgentConfig.model_fields)"
default = 300.0
declared = True

$ AGENT_STREAM_IDLE_TIMEOUT=7 .venv/Scripts/python.exe -c "
from your_agent.core.config import AgentConfig
print('env override 7 =', AgentConfig().stream_idle_timeout)"
env override 7 = 7.0
```

### 3.4 B-1 的下游契约（实读 `ws.py`，非 P1 文件）

用 Python 读取（规避 GnU grep 密文），实读原文：

```
ws.py:27: from your_agent.core.agent import Agent, AgentError, BudgetExhaustedError
ws.py:902: except AgentError as e:
```

`your_agent/service/ws.py:902-904` 实读原文：

```python
                        except AgentError as e:
                            invalidation_reason = "agent_error"
                            await websocket.send_json(StreamMessage(type="error", message=str(e)).model_dump(exclude_none=True))
```

→ `StreamIdleTimeoutError` 是 `AgentError` 子类（`agent.py:42` `class StreamIdleTimeoutError(AgentError):`），因此会被 `ws.py:902` 捕获并转成 `type="error"` 帧。**"下游看到的是 error 而非正常结束"这一契约成立。**

> 注：`ws.py:916-924` 的 `finally` 里**仍会发 `done` 帧**（原样），所以 WS 客户端会**先收到 `error`、再收到 `done`**。仅凭 `done` 判正常结束的客户端仍可能误判 —— 但这属 §2-B 契约消费方（后续包）范围，P1 任务包 §4-3 明文只要求 P1 "抛出/记录，不改 ws.py"。**不构成本包 FAIL**，已记入 §6。

---

## 4. 回归对比（pytest vs 基线）

```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no
.FF..FF.F..........FF................................F......F............ [ 38%]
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
16 failed, 168 passed, 1 skipped, 1 warning in 22.93s
```

| 项 | 基线 | 本次实测 | 判定 |
|---|---|---|---|
| passed | 168 | **168** | 持平 |
| failed | 16 | **16** | **未上升（符合）** |
| skipped | 1 | 1 | 持平 |
| 收集期/导入期错误 | — | **无** | 无假 FAIL 迹象 |

**失败数未上升 ⇒ 回退对比通过。**

### 4.1 并行包噪声 vs P1 问题（任务包硬约束 2 的甄别）

16 条失败**全部落在 P1 白名单之外**，逐条核对 traceback：

- `tests/test_service.py::TestSessionsEndpoint::test_list_sessions_empty`
  `AssertionError: assert [{'id': 'sess...'} ... ] == []` —— 测试库里有 20 条残留会话行；属**测试库状态**，非代码路径。
- `tests/test_service.py::TestSessionsEndpoint::test_stop_session`
  `assert 405 == 200`（`POST /sessions/sess_test/stop` 方法不被允许）—— 落在 `models_router.py` / `ws.py` 路由面（并行包）。
- `tests/test_service.py::TestWebSocketIntegration::test_websocket_handles_stop`
  `assert 'status' == 'assistant'`，traceback 落在 `ws.py:456 → session_manager.py:207`（`aiosqlite` `CancelledError`）—— 落在 `ws.py` / `session_manager.py`（并行包）。
- `tests/test_config.py` 5 条、`test_agent.py` `test_memory_dir_not_writable_raises` 等 —— 与 P1 改动无语义关联，且基线同样 16 条。

**无一条与 P1 的三处改动（SPA 守卫 / CORS 白名单 / stream 超时）相关。** 另用 Python 扫描 `tests/**` 确认：**当前 `tests/` 中不存在任何针对 P1 特性（traversal / `--path-as-is` / `StreamIdleTimeout` / `stream_idle_timeout` / `spa_fallback` / `allow_origin`）的测试**：

```
=== tests referencing P1 features ===
(no P1-feature references found in tests/)
```

⇒ 判为**并行包噪声 / 既有失败**，**不计入 P1 的 FAIL**，也**未借其放过 P1**（P1 的验收由 §2/§3 独立覆盖）。

---

## 5. 与 dev 报告的不一致

逐条对照 `P1-security.dev.md` 声称的运行结果与我独立复跑的结果：

| 项 | dev 报告 | 我复跑 | 是否一致 |
|---|---|---|---|
| A1–A5 | 404 | 404（8000） | 一致 |
| A6 | 200 | 200 | 一致 |
| A7 | 990 == 990 | 990 == 990 | 一致 |
| A8 | 200 | 200 | 一致 |
| A9 | 200（`index-D6mfDeDt.js`） | 200（同名） | 一致 |
| A10 | 计数 `0` | 计数 `0` | 一致 |
| B1 | `ok` | `ok` | 一致 |
| B2 | 告警行 + 抛出，`elapsed 3.0s` | 告警行 + 抛出，`elapsed 3.0s` | 一致 |
| `/settings`→200、`/missing`→200、`/missing.js`→404、`/favicon.png`→200、深链体 990 | 同 | 同 | 一致 |
| CORS：`localhost:1420` / `tauri.localhost` 回声 | 同 | 同 | 一致 |
| 端口 | 自曝 8123 | 已按其请求在 **8000** 复跑全部通过 | **互补（非不一致）** |
| 旧实例 8000 对照 | `200 / 2517` | `200 / 2517`（kill 前实测） | 一致 |
| `_DEFAULT_STREAM_IDLE_TIMEOUT_SECS` 与 `config.py:112` 双处 300 | 自曝为遗留 | 实读确认（`agent.py:27`、`config.py:112`），无功能影响 | 一致 |

**未发现不一致。**（dev 报告已自曝的两处偏离 —— 8123 端口、B2 仅 stub —— 本次均已补齐：8123→8000 复跑通过，B2 由我用独立脚本复现通过。）

---

## 6. 发现的新问题（不在本包范围，仅登记）

1. **（低危，非本包 FAIL）`Path(full_path).suffix` 把 dotfile 当作无扩展名。** `Path(".env").suffix` 实测为 `''`。因此 `GET /.env`（**不穿越**、就在前端根内且不存在）回落 SPA index，返回 `200 / 990 字节`（= index.html，**不是** 2517 字节的真 `.env`）。**无泄露**（`.env` 不在 `desktop/dist/` 内），但 A-2"带扩展名即 404"的收紧对 dotfile 名不生效。
   ```
   $ .venv/Scripts/python.exe -c "from pathlib import Path; print('Path(\".env\").suffix =', repr(Path(\".env\").suffix))"
   Path(".env").suffix = ''
   $ curl --path-as-is -s 'http://127.0.0.1:8000/.env' | wc -c
   990
   ```
2. **（契约提醒）超时后 WS 仍会补发 `done` 帧。** 见 §3.4：`error` 帧之后 `ws.py:916-924` 的 `finally` 仍发 `done`。仅据 `done` 判正常结束的客户端会误判为完整回复。属后续包（P1 §4-3 已声明由后续包消费）。
3. **（环境态）`desktop/dist` 不是软链接**（`is_symlink: False`，`resolve()` = `...\desktop\dist`），故风险 §4-1 在本机不触发；跨机软链接部署形态未验（见 §7）。

---

## 7. 未覆盖 / 需人工

| 项 | 状态 | 说明 |
|---|---|---|
| **B2 真实 Claude SDK 端到端超时** | **未覆盖** | 需真实凭证 + 一个真会卡住的 API 流（且消耗额度）。我对 B2 的判定**仅基于最小脚本 + 真实 `AgentConfig`**（任务包 §3 B2 明确允许"最小脚本"）。真实链路下 `stream()` 是否同样告警并抛错 —— **未验，需人工/后续包**。**未编造端到端回显。** |
| **A-2 行为变更对全量前端路由的回归** | **未覆盖** | 只抽样验了 `/settings`、`/missing`、`/missing.js`、`/`。未枚举全部客户端路由（前端 SPA 路由表未做机器可读导出）。dev 报告 §4-3 亦自曝此项未做。 |
| **跨机（软链接/联结点 + frozen 打包布局）** | **未覆盖** | 本机 `desktop/dist` 非软链接；PyInstaller `_MEIPASS/frontend` 冻结布局亦未跑（未打包）。风险 §4-1 在冻结/软链部署下是否误判 —— 未验。 |
| **manual-acceptance.md B1（浏览器访问 `/../../.env`）** | **部分覆盖** | 我用 curl 等价复跑：`404 / 22 字节 {"detail":"Not Found"}`（§2.1/§2.2）。**"在浏览器地址栏输入"这一人工形态未验**（浏览器会先自行归一化 `..`，实际发出的路径与 `--path-as-is` 不同 —— 见 §2.4）。**建议补人工**：浏览器大概率把它折成 `/.env` → 200(index)，需人眼确认看到的是页面而非密钥文本。 |
| **manual-acceptance.md B2（`/preview?path=C:/Windows/win.ini` → 403）** | **已独立复跑（附带）** | 不在 P1 验收表内，但顺手验了：`403 / {"detail":"Preview restricted to the project directory"}`。 |
| **manual-acceptance.md B3（正常使用：界面/侧栏/预览）** | **未覆盖，需人工** | 需桌面端 UI 人工操作。**本次未跑前端构建**（跟据 charter §5.4，是否重 build 由编排方统一决定）——`desktop/dist` 为既有产物，未由我重建。 |
| **`/ws/stt`、`/ws` 实时链路的超时错误帧端到端** | **未覆盖** | 需真实 WS 客户端 + 真卡住的 SDK 流。 |

---

## 8. FAIL 时：最小复现步骤

不适用（结论为 PASS）。

---

## 9. 验证后的环境状态（含验证窗口内工作区变动的如实记录）

**变动 1 —— 我起的 8000 实例已退出。** 承载 A1–A10/B1 复跑的 uvicorn **PID 4008** 在其 stdout 日志中**无任何 traceback / 错误行**（`/tmp/p1_uvicorn_8000.log` 全文只有启动三行 + "Started server process [4008]"），该后台任务被记为 `exit code 1`。我**无法证明**其退出原因（可能是后台任务被回收，也可能是他方清理端口），故**不作因果断言**——只记录观察事实。这不影响任何判定：全部验收回显都是在它存活期间（03:24–03:30）真实取到的。

**变动 2 —— 8000 现由另一执行方的实例占用。** 应用日志 `logs/agent.log` 末尾（用 Python 读取）：
```
03:56:44 INFO  uvicorn.access | 127.0.0.1:62597 - "POST /sessions HTTP/1.1" 200
03:56:44 INFO  uvicorn.access | 127.0.0.1:62598 - "DELETE /sessions/s1 HTTP/1.1" 200
03:59:22 INFO  your_agent.service.app | Backend started; logs_dir=...
03:59:22 INFO  your_agent.core.win32_no_window | Installed CREATE_NO_WINDOW patch on loop.subprocess_exec
03:59:22 INFO  your_agent.service.app | STT router mounted at /ws/stt
03:59:22 INFO  uvicorn.error | Application startup complete.
03:59:22 INFO  uvicorn.error | Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
```
当前状态（`date` = `Sun Oct 25 03:59:32 2026` 同刻测得）：
```
$ netstat -ano | grep ':8000' | grep LISTENING
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       35100
$ curl -s -o /dev/null -w 'health=%{http_code}\n' "http://127.0.0.1:8000/health"
health=200
```
这些 `POST /sessions` / `DELETE /sessions/s1` 与我无关（我没发过这些请求）⇒ **工作区有并行执行方在动 8000**（与任务包硬约束 2 所述"工作区里有其它并行包的未完成改动"一致）。

**据此我加做了一次稳健性复跑**：对**当前** 8000 实例（PID 35100，03:59:22 启动，同样从工作区加载 P1 代码）重跑 A1–A10：
```
A1  404
A2  404
A3  404
A4  404
A5  404
A6  200
A7  body=990 index=990
A8  200
A9  200
A10 count-of-wildcard-ACAO: 0
```
⇒ **两次独立实例（我的 PID 4008 / 他方的 PID 35100）上 A1–A10 结果一致且全部符合期望**，判定不因实例更替而改变。

**变动 3 —— HEAD 前进。** 验证开始时 `HEAD = f53f5c8`（dev 报告所记基线）；验证窗口内编排方提交了：
```
$ git log --oneline -5
9ea7a7c fix(tokens): F-6 日界改本地 00:00 + 全局口径标注
6720bc4 fix(security): SEC-1 路径穿越 + CORS 白名单 + S-7 静默超时      <- P1 本体
f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理
```
`9ea7a7c` 只动 `desktop/src/components/ContextIndicator.tsx` 与 `your_agent/service/session_manager.py`，**未触碰三个 P1 文件**；`6720bc4` 恰好只含三个 P1 文件（108 insertions / 13 deletions），与白名单一致。故 pytest 的 168/16/1 回归对比（在提交前的工作区上跑）**仍然成立**——P1 三文件的内容在此期间未变（blob 哈希已证）。

- 被我 kill 的是旧实例 `AgentGrap.exe` (PID 27128)，已按 charter §5.3 处置（杀旧、单实例，未叠加）。
- 全程**未修改任何源码 / `tests/**`**；**我未 `git commit`**（`6720bc4` / `9ea7a7c` 由编排方提交，非本验证方所为）。B2 脚本写在系统临时目录并已删除（`rm -rf "$TMPD"`），未落进仓库。
- 未触碰 `.env`（`git status --porcelain` 中始终无 `.env`）。
- `your_agent/service/app.py`、`core/agent.py`、`core/config.py` 当前相对 HEAD **无 diff**（因已被提交），且实读确认守卫仍在（`'candidate.relative_to(frontend_root)' in src == True`、`'_LOCAL_ORIGIN_PATTERNS' in src == True`、`'allow_origins=["*"]' in src == False`）。

---

## 10. 给编排方的共享工作区提醒

本包验证期间工作区**非静止**：并行执行方在 03:56–03:59 重启了 8000 并产生会话读写；编排方同时提交了 `6720bc4` 与 `9ea7a7c`。**若后续包要复验 P1，请先固定 HEAD 并确认 8000 上跑的实例来自哪个 commit** —— 否则"某条 404 忽然变 200"可能来自实例更替而非代码回退。本报告的判定不受此影响（已用 blob 哈希与双实例复跑交叉锁定）。