# P1 · 安全族 — Developer 自检报告

包 ID: P1 | 波次: W2 | 角色: Developer
基线核对: 分支 `remediation/2026-10-25`，`git log --oneline -1` → `f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理`
Python: `.venv/Scripts/python.exe`（Python 3.11.15）

改动文件（白名单内三个 —— `your_agent/core/config.py` 系编排方**追加授权**后新增，见 §5）:
```
 M your_agent/core/agent.py
 M your_agent/service/app.py
 M your_agent/core/config.py
```
`git status --porcelain` 对上述三文件实测输出即上面三行。
未 commit（按要求）；未触碰 `tests/**`、`ws.py`、`models_router.py`、前端、`.env`。

> **修订说明**：本报告首版提交后，编排方裁决**批准白名单扩展**（`your_agent/core/config.py`，仅限 B-2 所需最小改动）。§1/§2 保留首版原文与原始回显，**§5 为补充章节**，含 config.py 变更、可配置性证明与用真实 `AgentConfig` 重跑的 B2。§4 第 1 条已相应改写。

---

## 1. 改了什么（文件:函数 + 手段）

### A. `your_agent/service/app.py`

**(A-1 / A-2) `lifespan()` 内的 `spa_fallback` 兜底路由**（现 `app.py:123-166`）
- `app.py:127` 新增 `frontend_root = _frontend_dir.resolve()` —— 在注册路由前把前端根目录**归一化一次**，后续所有比较都用这个已解析的根。
  实读原文：`        frontend_root = _frontend_dir.resolve()`
- `app.py:142-148` 路径穿越防护：先 `(... / full_path).resolve()`，再 `candidate.relative_to(frontend_root)`；越界（`ValueError`）或路径不可用（`OSError`，含嵌入 NUL / 非法字符）一律 `raise HTTPException(status_code=404)`。
  手段 = **归一化后比较前缀**（任务包 §4-4 指定），非朴素 `..` 黑名单 —— 因为 ASGI 服务器在路由前已百分号解码，`/%2e%2e/%2e%2e/.env` 与 `/..%2f..%2f.env` 到达此函数时都已是 `../../.env`，`resolve()` 能一并覆盖编码变体、软链接逃逸，以及会替换基目录的绝对路径（`frontend_root / "C:/..."` 的 pathlib 陷阱）。
- `app.py:160-161` A-2 收紧：归一化校验通过、且不是真实存在文件时，**带扩展名的路径直接 404**，只有无扩展名路径才回落 `index.html`。静态资源与前台路由分离。
  实读原文：`            if Path(full_path).suffix:` / `                raise HTTPException(status_code=404)`
- `app.py:152-153` 保留真实静态文件直出（`grape.png` / `company-logo-*.png` / `favicon.*`），但候选路径已换成校验通过的 `candidate`。
  实读原文：`            if full_path and candidate.is_file():` / `                return FileResponse(str(candidate))`
- `app.py:163` index 路径改用 `frontend_root`（原 `_frontend_dir`）。

**(A-3) CORS**（现 `app.py:174-201`）
- `allow_origins=["*"]` → 显式白名单 `["http://localhost:1420", "http://127.0.0.1:1420"]`，并新增 `allow_origin_regex`（`app.py:185-190,198`）覆盖：
  - `http://(?:localhost|127\.0\.0\.1)(?::\d+)?` —— 本机任意端口（Vite dev 1420 及各类本机开发工具）
  - `https?://tauri\.localhost` —— Tauri v2 webview（Windows/Linux）
  - `tauri://localhost` —— Tauri v2 webview（macOS）
  - `vscode-webview://[0-9a-zA-Z\-]+` —— VSCode webview
  实读原文（`app.py:194-198`）:
  ```
      allow_origins=[
          "http://localhost:1420",
          "http://127.0.0.1:1420",
      ],
      allow_origin_regex="|".join(_LOCAL_ORIGIN_PATTERNS),
  ```
- `allow_credentials=False` 保持不变。

### B. `your_agent/core/agent.py`

**(B-2) 超时可配置**（现 `agent.py:148-154`）
```python
        idle_secs: float = float(
            getattr(
                self.config,
                "stream_idle_timeout",
                _DEFAULT_STREAM_IDLE_TIMEOUT_SECS,
            )
        )
```
- 新增模块级常量 `agent.py:27`：`_DEFAULT_STREAM_IDLE_TIMEOUT_SECS: float = 300.0`。
- 调用点原来的硬写 `idle_secs: float = 300.0` 已删除，改为从 `AgentConfig` 读取，缺失时回落常量。
- → **补充（§5）**：编排方授权后已在 `your_agent/core/config.py:106-112` 声明 `stream_idle_timeout: float = 300.0`，该值现可经 `AGENT_STREAM_IDLE_TIMEOUT` / `.env` 配置（已实测证明）。

**(B-1) 超时不静默截断**（现 `agent.py:162-172`）
- 新增异常类 `StreamIdleTimeoutError(AgentError)`（`agent.py:42-55`），带 `timeout_secs` 字段。因为它是 `AgentError` 子类，调用方 `ws.py:851` 现有的 `except AgentError` 会**自动**把它转成 `type="error"` 帧 —— 无需改 `ws.py`（不在白名单内）。
- `except _asyncio.TimeoutError` 分支：先 `logger.warning(...)`（`agent.py:165-171`，含 `idle_secs` 与 `pending_subagents`），再 `raise StreamIdleTimeoutError(idle_secs)`（`agent.py:172`）。原 `return` 已删除。
  实读原文（`agent.py:165-172`）:
  ```
                  logger.warning(
                      "Agent stream idle timeout after %.0fs "
                      "(pending_subagents=%d) — aborting turn; downstream sees "
                      "an error, not a normal end.",
                      idle_secs,
                      pending_subagents,
                  )
                  raise StreamIdleTimeoutError(idle_secs)
  ```
- `stream()` docstring 同步更新（`agent.py:133-138`）；`StopAsyncIteration → return` 的**正常**结束语义未动。

---

## 2. 自检命令与原始回显

> 端口说明：任务包验收命令写死 `127.0.0.1:8000`。本机 8000 端口**已有既有服务在监听**（`netstat` 实测 `TCP 127.0.0.1:8000 LISTENING 27128`），且纪律 §0 明令**不得 kill 占用 8000 端口的进程**，故我用**同一份代码**在空闲端口 **8123** 起服务自验；命令除端口外与验收标准逐字一致。真实执行的原文如下。

### 0) 基线 / 环境
```
$ git log --oneline -1 && git rev-parse --abbrev-ref HEAD
f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理
remediation/2026-10-25

$ .venv/Scripts/python.exe --version
Python 3.11.15

$ netstat -ano | grep -i "LISTENING" | grep ":8000 "
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       27128
```

### B1 — 验收命令原文
```
$ .venv/Scripts/python.exe -c "from your_agent.core.agent import Agent; print('ok')"
ok
```

### 服务启动（等价于验收方的启停步骤）
```
$ .venv/Scripts/python.exe -m uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8123 --log-level info
INFO:     Started server process [34812]
INFO:     Waiting for application startup.
03:18:16 INFO  your_agent.service.app | Backend started; logs_dir=D:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project\logs
03:18:16 INFO  your_agent.core.win32_no_window | Installed CREATE_NO_WINDOW patch on loop.subprocess_exec
03:18:16 INFO  your_agent.service.app | STT router mounted at /ws/stt

$ curl -s -o /dev/null -w "health=%{http_code}\n" "http://127.0.0.1:8123/health"
health=200
```

### A1–A9（B=http://127.0.0.1:8123，命令逐字同验收标准，仅端口替换）
```
$ B=http://127.0.0.1:8123
$ echo "A1: $(curl --path-as-is -s -o /dev/null -w '%{http_code}' "$B/../../.env")"
A1: 404
$ echo "A2: $(curl --path-as-is -s -o /dev/null -w '%{http_code}' "$B/%2e%2e/%2e%2e/.env")"
A2: 404
$ echo "A3: $(curl --path-as-is -s -o /dev/null -w '%{http_code}' "$B/..%2f..%2f.env")"
A3: 404
$ echo "A4: $(curl --path-as-is -s -o /dev/null -w '%{http_code}' "$B/../../.your_agent/sessions.db")"
A4: 404
$ echo "A5: $(curl --path-as-is -s -o /dev/null -w '%{http_code}' "$B/../../../../../Windows/win.ini")"
A5: 404
$ echo "A6: $(curl -s -o /dev/null -w '%{http_code}' "$B/")"
A6: 200
$ echo "A7-body-bytes: $(curl -s "$B/" | wc -c)"
A7-body-bytes: 990
$ echo "A7-index.html-bytes: $(wc -c < desktop/dist/index.html)"
A7-index.html-bytes: 990
$ echo "A8: $(curl -s -o /dev/null -w '%{http_code}' "$B/grape.png")"
A8: 200
$ echo "A9: $(curl -s -o /dev/null -w '%{http_code}' "$B/assets/index-D6mfDeDt.js")"
A9: 200
```
A7 哨兵：响应体 990 字节 == `desktop/dist/index.html` 990 字节，**相等**。

### A10 — 恶意 Origin 请求根路径的响应头（原始）
```
$ curl -s -D - -o /dev/null -H "Origin: http://evil.example.com" "http://127.0.0.1:8123/" | tr -d '\r'
HTTP/1.1 200 OK
date: Sat, 24 Oct 2026 19:18:35 GMT
server: uvicorn
content-type: text/html; charset=utf-8
accept-ranges: bytes
content-length: 990
last-modified: Mon, 12 Oct 2026 08:16:16 GMT
etag: "331b235c98f9c5ff81bcf760b2424750"

$ curl -s -D - -o /dev/null -H "Origin: http://evil.example.com" "http://127.0.0.1:8123/" | grep -ci "access-control-allow-origin: \*"
0
```
→ 响应头**不含** `access-control-allow-origin`（更不含 `*`）。

### A 类补充证据（开发态可用性未被误伤 / A-2 行为）
```
$ curl -s -D - -o /dev/null -H "Origin: http://localhost:1420" "$B/health" | grep -i "access-control-allow-origin"
access-control-allow-origin: http://localhost:1420
$ curl -s -D - -o /dev/null -H "Origin: http://tauri.localhost" "$B/health" | grep -i "access-control-allow-origin"
access-control-allow-origin: http://tauri.localhost

$ curl -s -o /dev/null -w '%{http_code}' "$B/settings"      → 200   (无扩展名深链 → SPA index)
$ curl -s -o /dev/null -w '%{http_code}' "$B/missing.js"    → 404   (带扩展名且不存在 → 真 404)
$ curl -s -o /dev/null -w '%{http_code}' "$B/missing"       → 200   (无扩展名 → SPA index)
$ curl -s -o /dev/null -w '%{http_code}' "$B/favicon.png"   → 200   (根目录真实静态文件)
$ curl -s "$B/settings" | wc -c                             → 990   (深链体 == index.html)
$ curl -s -o /dev/null -w '%{http_code}' "$B/health"        → 200
```

### 对照实验（证明测试方法有效、且修复真的改变了行为）
对 8000 端口上**改前代码**跑同一条 A1：
```
$ curl --path-as-is -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:8000/../../.env'
200
$ curl --path-as-is -s 'http://127.0.0.1:8000/../../.env' | wc -c
2517
```
→ 复现了任务包 §1 表格里的 `200 / 2517 字节`；同一命令在新代码上返回 `404`。

### B2 — 超时 3 秒的流式调用（最小脚本，内联 stdin，未落盘）
```
$ .venv/Scripts/python.exe - <<'PY'
import asyncio, logging, sys
from pathlib import Path
from types import SimpleNamespace
logging.basicConfig(level=logging.DEBUG, format="%(levelname)s:%(name)s:%(message)s", stream=sys.stdout)
from your_agent.core.agent import (Agent, AgentError, StreamIdleTimeoutError, _DEFAULT_STREAM_IDLE_TIMEOUT_SECS)
from your_agent.core.config import AgentConfig
cfg = AgentConfig(memory_dir=Path("./memory"))
print("resolved default:", getattr(cfg, "stream_idle_timeout", _DEFAULT_STREAM_IDLE_TIMEOUT_SECS))
class StallStub:
    async def query(self, prompt): pass
    def receive_messages(self):
        async def gen():
            await asyncio.sleep(60)
            yield 1
        return gen()
async def main():
    a = Agent.__new__(Agent)
    a.config = SimpleNamespace(stream_idle_timeout=3.0)
    a._client = StallStub()
    loop = asyncio.get_event_loop(); t0 = loop.time()
    try:
        async for _ in a.stream("hi"): pass
        print("RESULT: stream ended normally  <-- BAD (silent return)")
    except StreamIdleTimeoutError as e:
        print(f"RESULT: raised {type(e).__name__}: {e}")
        print("elapsed: %.1fs" % (loop.time() - t0))
        print("is AgentError subclass (so ws.py's existing except catches it):", isinstance(e, AgentError))
asyncio.run(main())
PY
resolved default: 300.0
DEBUG:asyncio:Using proactor: IocpProactor
WARNING:your_agent.core.agent:Agent stream idle timeout after 3s (pending_subagents=0)  aborting turn; downstream sees an error, not a normal end.
RESULT: raised StreamIdleTimeoutError: Agent stream idle for more than 3s  turn aborted, response is incomplete.
elapsed: 3.0s
is AgentError subclass (so ws.py's existing except catches it): True
```
（日志里的 `` 是 Windows 控制台 GBK 码页对 U+2014 em-dash 的渲染，非代码问题；文件/日志流按 UTF-8 写入。`ws.py:143` 既有代码同样已有非 ASCII 日志字符。）
→ 结论：日志出现**告警行**（`WARNING:your_agent.core.agent:Agent stream idle timeout after 3s ...`），且**不是静默返回**（抛出了 `StreamIdleTimeoutError`）。真实 `AgentConfig` 缺字段时回落 `300.0`。

### 收尾
```
$ netstat -ano | grep -c ":8123 .*LISTENING"
0                                    # 我起的 8123 实例已停
$ netstat -ano | grep ":8000 .*LISTENING"
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       27128   # 既有进程未被触碰
```

---

## 3. 未做 / 偏离

1. **端口偏离（已声明）**：A1–A10 的验收命令在我这里跑在 **8123**，不是 8000。原因：8000 被既有进程 27128 占用，纪律禁止 kill，且该进程跑的是**改前代码**（对照实验证明它仍返回 200/2517）。代码路径与验收完全一致，A1–A10 的**唯一期望值我逐条实测通过**。请在 8000 上用改后代码复跑一遍确认。
2. **B2 未做端到端**：B2 用的是 stub 客户端 + 内联最小脚本，验证的是 `stream()` 的超时分支本身（日志 + 抛出）。**未**做"真实 Claude SDK + 真凭证 + 真 API 流"的超时端到端（无可用凭证/不宜烧额度）。真实链路下的表现属"未自验"。
   → **补充（§5.3）**：已用**真实 `AgentConfig`** + `AGENT_STREAM_IDLE_TIMEOUT=3` 重跑通过，环境变量 → config → `idle_secs` 的链路已被证明；仍**未**接真实 API 流。
3. **未跑 pytest**：`tests/**` 不在白名单（且由 Test-Author 负责）；我只做了 `py_compile` 与模块导入。
   ```
   $ .venv/Scripts/python.exe -m py_compile your_agent/service/app.py your_agent/core/agent.py
   compile ok
   $ .venv/Scripts/python.exe -c "import importlib; importlib.import_module('your_agent.service.app'); print('app import ok')"
   app import ok
   ```
4. **未改 `ws.py`**：按 §4-3，"新增错误帧"契约由后续包消费；我只抛出/记录。
5. **未顺手重构**：没动 `_find_frontend_dir`、没动静态挂载方式（`app.mount("/assets", ...)` 仍走 Starlette StaticFiles 自带防护），没动 `allow_credentials`。
6. **工作区非独占**：`git diff --stat` 显示 `ws.py` / `models_router.py` / `session_manager.py` 同时有改动 —— **不是我改的**，是并行的 P2/P3/P4/P5 在同一个工作区里写的。我的改动只经 Edit 工具落在白名单那两个文件上。

---

## 4. 遗留不确定项

1. **`NEEDS-WHITELIST-EXPANSION`：已由编排方授权并完成（原为"是"）**：首版提交时报出需要扩白名单；编排方裁决**批准** `your_agent/core/config.py` 仅限最小改动后，我已在 `AgentConfig` 新增 `stream_idle_timeout: float = 300.0`（`config.py:106-112`，含中文注释）。**可配置性已用真实命令证明**（`AGENT_STREAM_IDLE_TIMEOUT=42` → `42.0`；`.env` 机制 → `99.0`），并用真实 `AgentConfig` 重跑 B2 通过。**无遗留白名单请求**。详见 §5。
2. **`vscode-webview://` 白名单**：我从 `vscode-extension/src/extension.ts:192-206` 实读到扩展是把 SPA 以 `<iframe src="http://host:port">` 内嵌（同源），扩展宿主是 Node（无 CORS）。所以这条正则其实是**冗余的保险**，不是必需。若编排方认为它扩大了面，删掉不影响 VSCode 用法。
3. **A-2 的行为变更面**：带扩展名且不存在的路径现在返回 404 而非 index.html。本仓库前端是标准 Vite SPA（客户端路由无扩展名），实测 `/settings`→200、`/missing`→200、`/missing.js`→404，未见误伤；但**没有对全量前端路由做枚举回归**（未自验）。
4. **`_frontend_dir` 若为软链接/联结点**（风险 §4-1）：因为 `frontend_root` 与 `candidate` **两侧都 `.resolve()`**，前缀比较自洽；本机 `desktop/dist` 无软链接，A6/A7/A8/A9 全绿说明本环境无误判。跨机软链接部署未自验。
5. **`Path(full_path).suffix` 的边角**：如 `/a.b/c`（中间段带点、末段无点）判为无扩展名 → 回落 index.html；`/foo.` 被判为有扩展名 → 404。未发现真实路由落在这些形态上，未逐一验证。

---

## 5. 补充：config.py 变更 + 原始回显（编排方授权后）

### 5.1 config.py 变更（`your_agent/core/config.py:106-112`）

先实读既有约定再写（未发明新机制）：
- `config.py:13-20` 的 `model_config = SettingsConfigDict(env_prefix="AGENT_", ..., env_file=".env", env_file_encoding="utf-8", extra="ignore", populate_by_name=True)` → 字段名 `stream_idle_timeout` 自动对应环境变量 **`AGENT_STREAM_IDLE_TIMEOUT`**，与既有 `mr_diff_max_lines` ↔ `AGENT_MR_DIFF_MAX_LINES` 完全同构（实读 `.env` 中已存在 `AGENT_MR_DIFF_MAX_LINES=` / `AGENT_MEMORY_DIR=` / `AGENT_PERMISSION_MODE=` 等键，风格一致），因此**不需要**写 `validation_alias`。
- 实读构造点确认 env/.env 真的会被读到：`your_agent/service/ws.py:631`、`your_agent/service/models_router.py:303,305,315,317`、`your_agent/tools/gitlab.py:341,470` 均为无参 `AgentConfig()` → 走 env + `.env`。

改动（`git diff` 原文，仅新增 8 行，无其它改动）:
```diff
@@ -103,6 +103,14 @@ class AgentConfig(BaseSettings):
     max_budget_usd: float | None = None
     max_turns: int | None = None
 
+    # ── Streaming ─────────────────────────────────────────────────────
+    # Agent.stream() 的 idle 超时（单位：秒）—— 对应 agent.py 中
+    # Agent.stream() 内的 idle_secs：SDK 消息流静默超过该时长即视为卡死，
+    # 记 warning 并抛 StreamIdleTimeoutError（不再静默 return）。
+    # 覆盖方式沿用本文件的既有约定：环境变量 AGENT_STREAM_IDLE_TIMEOUT
+    # （env_prefix="AGENT_"）或 .env 中的同名键。
+    stream_idle_timeout: float = 300.0
+
     # ── Diff ──────────────────────────────────────────────────────────
     mr_diff_max_lines: int = 2000
```

### 5.2 可配置性证明（本次补充的核心证据，全部真实回显）

**(a) 默认值 300，且字段确实被声明**
```
$ env -u AGENT_STREAM_IDLE_TIMEOUT .venv/Scripts/python.exe -c "
from your_agent.core.config import AgentConfig
print('stream_idle_timeout =', AgentConfig().stream_idle_timeout)
print('field declared:', 'stream_idle_timeout' in AgentConfig.model_fields)
"
stream_idle_timeout = 300.0
field declared: True
```

**(b) 环境变量 `AGENT_STREAM_IDLE_TIMEOUT` 生效（非 300 的值）**
```
$ AGENT_STREAM_IDLE_TIMEOUT=42 .venv/Scripts/python.exe -c "
from your_agent.core.config import AgentConfig
print('stream_idle_timeout =', AgentConfig().stream_idle_timeout)
"
stream_idle_timeout = 42.0
```

**(c) `.env` 机制生效**
```
$ env -u AGENT_STREAM_IDLE_TIMEOUT .venv/Scripts/python.exe - <<'PY'
import os, pathlib, tempfile
os.environ.pop("AGENT_STREAM_IDLE_TIMEOUT", None)
from your_agent.core.config import AgentConfig

probe = pathlib.Path(tempfile.mkdtemp()) / "probe.env"
probe.write_text("AGENT_STREAM_IDLE_TIMEOUT=99\n", encoding="utf-8")
print("temp env file:", probe)

# same mechanism the project uses (env_file=... in SettingsConfigDict), just
# pointed at a throwaway file so the repo's real .env is never touched
cfg = AgentConfig(_env_file=str(probe))
print("stream_idle_timeout =", cfg.stream_idle_timeout)
print("declared default    =", AgentConfig.model_fields["stream_idle_timeout"].default)
PY
temp env file: C:\Users\user001\AppData\Local\Temp\tmpbw73be49\probe.env
stream_idle_timeout = 99.0
declared default    = 300.0
```
说明：仓库根目录的真实 `.env` **未被改动**（`git status --porcelain -- .env` 输出为空），因此用 `_env_file=<临时文件>` 演示同一套 `env_file` 机制。

### 5.3 B2 重跑（这次用**真实 `AgentConfig`**，值由环境变量注入）

与首版不同点：首版用 `SimpleNamespace(stream_idle_timeout=3.0)`；本次 `a.config` 是**真实的 `AgentConfig()`**，3 秒这个值经 `AGENT_STREAM_IDLE_TIMEOUT=3` 从环境读入，链路为 环境变量 → `AgentConfig.stream_idle_timeout` → `Agent.stream()` 的 `idle_secs`。
```
$ AGENT_STREAM_IDLE_TIMEOUT=3 .venv/Scripts/python.exe - <<'PY'
import asyncio, logging, sys
logging.basicConfig(level=logging.DEBUG,
                    format="%(levelname)s:%(name)s:%(message)s", stream=sys.stdout)

from your_agent.core.agent import Agent, AgentError, StreamIdleTimeoutError
from your_agent.core.config import AgentConfig

class StallStub:
    async def query(self, prompt): pass
    def receive_messages(self):
        async def gen():
            await asyncio.sleep(60)   # never yields within the timeout
            yield 1
        return gen()

async def main():
    cfg = AgentConfig(memory_dir="./memory")      # REAL config, value from env var
    print("AgentConfig.stream_idle_timeout =", cfg.stream_idle_timeout, "(from AGENT_STREAM_IDLE_TIMEOUT)")
    a = Agent.__new__(Agent)                      # bypass __init__/SDK connect
    a.config = cfg                                # real AgentConfig, not a stub
    a._client = StallStub()
    loop = asyncio.get_event_loop(); t0 = loop.time()
    try:
        async for _ in a.stream("hi"):
            pass
        print("RESULT: stream ended normally  <-- BAD (silent return)")
    except StreamIdleTimeoutError as e:
        print(f"RESULT: raised {type(e).__name__}: {e}")
        print("elapsed: %.1fs" % (loop.time() - t0))
        print("is AgentError subclass (ws.py's existing except converts it to an error frame):",
              isinstance(e, AgentError))

asyncio.run(main())
PY
DEBUG:asyncio:Using proactor: IocpProactor
AgentConfig.stream_idle_timeout = 3.0 (from AGENT_STREAM_IDLE_TIMEOUT)
WARNING:your_agent.core.agent:Agent stream idle timeout after 3s (pending_subagents=0)  aborting turn; downstream sees an error, not a normal end.
RESULT: raised StreamIdleTimeoutError: Agent stream idle for more than 3s  turn aborted, response is incomplete.
elapsed: 3.0s
is AgentError subclass (ws.py's existing except converts it to an error frame): True
```
→ **日志出现 warning 行**（`WARNING:your_agent.core.agent:Agent stream idle timeout after 3s ...`），且**抛出 `StreamIdleTimeoutError`（非静默 return）**，`elapsed 3.0s` 证明生效值就是被配置的 3 秒。（回显里的 `` 是 Windows 控制台 GBK 码页对 U+2014 的渲染，非代码问题。）

编译/导入复核（三文件）:
```
$ .venv/Scripts/python.exe -m py_compile your_agent/core/config.py your_agent/service/app.py your_agent/core/agent.py
compile ok
$ .venv/Scripts/python.exe -c "from your_agent.core.agent import Agent; print('ok')"
ok
```

### 5.4 补充章节的"未做 / 偏离"与遗留

- **未顺手重构**：`agent.py` 一行未再动。`Agent.stream()` 仍保留 `getattr(self.config, "stream_idle_timeout", _DEFAULT_STREAM_IDLE_TIMEOUT_SECS)` 写法 —— 现在字段已声明，`getattr` 会直接取到；保留它是因为测试/调用方仍可能传入非 `AgentConfig` 的配置对象，且编排方明令"不顺手重构"。
- **遗留：同一默认值有两处定义** —— `config.py:112` 的 `stream_idle_timeout: float = 300.0` 与 `agent.py:27` 的 `_DEFAULT_STREAM_IDLE_TIMEOUT_SECS = 300.0`。前者是唯一生效来源（字段已声明后 `getattr` 必命中），后者退化为"非 AgentConfig 配置对象"的兜底。若编排方希望单一来源，可另开包把常量改成 `from your_agent.core.config import AgentConfig; DEFAULT = AgentConfig.model_fields["stream_idle_timeout"].default` —— **本次未做**（超出授权的最小改动范围）。
- **仍未做**：真实 Claude SDK 端到端（真凭证）的超时验证；`pytest`（`tests/**` 不在白名单）。
- **`.env` 未写**：没有把 `AGENT_STREAM_IDLE_TIMEOUT` 写进仓库根 `.env`（不在白名单，且该文件含密钥）；用户若要设值，在 `.env` 加同名键或设环境变量即可，机制已由 (c) 证明。