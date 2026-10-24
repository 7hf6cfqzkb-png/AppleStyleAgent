# P8 · `/preview` 敏感路径 deny-list — Developer 自检报告

包 ID: P8 | 波次: W3 | 角色: Developer
基线核对: 分支 `remediation/2026-10-25`，`git log --oneline -1` → `628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败`
前置核对: P2 提交 `156cc20` 存在于历史（`git log --all | grep 156cc20` 命中）；`_within_allowed_roots` 实测**在** `/preview` 内（现 `models_router.py:549-556`，调用点 `:558`）
Python: `.venv/Scripts/python.exe`（Python 3.11.15）

改动文件（白名单内**唯一**一个）:
```
 M your_agent/service/models_router.py
```
未 commit（按要求）；未触碰 `tests/**`、`ws.py`、`InputArea.tsx`、`.gitignore`、`.env`、git 历史。
`git diff --name-only` 里同时出现的 `ws.py` / `desktop/src/components/InputArea.tsx` / `sidecar/*.exe` / `*.vsix` **不是我改的** —— 是并行的 P3（占 `ws.py`+`InputArea.tsx`）与既有二进制改动，我的改动只经 Edit 工具落在 `models_router.py`（diff 仅 3 个 hunk，见 §1）。

> **安全声明（本包专项）**：全程**未**打印/粘贴/落盘 `.claude/settings.json` 的任何响应体或文件内容。所有 200 响应一律**只记状态码与字节数**；仅对 403 响应打印其 `detail` 错误文案（其中不含任何凭证）。

> **修订说明（附录 #1 / #2）**：首版提交后，编排方就我上报的缺口作出裁决，并**交回我本人**分两次补规则。**规则清单与样例期望值以文末「附录 #2」为准**（§1.4、§2.2、§附1.1(c) 均已被取代）；权威期望值表 = §附2.2.1（46 例）。历次变更要点：附录 #1 = 补 `logs` 组件 + `.log` 后缀、名字启发式收窄到非文档扩展名（当时豁免 `.md`/`.txt`）；附录 #2 = **文档豁免收窄为仅 `.md`**（`.txt` 回归名字启发式）、`*.log` 打包态风险裁定为无需改。§1.1–§1.3、§2.4–§2.10 及 §附1.2 的首版/历次回显均**保留原文**（那是各次裁决前的真实记录）。差异清单见 §附1.4-1 与 §附2.4。

---

## 1. 改了什么（文件:函数 + 手段）

全部改动在 `your_agent/service/models_router.py`，3 个 hunk（`@@ -186,0 +187,62 @@` / `@@ -468 +530,10 @@` / `@@ -490,0 +562,12 @@`）。

### 1.1 新增模块级常量 + 纯函数 `_is_preview_denied`（`models_router.py:187-246`）

新增位置：`clear_stop_flag` 之后、`create_rest_router` 之前。**模块级**（非嵌套）——因为 A6/A7 要求用 `-c` 直接 `from your_agent.service.models_router import _is_preview_denied` 调用。

**(a) 常量（实读原文 `models_router.py:196-205`）**
```python
_PREVIEW_DENIED_DIR_NAMES: frozenset[str] = frozenset(
    {".claude", ".git", ".ssh", ".aws", ".gnupg"}  # all are dot-names
)
_PREVIEW_DENIED_SUFFIXES: tuple[str, ...] = (".key", ".pem", ".p12", ".pfx")
_PREVIEW_DENIED_SUBSTRINGS: tuple[str, ...] = ("token", "secret")

# Kept distinct from the other two /preview refusals ("Preview restricted to
# the project directory", "Preview not supported for this file type") so a
# client — and a test — can tell which branch actually fired.
_PREVIEW_DENIED_DETAIL = "Preview denied for sensitive paths"
```

**(b) 纯函数（实读原文 `models_router.py:233-246`，docstring 见 `:208-232`）**
```python
    parts = [seg for seg in re.split(r"[\\/]+", rel_path) if seg and seg != "."]
    if not parts:
        return False
    lowered = [seg.lower() for seg in parts]

    if any(seg in _PREVIEW_DENIED_DIR_NAMES for seg in lowered):
        return True

    name = lowered[-1]
    if name == ".env" or name.startswith((".env.", "id_rsa", "id_ed25519", "credentials")):
        return True
    if name.endswith(_PREVIEW_DENIED_SUFFIXES):
        return True
    return any(sub in name for sub in _PREVIEW_DENIED_SUBSTRINGS)
```

手段要点：
- **不依赖文件系统**（无 `Path`、无 `os`）→ 可脱离运行环境直接单测（A6/A7）。
- 入参 = **相对命中允许根的 POSIX 相对路径**（调用方用 `p.relative_to(root).as_posix()` 产出）。
- 分隔符按 `[\\/]+` 容错（同时接受 `/` 与 `\`），跳过空段与 `.`。
- **逐路径分量**检查（`any(... for seg in lowered)`）——不是只匹配首段，故 `a/.claude/b.json` 会命中（实测见 §2 A6）。
- **大小写不敏感**（统一 `.lower()` 后再匹配）——Windows 下 `.CLAUDE/SETTINGS.JSON` 同样被拒（实测 §2 A3/A3b）。
- `re` 复用文件顶第 5 行**既有** import，未新增 import。

### 1.2 拒绝判定的插入位置（`models_router.py:562-573`）

插在**包含性校验之后**（`if not _within_allowed_roots(p)` 块，`:558-561`）、**存在性校验之前**（`if not p.exists()`，`:574`）。实读原文：
```python
        # Deny-list *after* containment and *before* existence: the relative
        # path is only meaningful once a root matched, and a sensitive path must
        # be refused identically whether or not it happens to exist.
        rel_posix = ""
        for root in allowed_roots:
            try:
                rel_posix = p.relative_to(root).as_posix()
                break
            except ValueError:
                continue
        if _is_preview_denied(rel_posix):
            raise HTTPException(status_code=403, detail=_PREVIEW_DENIED_DETAIL)
```
- 相对路径由**已存在**的 `allowed_roots`（`get_project_root().resolve()` + 可选 `meipass`）计算 —— 未新增允许根来源，未修改 P2 的 `_within_allowed_roots`。
- 该位置使 A8 成立：越界路径在**上一层**就以「越界」文案 403，永远进不到 deny 分支（实测 §2 A8）。

### 1.3 docstring 更新（`models_router.py:532-539`，§2.4 要求）

实读原文：
```
        SEC-2 (part 2): containment is NOT confidentiality. The project root
        itself holds agent configuration and logs, so "inside the root" was
        never a safety argument — ``.claude/settings.json`` was still served
        (200) and carried live credentials. ``_is_preview_denied`` therefore
        refuses a small set of known-sensitive relative paths *inside* the
        root. It runs **after** the containment test (so the two refusals stay
        distinguishable and an out-of-root path still reads as "restricted")
        and **before** the existence test (so a sensitive 404 never leaks)."""
```
（P2 原有段落原样保留，仅追加此段；同时函数上方新增 9 行注释块 `:187-195` 说明"包含性 ≠ 保密性"。）

### 1.4 deny 规则**完整清单**（实现 = `_is_preview_denied`）

设 `parts` = 相对路径按 `[\\/]+` 切分后的非空、非 `.` 段；`lowered` = 各段小写；`name` = 末段（basename）。

| # | 规则（**全部大小写不敏感**） | 作用域 | 命中样例 |
|---|---|---|---|
| R1 | 任一分量名为 `.claude` | 任一分量（含 basename） | `.claude/settings.json`、`a/.claude/b.json`、`.CLAUDE/SETTINGS.JSON` |
| R2 | 任一分量名为 `.git` | 任一分量 | `.git/config`、`deep/.Git/CONFIG` |
| R3 | 任一分量名为 `.ssh` | 任一分量 | `deep/.ssh/id_rsa` |
| R4 | 任一分量名为 `.aws` | 任一分量 | `.aws/credentials` |
| R5 | 任一分量名为 `.gnupg` | 任一分量 | `.gnupg/secring.gpg` |
| R6 | basename **等于** `.env` | basename | `.env` |
| R7 | basename **以** `.env.` **开头** | basename | `.env.local`、`.env.production`、`.env.example` |
| R8 | basename **以** `id_rsa` **开头** | basename | `id_rsa`、`id_rsa.pub` |
| R9 | basename **以** `id_ed25519` **开头** | basename | `id_ed25519`、`id_ed25519.pub` |
| R10 | basename **以** `credentials` **开头** | basename | `credentials`、`credentials.json` |
| R11 | basename **以** `.key` / `.pem` / `.p12` / `.pfx` **结尾** | basename | `app.key`、`cert.pem`、`client.p12` |
| R12 | basename **含子串** `token` | basename | `api_token.txt`、`token.json` |
| R13 | basename **含子串** `secret` | basename | `my_secret_notes.md`、`secrets.json` |
| — | 其余一律放行（`parts` 为空或仅 `.` 也放行→`False`） | | `docs/progress.md`、`desktop/src/App.tsx`、`your_agent/**/*.py` |

作用域说明（按 §2.2 字面）：R1–R5 是"**任一分量**"，R6–R13 是"**文件名**匹配"（只作用于 basename，不作用于中间目录段）。此取舍的后果见 §4-3。

---

## 2. 自检命令与原始回显

> **端口说明**：验收标准写死 `127.0.0.1:8000`。纪律 §0/§3 明令**不得动 8000**（实测该端口有既有进程 `LISTENING 35100`，非我启动、我未触碰），故我用**同一份代码**在**自己的空闲端口 8165** 起服务自验；curl 命令除端口外与验收标准逐字一致。另有一组对照用**改前源码进程内执行**，不占端口（§2.9）。
>
> **透明加密提示（给验证方）**：本机 `.py` 被 E-SafeNet 透明加密。实测把 `git show` 重定向到临时 `.py` 后，`head`/`grep` 读到的是**密文**（首行可见 `E-SafeNet LOCK`），而 Python 的 `io.open(..., encoding="utf-8")` 与 Read 工具读到的是**明文**。故请勿用 GNU grep/wc 校验 `.py` 内容。

### 2.0 基线 / 环境
```
$ git log --oneline -1 && git rev-parse --abbrev-ref HEAD
628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败
remediation/2026-10-25

$ .venv/Scripts/python.exe --version
Python 3.11.15

$ git log --oneline --all | grep -i 156cc20
156cc20 fix(state): P2 状态归属族 — SEC-2 / F-2be / F-3 / F-4 / F-5 / S-5 / S-8

$ .venv/Scripts/python.exe -c "from your_agent.paths import get_project_root,get_meipass;print(get_project_root().resolve());print(get_meipass())"
D:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project
None
```

### 2.1 A1 — 模块可导入
```
$ .venv/Scripts/python.exe -c "import your_agent.service.models_router; print('ok')"
ok
```
补充语法编译：
```
$ .venv/Scripts/python.exe -m py_compile your_agent/service/models_router.py
compiled-ok
```

### 2.2 A6 / A7 — 纯函数逐样例（`-c` 直接调用，未写任何仓库文件）
```
$ .venv/Scripts/python.exe -c '
from your_agent.service.models_router import _is_preview_denied as d
cases = [ ".claude/settings.json", "a/.claude/b.json", "logs/agent.log", ".CLAUDE/SETTINGS.JSON", ".Git/CONFIG", "deep/.ssh/id_rsa", ".env", ".env.local", "app.key", "cert.pem", "client.p12", "credentials.json", "id_rsa", "id_ed25519.pub", "my_secret_notes.md", "api_token.txt", "docs/progress.md", "desktop/src/App.tsx", "your_agent/service/models_router.py", "tests/__init__.py", "presets/providerPresets.json", "", ".", "DESKTOP/SRC/APP.TSX" ]
for c in cases:
    print(repr(c), "->", d(c))
'
'.claude/settings.json' -> True
'a/.claude/b.json' -> True
'logs/agent.log' -> False
'.CLAUDE/SETTINGS.JSON' -> True
'.Git/CONFIG' -> True
'deep/.ssh/id_rsa' -> True
'.env' -> True
'.env.local' -> True
'app.key' -> True
'cert.pem' -> True
'client.p12' -> True
'credentials.json' -> True
'id_rsa' -> True
'id_ed25519.pub' -> True
'my_secret_notes.md' -> True
'api_token.txt' -> True
'docs/progress.md' -> False
'desktop/src/App.tsx' -> False
'your_agent/service/models_router.py' -> False
'tests/__init__.py' -> False
'presets/providerPresets.json' -> False
'' -> False
'.' -> False
'DESKTOP/SRC/APP.TSX' -> False
```
逐条对齐 §1.4：R1→True（含 `a/.claude/b.json`，证明**逐分量**生效）；大小写变体 →True；`logs/agent.log` →**False**（未匹配任何规则，缺口见 §4-1）；`docs/progress.md` / `desktop/src/App.tsx` →**False**（A7 反向哨兵达标）。

### 2.3 服务启动（验收方启停步骤的等价物，端口 8165）
```
$ .venv/Scripts/python.exe -m uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8165 --log-level warning
（后台启动）
$ curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8165/health
200
```

### 2.4 A2 / A3 / A4 / A5 / A8 —— 验收命令原文 + 回显（含状态码**与**响应体文案）

探针（逐字执行的包装函数，保真贴出）：
```bash
probe() {
  label="$1"; p="$2"
  body=$(mktemp)
  code=$(curl -s -o "$body" -w "%{http_code}" --get --data-urlencode "path=$p" http://127.0.0.1:8165/preview)
  bytes=$(wc -c < "$body" | tr -d ' ')
  echo "[$label] path=$p"; echo "  status=$code  bytes=$bytes"
  case "$label" in
    A2|A3|A4|A8) if [ "$code" = "403" ]; then echo "  body=$(cat "$body")"; else echo "  body=[WITHHELD: non-403 response, refusing to print]"; fi ;;
    A5) echo "  body(first 80 chars)=$(head -c 80 "$body" | tr '\n' ' ')" ;;
  esac
  rm -f "$body"
}
```
原始回显：
```
server up on 8165 after 1s
health=200
==================================================
[A2] path=D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/.claude/settings.json
  status=403  bytes=47
  body={"detail":"Preview denied for sensitive paths"}
[A3] path=D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/.CLAUDE/settings.json
  status=403  bytes=47
  body={"detail":"Preview denied for sensitive paths"}
[A4] path=D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/.env
  status=403  bytes=47
  body={"detail":"Preview denied for sensitive paths"}
[A5] path=D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/docs/progress.md
  status=200  bytes=10718
  body(first 80 chars)=# 工作进度文档  > 最后更新：2026-10-12 | 可新会话无缝继续  --
[A8] path=C:/nonexistent-probe-xyz.json
  status=403  bytes=56
  body={"detail":"Preview restricted to the project directory"}
==================================================
extra: lowercase-drive variant of A2
[A3b] path=D:/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/.Claude/SETTINGS.JSON
  status=403  bytes=47
```
逐项判定：

| # | 期望 | 实测 | 结论 |
|---|---|---|---|
| A1 | `ok` | `ok` | ✅ |
| A2 | **403** + **专用 deny 文案** | `403` + `Preview denied for sensitive paths` | ✅（改前 `200/815B`，见 §2.9） |
| A3 | **403** + 专用 deny 文案（大小写变体） | `403` + 同文案；另测 `.Claude/SETTINGS.JSON` 亦 `403` | ✅ |
| A4 | **403** + **deny 专用文案**（与"不支持的类型"**不同**） | `403` + `Preview denied for sensitive paths`（≠ `Preview not supported for this file type`） | ✅（两分支文案实跑对照见 §2.9） |
| A5 | **200** 且字节数 > 0 | `200` + `10718` B | ✅（与改前**同值**，见 §2.9） |
| A6 | 逐样例与 §2.2 规则对齐 | 见 §2.2（24 样例） | ✅ |
| A7 | 两样例均 `False` | 均 `False` | ✅ |
| A8 | **403** + `Preview restricted to the project directory` | `403` + `Preview restricted to the project directory` | ✅（未被 deny 分支污染） |
| A9 | 失败数 ≤ 16 | `16 failed, 168 passed, 1 skipped` | ✅ |

### 2.5 反向哨兵扩展（A5/A7 之外，防过度拦截：正常工程文件必须仍 200）
```
$ probe S1 "$ROOT/desktop/src/App.tsx"
[S1] status=200 bytes=10829  path=.../desktop/src/App.tsx
$ probe S2 "$ROOT/your_agent/service/models_router.py"
[S2] status=200 bytes=25005  path=.../your_agent/service/models_router.py
$ probe S3 "$ROOT/docs/superpowers/orchestration/tasks/P8-preview-deny.md"
[S3] status=200 bytes=9114  path=.../docs/superpowers/orchestration/tasks/P8-preview-deny.md
$ probe S4 "$ROOT/presets/providerPresets.json"
[S4] status=404 bytes=27  path=.../presets/providerPresets.json      # 该文件在本机不存在（非 deny 造成）
$ probe S5 "$ROOT/tips.md"
[S5] status=404 bytes=27  path=.../tips.md                          # 同上不存在
```
`.tsx` / `.py` / `.md` 三类用户工程文件**均 200**，deny-list 未误伤正常预览（A5+A7 的一对反向哨兵同时绿）。

### 2.6 残余敞口（如实记录，见 §4-1）
```
$ probe R1 "$ROOT/logs/agent.log"
[R1] status=200 bytes=911521  path=.../logs/agent.log
$ ls logs/*.log
logs/agent.log
logs/errors.log
```
→ `logs/*.log` **仍可被 /preview 读出**（911,521 B）。按 §2.2 的字面规则它不匹配任何 deny（无 dot-dir、文件名不匹配任何模式），我未擅自扩大规则。

### 2.7 区分度旁证：第三条 403 分支仍存在
```
[C1 exe: non-whitelisted suffix, inside root, exists] status=403 bytes=53 body={"detail":"Preview not supported for this file type"}
[C2 'notes.env': same '.env'-suffix shape, NOT in deny set] status=404 bytes=27 body={"detail":"File not found"}
```
C1 证明"扩展名白名单"那条 403 与文案**依然存在**（53 字节，与编排方记录的改前 `.env` 响应**同尺寸同文案**），故 A4 的新文案与它是**可区分**的；C2 证明我**没有**把 `.env` 后缀形态（如 `notes.env`）一并拦死（未过度拦截）。

### 2.8 A9 — pytest（失败数不得变多）
```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no -rf 2>&1 | grep -E "^(FAILED|[0-9]+ (failed|passed))"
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
16 failed, 168 passed, 1 skipped, 1 warning in 25.80s
```
另一轮完整运行（未过滤）结论相同：`16 failed, 168 passed, 1 skipped, 1 warning in 26.75s`。

- **失败数 16 ≤ 16** ✅，且 `168 passed / 1 skipped` 与基线**逐值相同**。
- 与 `reports/pytest-baseline-failures.txt` 比对：我的失败集合是基线文件的**真子集**（少 `test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session`）→ **无新增失败**。基线文件本身有 **17** 条（比任务包所述 16 多 1），差异项即该 ws 用例（疑为不稳定用例，且此刻有并行开发者在改 `ws.py`）。详见 §4-8。
- 测试集中**不存在**任何 preview 相关用例（`pytest tests/ -q --co | grep -i preview` 无输出）→ 本包的回归证据只能由 §2.4–§2.7 的实测承担，测试套件无法覆盖。

### 2.9 区分度对照实验：**改前代码**（`156cc20`）进程内实跑

为**独立复现"修复前对照值"**（而非引用任务包结论），我把 `156cc20:your_agent/service/models_router.py` 取出后在**进程内**（TestClient，不占端口、不碰 8000）驱动旧 `/preview`，**只打印状态码与字节数**：
```
$ git show 156cc20:your_agent/service/models_router.py > "$TMPD/old_mr.py"
$ head -1 "$TMPD/old_mr.py"
b#e X  E-SafeNet  LOCK ...          # ← 重定向后落盘的是密文（head 读到密文）
$ .venv/Scripts/python.exe -c '<exec 旧源码 → create_rest_router(None) → TestClient>' "$TMPD/old_mr.py"
StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
PRE-A2  .claude/settings.json: status=200 bytes=815 detail=WITHHELD (200 body is the file itself)
PRE-A4  .env: status=403 bytes=53 detail=Preview not supported for this file type
PRE-A8  C:/nonexistent-probe-xyz.json: status=403 bytes=56 detail=Preview restricted to the project directory
PRE-A5  docs/progress.md: status=200 bytes=10718 detail=WITHHELD (200 body is the file itself)
```
（`exec` 成功即证明 Python 读到的是**明文**；P2 的 `create_rest_router` 不需要真的 `SessionManager`，`/preview` 从不使用该参数，故传 `None`。）

对照结果（改前 → 改后）：

| 项 | 改前（`156cc20` 实跑） | 改后（8165 实跑） | 是否**可判别** |
|---|---|---|---|
| `.claude/settings.json` | `200` / **815 B**（响应体即文件本身） | `403` / 47 B / deny 文案 | ✅ 状态码与字节数都变 |
| `.env` | `403` / 53 B / `Preview not supported for this file type` | `403` / 47 B / `Preview denied for sensitive paths` | ✅ **状态码相同**，靠**文案**判别（A4 的判别力由此成立） |
| `C:/nonexistent-probe-xyz.json` | `403` / 56 B / `Preview restricted to the project directory` | 同左（**未变**） | 见 §3-3（任务包对照值写的是 404，与实跑不符） |
| `docs/progress.md` | `200` / **10718 B** | `200` / **10718 B** | ✅ 字节数**逐字节相同** ⇒ 未误伤 |

→ 改前的 `200 / 815 B` **与我实跑到的值完全一致**，独立复现了编排方 §1 的实测；A4 的"两条 403 文案不同"亦由**改前代码实跑**证实（不是靠断言状态码）。

### 2.10 收尾
```
$ netstat -ano | grep ":8165 " | grep -i listening
（无输出 ⇒ 我起的 8165 实例已退出）
$ netstat -ano | grep ":8000 " | grep -i listening
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       35100   # 既有进程，未被触碰
```

---

## 3. 未做 / 偏离（必须有）

1. **端口偏离（已声明）**：A2–A8 跑在 **8165**，不是 8000。原因：8000 被既有进程 `35100` 占用，纪律禁止 kill/动它。curl 命令除端口外与验收标准逐字一致；**每条的期望值我逐条实测通过**。请在 8000 上用改后代码复跑确认（注意：`_is_preview_denied` 与端口无关，端口不影响判定）。
2. **未在 8000 上做"改前"HTTP 实测**：任务包 §1 的 `200/815B` 是编排方实测值，我没有在 8000 上复跑旧代码（纪律禁止动 8000）。替代做法是 §2.9：用 `156cc20` 的**真实改前源码**在进程内跑出**同样的 200 / 815 B** —— 属**等价且独立**的复现，但**执行载体**（进程内 TestClient）与编排方的（HTTP on 8000）不同，如实声明。
3. **A8 的"修复前对照"与实测不符（仅对照值需更正，判据本身已满足）**：任务包 A8 写"修复前对照 = `404 File not found`（真判别）"。但用 `156cc20` 源码实跑 `C:/nonexistent-probe-xyz.json` 得到的是 **`403` + `Preview restricted to the project directory`**（§2.9）—— 因为 **P2 的包含性校验已经先于存在性生效**，该路径在 P2 之后就不可能走到 `p.exists()`。所以那个 404 是 **P2 之前**的行为。A8 的**期望值**（文案为包含性消息、未被 deny 分支污染）我已实测满足；我只是如实指出对照值标注有误，**未改动 §3 任何判据**。
4. **未新增单测**：`tests/**` 不在白名单。A6/A7 用 `-c` 直接调用完成（未在 `tests/**` 下写入任何文件；除本报告外未新增/改动任何其它仓库文件）。§2.8 已说明测试集内无 preview 用例。
5. **未处理 git 历史凭证 / 未 `git rm --cached` / 未改 `.gitignore` / 未改写历史**：明确不在本包范围，属用户决策。`your_agent/service/models_router.py` 的 diff 只含本包 3 个 hunk，未夹带无关改动。
6. **未顺手重构**：`models_router.py` 其余部分**一行未动** —— 含 P5 将接手的 `_stop_flags` / `_active_agents` / `request_stop` / `kill_agent_subprocess` / `clear_active_agent`，以及 `/preview` 的 `html`/`text` 分支、`meipass` 允许根、`_collect_skills`、`upload_file`、`get_presets` 等。P2 的 `_within_allowed_roots`（现 `:549-556`）也**未改**。
7. **未 commit**、**未跑 `npm run build`**、**未 kill 8000 端口进程**（§2.10 为证）。
8. **`logs/*.log` 未纳入 deny**：见 §4-1（按 §2.2 字面规则它不匹配）。这是本包**已知的未关闭缺口**，我未擅自扩规则。

---

## 4. 遗留不确定项

1. **`logs/*.log` 仍然敞开（最需要编排方裁决的一条）**：实测 `logs/agent.log` → `200 / 911,521 B`（§2.6），`logs/errors.log` 同样存在。任务包 §1 把 `logs/*.log` 明列为"受影响面"，P2 的 docstring 也点名 `logs/agent.log`，但 **§2.2 的规则清单里没有 `logs` 这一项**。我按规则**字面**实现（未擅自加 `logs`/`*.log`），于是本条**未被关闭**。若编排方认为需要关，请开后续包/授权扩白名单；我不确定是否有意留白。
   - **自评误伤面**：把 `logs/` 整体 deny 的误伤风险低（用户极少预览应用自身日志）；把 `*.log` 全 deny 的误伤风险略高（用户可能想预览自己工程的日志文件）。
2. **过度拦截：可能误伤的正常文件（自评）**——以下是我认为**最可能**被误伤的形态，**均已按 §2.2 要求实现，未擅自收窄**：
   - **`*token*` / `*secret*` 子串匹配**（R12/R13）是最宽的两条：会拦 `docs/tokens.md`、`src/secret_utils.ts`、`my-secrets-notes.md`、`tokenizer.md`（含 "token" 子串！）等**正常用户文件**。若你的工程里有名字带 token/secret 的普通文档或源码，预览会变成 403。
   - `credentials*`（R10）会拦 `credentials.md` 这类同名文档。
   - `*.key`（R11）除真密钥外，也可能拦 `keymap.key` 之类的定义文件。
   - `id_rsa*`（R8）会连公钥 `id_rsa.pub` 一起拦（无害，公钥非密）。
   - `.git/`（R2）会拦 `.git/config`、`.git/COMMIT_EDITMSG` 等；正常用户不预览，可接受。
   - **已实测未误伤**：`docs/progress.md`、`desktop/src/App.tsx`、`your_agent/service/models_router.py`、本任务包 md（§2.5）。但**未对全仓库路径做穷举回归**（未自验）。
3. **判定作用域是"basename"还是"任一分量"（我的解释，可能不符合编排方本意）**：§2.2 写"**文件名**匹配"，故 R6–R13 我只作用于 **basename**，不作用于中间目录段。后果：`secrets/notes.md`、`tokens/readme.md`、`credentials/foo.json` 这类**目录名**不拦。若本意是"任何分量含 token/secret 都拦"，规则需要扩张（但会把 `docs/tokens/...` 也拦掉，误伤更大）。我选了**误伤更小**的解释。
4. **A3（大小写）的判别力无法完全归因于我的 `.lower()`**：Windows 下 `Path.resolve()`（Python 3.8+ 走 `GetFinalPathNameByHandle`）往往会把路径归一为**真实大小写**，因此 `.CLAUDE/settings.json` 很可能在进入判定前就已变成 `.claude/settings.json`。我的 `.lower()` 是**显式保险**（纯函数 `-c` 直接调用时也验证了 `.CLAUDE/SETTINGS.JSON` → `True`，那一步**不经过** `resolve()`，故小写逻辑确实独立生效）。但"HTTP 层面 403 由哪一层拦下"我**未做逐层归因**（未自验）。
5. **打包/冻结态未自验**：本机 `get_meipass()` 为 `None`（dev 模式），`allowed_roots` 只有工程根。冻结态会把 install root / `_MEIPASS` 也作为允许根，届时若 `_MEIPASS` 下的**前端构建产物或资源路径**含 `token`/`secret` 子串（例如某个 hash 文件名恰好含 `token`），会**误伤前端资源的预览**。**未在打包态验证**（需另一套环境）。
6. **相对路径 / 空路径行为未变**：`path` 为空串或 `.` 时 `rel_posix` 为 `""` 或 `"."` → `_is_preview_denied` 返回 `False`（实测），随后照旧走扩展名分支（空串/目录 → `403 Preview not supported for this file type`）。即**行为与改前一致**，未引入新的 403 语义；但这也意味着"目录预览"仍返回的是"类型不支持"而非更明确的文案（非本包范围）。
7. **`presets/providerPresets.json` 未被 deny**（改动前 docstring 点名过它）：实测该文件在本机**不存在**（§2.5 S4 → 404），故未能实测其 200 行为；且它不在 §2.2 规则内（文件名不含 token/secret，非 dot-dir）。**若它内含 provider 密钥，则仍是一个敞口**——我未擅自纳入（属规则外的扩张）。仅作为事实记录，供编排方判断。
8. **基线对照差异（A9）**：`reports/pytest-baseline-failures.txt` 记录 **17** 条 FAILED，而任务包写基线为 **16 failed**；我两轮实跑均为 **16**，差异项是 `test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session`（基线文件里有、我的运行里通过）。倾向解释为该 ws 用例**不稳定**（且此刻 P3 正在改 `ws.py`），但**我未调查**该用例失败原因，也未确认基线文件 17 条的采集口径。我的失败集合是基线文件的真子集 ⇒ **无新增失败**；A9 的"≤16"按字面满足。
9. **未做全仓库 deny 漏检穷举**：我没有枚举工程内**全部**被跟踪文件去检查哪些会被新规则 403（未自验）。已知会 403 的实际路径仅 `test` 到 `.claude/**`、`.env`。若编排方需要"影响面清单"（哪些现存工程文件从 200 变 403），需另跑一次全量扫描。

---
---

# 附录 #1（编排方裁决后追加）

包 ID: P8 | 角色: Developer（**同一写者**，未新开包）
裁决来源: 编排方消息「P8 附录 #1」，就我上报的 §4-1（`logs/*.log` 敞口）与 §4-2（`*token*`/`*secret*` 误伤文档）作出裁决并交回本人执行。
改动范围: 仍**仅** `your_agent/service/models_router.py`（现 3 个 hunk，`111 insertions(+), 1 deletion(-)`）；未 commit；未动 8000；未改 `tests/**`。
安全声明不变：仍未打印 `.claude/settings.json` 的响应体或内容。

---

## 附1.1 改了什么（增量）

### (a) 裁决 1 —— 新增 `logs` 组件规则 + `.log` 后缀规则

- `models_router.py:200-202`：`_PREVIEW_DENIED_DIR_NAMES` 增加 `"logs"`：
```python
_PREVIEW_DENIED_DIR_NAMES: frozenset[str] = frozenset(
    {".claude", ".git", ".ssh", ".aws", ".gnupg", "logs"}
)
```
- `models_router.py:255-258`：新增后追加的 `.log` 后缀判定：
```python
    # The agent's own logs — caught by component (``logs/…``) or by extension
    # (``build.log``) wherever they live.
    if name.endswith(".log"):
        return True
```
- 依据已写入代码注释（`models_router.py:196-199`）：`logs` 是 agent 自身日志目录，其日志含 prompt / 绝对路径 / 工具输出。

### (b) 裁决 2 —— 名字启发式收窄到非文档扩展名

- `models_router.py:205-207` 新增：
```python
# Document extensions are exempt from the *name heuristics* (see
# `_is_preview_denied`) — but never from the component rules.
_PREVIEW_DOC_SUFFIXES: tuple[str, ...] = (".md", ".txt")
```
- `models_router.py:260-267` 新增**豁免分支**（放在组件规则与 `.log` 规则**之后**、名字启发式**之前**）：
```python
    # Documentation is exempt from the *name heuristics* only. ``.md``/``.txt``
    # are not credential carriers, and over-blocking them would defeat the
    # feature outright — this sidebar exists to show documents and code, and a
    # filename containing "token" (``tokenizer.md``) is a false positive. A
    # secret actually written into a ``.md`` is covered by the component rules
    # above and by the user's own hygiene, not by filename guessing.
    if name.endswith(_PREVIEW_DOC_SUFFIXES):
        return False
```
- **取舍理由已按要求写进代码注释**（上引 5 行）。docstring 的规则清单同步重写（`models_router.py:226-241`），明确区分「组件规则（对所有扩展名生效）」与「名字启发式（仅非文档扩展名）」。

### (c) 更新后的 deny 规则**完整清单**（取代 §1.4）

判定顺序（实读 `models_router.py:243-270`）：**组件规则 → `.log` 后缀 → 文档豁免 → 名字启发式**。

| 阶段 | 规则（**全部大小写不敏感**） | 作用域 / 豁免 | 样例 → 值 |
|---|---|---|---|
| ① 组件 | 任一分量为 `.claude` / `.git` / `.ssh` / `.aws` / `.gnupg` / **`logs`** | **任一分量**；**不受**文档豁免影响 | `.claude/README.md`→True（A12）；`logs/agent.log`→True（A10）；`notlogs/x.json`→False |
| ② 后缀 | basename 以 `.log` 结尾 | basename；**不受**文档豁免影响 | `build.log`→True；`a/b/deep.log`→True；`log.md`→False |
| ③ 豁免 | basename 以 `.md` / `.txt` 结尾 → 直接放行（`False`） | **仅豁免第 ④ 阶段**，不豁免 ①② | `docs/tokens.md`→False（A11）；`docs/secret.txt`→False |
| ④ 名字启发式（**仅非文档扩展名**） | basename 等于 `.env` / 以 `.env.` 开头；以 `id_rsa` / `id_ed25519` / `credentials` 开头；以 `.key`/`.pem`/`.p12`/`.pfx` 结尾；含 `token` / `secret` | basename | `config/token.json`→True（A13）；`.env`→True；`src/secrets.ts`→True；`my_secret_notes.md`→**False**（收窄）；`api_token.txt`→**False**（收窄） |
| — | 其余放行（`parts` 空或仅 `.` 也放行） | | `docs/progress.md`→False；`desktop/src/App.tsx`→False |

---

## 附1.2 自检命令与原始回显

### 附1.2.1 A1（未回归）+ 纯函数 37 样例（0 mismatch）

判定脚本对每个样例带**期望值**断言（因此不是"打印了就算过"）：
```
$ .venv/Scripts/python.exe -c "import your_agent.service.models_router; print('ok')"
ok
$ .venv/Scripts/python.exe -m py_compile your_agent/service/models_router.py
compiled-ok

$ .venv/Scripts/python.exe -c '<expect 字典 + 逐项断言>'
OK  'logs/agent.log' -> True (expected True)
OK  'logs/errors.log' -> True (expected True)
OK  'build.log' -> True (expected True)
OK  'a/b/deep.log' -> True (expected True)
OK  'docs/tokens.md' -> False (expected False)
OK  '.claude/README.md' -> True (expected True)
OK  'config/token.json' -> True (expected True)
OK  'docs/progress.md' -> False (expected False)
OK  '.claude/settings.json' -> True (expected True)
OK  'a/.claude/b.json' -> True (expected True)
OK  '.CLAUDE/SETTINGS.JSON' -> True (expected True)
OK  '.env' -> True (expected True)
OK  '.env.local' -> True (expected True)
OK  'app.key' -> True (expected True)
OK  'cert.pem' -> True (expected True)
OK  'client.p12' -> True (expected True)
OK  'credentials.json' -> True (expected True)
OK  'id_rsa' -> True (expected True)
OK  'id_ed25519.pub' -> True (expected True)
OK  'desktop/src/App.tsx' -> False (expected False)
OK  'your_agent/service/models_router.py' -> False (expected False)
OK  'presets/providerPresets.json' -> False (expected False)
OK  'tests/__init__.py' -> False (expected False)
OK  '' -> False (expected False)
OK  '.' -> False (expected False)
OK  'my_secret_notes.md' -> False (expected False)
OK  'api_token.txt' -> False (expected False)
OK  'credentials.md' -> False (expected False)
OK  'docs/secret.txt' -> False (expected False)
OK  'README.md' -> False (expected False)
OK  'src/secrets.ts' -> True (expected True)
OK  'docs/tokens/readme.md' -> False (expected False)
OK  'notlogs/x.json' -> False (expected False)
OK  'LOGS/AGENT.LOG' -> True (expected True)
OK  'foo.MD' -> False (expected False)
OK  'log.md' -> False (expected False)
MISMATCHES: 0
```
新验收对应：**A11** `docs/tokens.md`→`False` ✅；**A12** `.claude/README.md`→`True` ✅（组件规则先于豁免，故对 `.md` 仍生效）；**A13** `config/token.json`→`True` ✅。同时 §2.2 的旧样例除 3 个（见 §附1.4）外**全部保持**，无回归。

### 附1.2.2 端到端（端口 8165，同 §2 探针；仅 403 打印文案）
```
server up on 8165 after 1s
==================== addendum #1 ====================
[A10] status=403  bytes=47  path=.../logs/agent.log
  body={"detail":"Preview denied for sensitive paths"}
[A11e2e] status=403  bytes=47  path=.../logs/errors.log
[A14] status=200  bytes=10718  path=.../docs/progress.md
  body(first 60 chars)=# 工作进度文档  > 最后更新：2026-10-12 | 可新
==================== prior criteria (must not regress) ====================
[A2] status=403  bytes=47  path=.../.claude/settings.json
  body={"detail":"Preview denied for sensitive paths"}
[A3] status=403  bytes=47  path=.../.CLAUDE/settings.json
  body={"detail":"Preview denied for sensitive paths"}
[A3b] status=403  bytes=47  path=.../.Claude/SETTINGS.JSON
  body={"detail":"Preview denied for sensitive paths"}
[A4] status=403  bytes=47  path=.../.env
  body={"detail":"Preview denied for sensitive paths"}
[A5] status=200  bytes=10718  path=.../docs/progress.md
[A8] status=403  bytes=56  path=C:/nonexistent-probe-xyz.json
  body={"detail":"Preview restricted to the project directory"}
[S1] status=200  bytes=10829  path=.../desktop/src/App.tsx
[S2] status=200  bytes=26546  path=.../your_agent/service/models_router.py
[S3] status=200  bytes=9114   path=.../docs/superpowers/orchestration/tasks/P8-preview-deny.md
[S6] status=200  bytes=34206  path=.../desktop/src/components/InputArea.tsx
```
判定：**A10** `403` + deny 文案 ✅；**A14** `200` 且字节数 **10718**（与改前**逐字节相同**）✅；A2–A8 全部**未回归** ✅；`.tsx`/`.py`/`.md` 正常工程文件仍 `200` ✅。

### 附1.2.3 A10 / A14 的**改前对照**（`156cc20` 旧源码进程内实跑）
```
PRE-A10  logs/agent.log:   status=200 bytes=957742 detail=WITHHELD (200 body is the file itself)
PRE-A10b logs/errors.log:  status=200 bytes=104026 detail=WITHHELD (200 body is the file itself)
PRE-A14  docs/progress.md: status=200 bytes=10718  detail=WITHHELD (200 body is the file itself)
PRE-A11  docs/tokens.md:   status=404 bytes=27     detail=File not found
PRE-A12  .claude/README.md:status=404 bytes=27     detail=File not found
```
- **A10 对照**：改前 `logs/agent.log` = **200**（响应体即文件本身，`WITHHELD`）。字节数**可变** —— 同一文件我在本轮先后测得 `911,521 B`（§2.6 R1，04:0x）与 `957,742 B`（本次，04:3x）：它是**运行中持续追加**的活日志。编排方记的 "911KB" 与我 §2.6 的实测一致；关键是**状态码 200 → 403**。
- **A14 对照**：改前 `200 / 10718 B`，改后 `200 / 10718 B` —— **逐字节相同**，证明收窄名字启发式**未误伤**正常 `.md` 预览。
- **A11/A12 的对照值说明**：这两项是**纯函数**判据，判定函数在改前**根本不存在**（`156cc20` 无 `_is_preview_denied`），故其"改前"不是某个状态码，而是"不存在该拒绝语义"。上表旧代码对这两个路径返回的 `404 File not found` 还说明：**这两个路径在本仓库中并不存在**，因此**无法**给出端到端对照（且我未创建它们 —— 仓库文件不在白名单）。A11/A12 的判别力来自它与 A10/A14 的**配对**（一端收紧、一端不误伤），而非单点状态码。

### 附1.2.4 A9（未回归）
```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no -rf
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
16 failed, 168 passed, 1 skipped, 1 warning in 24.46s
```
`16 ≤ 16` ✅，`168 passed / 1 skipped` 与基线**逐值相同**，失败集合仍是 `pytest-baseline-failures.txt` 的真子集（无新增）。

### 附1.2.5 收尾
```
$ netstat -ano | grep -E ":(8165|8000) " | grep -i listening
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       35100   # 既有进程，未触碰
（8165 无输出 ⇒ 已退出）
$ git log --oneline -1
628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败      # 未 commit
$ git diff -U0 -- your_agent/service/models_router.py | grep -c "^@@"
3
```

---

## 附1.3 未做 / 偏离

1. **端口仍为 8165（非 8000）**：同首版，纪律禁止动 8000（实测仍在 `LISTENING 35100`）。A10/A14 的 curl 命令除端口外与验收标准逐字一致。
2. **A11/A12 无端到端对照，仅有纯函数值**：原因见 §附1.2.3 —— 两个被检路径在本仓库**不存在**，且仓库文件不在白名单，我**未创建**它们。因此这两项的"改前对照"本质是"该拒绝语义不存在"，我未伪造状态码对照。
3. **A10 的改前字节数可变**：`logs/agent.log` 是活日志，两次测得 911,521 B 与 957,742 B。故"改前对照"我给出的是**状态码 200**（稳定判据）+ 字节数量级，而非单一固定字节数。
4. **未新开包、未换写者**：按裁决"交回你本人执行"，改动与首版**同一作者、同一文件**，无第二写者介入。
5. **未顺手重构**：增量只碰 deny 常量、`_is_preview_denied` 与其 docstring；`/preview` 的处理流程、`_within_allowed_roots`、扩展名白名单（**仍列着 `.log`**，只是 deny 先于它生效）、其余端点**一行未动**。
6. **未处理 git 历史凭证 / 未改 `.gitignore` / 未 `git rm --cached`**（仍不在本包范围）。
7. **未改 `tests/**`**：A10–A14 全部用 `-c` 与 curl 完成，未新增测试文件。
8. **未跑 `npm run build`**、**未 commit**。

---

## 附1.4 遗留不确定项

1. **与首版的行为差异清单（3 项，均已在上文回显中体现）** —— 这是裁决 2 的**预期收窄/收紧**，不是回归：
   | 路径 | 首版（§2.2 回显） | 现版 | 归属 |
   |---|---|---|---|
   | `logs/agent.log` | `False` | **`True`** | 裁决 1（收敛敞口，A10） |
   | `my_secret_notes.md` | `True` | **`False`** | 裁决 2（`.md` 豁免，预期收窄） |
   | `api_token.txt` | `True` | **`False`** | 裁决 2（`.txt` 豁免，预期收窄） |
2. **`.txt` 被等同 `.md` 豁免，是我按裁决字面执行的**：裁决只写"`.md` 与 `.txt` 豁免名字启发式"，我把两者放进同一个 `_PREVIEW_DOC_SUFFIXES`。副作用：`secrets.txt`、`tokens.txt`、`id_rsa.txt` 这类**纯文本但名字像凭证**的文件现在**不会被**名字启发式拦下（仍受组件规则约束）。裁决理由（".txt 按性质不是凭证载体"）我照此执行，但**若实际有 `.txt` 形式的密钥清单，这是新开的敞口**——请编排方确认 `.txt` 是否确应豁免（我未擅自只豁免 `.md`）。
3. **`.log` 规则会拦"用户自己的日志"**：任何位置的 `*.log` 现在一律 403（如用户工程里的 `build.log`、`test-results.log`）。裁决依据是"前端 `previewFiles` 唯一来源为 Write 工具调用、不存在预览日志功能"，我**未独立复核**前端该结论（只按裁决执行）。若该前提在未来变化，这条会砸到用户功能。
4. **组件 `logs` 只匹配**精确**分量名 `logs`**：`notlogs/`、`logs-2024/`、`mylogs/` **不**被拦（实测 `notlogs/x.json`→False）。这是按裁决"任一路径分量为 `logs`"的字面实现；若真实的日志目录名可能带后缀/前缀变化（如 `logs.old/`），需要扩规则。**未穷举**本机所有日志目录形态。
5. **大小写与 `resolve()` 的归因仍未做**（承接首版 §4-4）：`.md` 豁免用的是 `.lower()` 后的 `endswith(".md")`，故 `foo.MD`→False（实测）；组件规则同理 `LOGS/AGENT.LOG`→True（实测，**不经过** `resolve()` 的纯函数调用也成立）。HTTP 层面究竟由哪一层拦下仍未逐层归因。
6. **误伤自评（更新后）**：收窄后，最可能的误伤源从 `*.md`/`*.txt` **移到了代码类扩展名** —— 即名字含 `token`/`secret` 的**源码**仍会被拦：`src/secrets.ts`→True（实测）、`tokens.js`、`secret_utils.py`、`config/token.json`（实测 True）。这是裁决 2 明确保留的语义（"仅对非文档扩展名生效"），**我不认为这是缺陷，但请确认"token/secret 出现在 .py/.ts/.json 文件名里"是否在预期内**。已实测未误伤：`docs/progress.md`、`desktop/src/App.tsx`、`desktop/src/components/InputArea.tsx`、`your_agent/service/models_router.py`、本任务包 md（§附1.2.2）。
7. **仍未做全仓库影响面穷举**（承接首版 §4-9）：未枚举全部被跟踪文件核对"哪些从 200 变 403"。新增规则后，预期新增的 403 面 = `logs/**` 全部文件 + 任意位置的 `*.log`。**未自验**该清单的完整性。
8. **打包/冻结态仍未自验**（承接首版 §4-5）：`_MEIPASS` 为允许根时，若打包资源里存在名为 `logs` 的目录或 `*.log` 文件（构建日志！），会在打包态被 403。**这是一个新增的、值得编排方注意的打包态风险**：构建产物中带 `*.log` 并非罕见。未在打包态验证。

---
---

# 附录 #2（**本包最后一次附录**）

包 ID: P8 | 角色: Developer（同一写者）
裁决来源: 编排方消息「P8 附录 #2」—— 裁决 A（要改：文档豁免收窄为仅 `.md`）、裁决 B（**无需改**：`.log` 打包态误拦作为已接受残余风险）、附加核查（`presets/providerPresets.json` 是否需额外规则）。
改动范围: 仍**仅** `your_agent/service/models_router.py`（现 3 个 hunk，`120 insertions(+), 1 deletion(-)`）；未 commit；未动 8000；未改 `tests/**`。
安全声明不变：未打印 `.claude/settings.json` 的任何响应体或内容。

---

## 附2.1 改了什么（增量）

### (a) 裁决 A —— 文档豁免收窄为仅 `.md`

`models_router.py:204-214`（常量，含更新后的取舍理由注释）：
```python
# Markdown is exempt from the *name heuristics* (see `_is_preview_denied`) —
# but never from the component rules. `.txt` is deliberately **not** exempt:
# its "document" convention is much weaker than `.md`'s, and it is a common
# carrier for ad-hoc secret lists (``secrets.txt``, ``credentials.txt``,
# ``id_rsa.txt``), so exempting it would *widen* the surface relative to
# having no exemption at all. Keeping `.txt` inside the heuristics costs
# nothing in practice: ordinary names (``notes.txt``, ``requirements.txt``)
# simply never match them — only suspicious ones do.
_PREVIEW_DOC_SUFFIXES: tuple[str, ...] = (".md",)
```
（注释仍位于常量**上方**（与附录 #1 同位），仅文字加长以承载裁决 A 的取舍理由。）

函数内豁免分支的注释同步改写（`models_router.py:271-277`），末尾新增两行说明 `.txt` 为何**不**豁免；docstring 的规则清单也由"``.md`` / ``.txt`` are exempt"改为"**only when it is not Markdown**（``.md`` is exempt … ``.txt`` is **not**）"（`models_router.py:239-243`）。

判定顺序**未变**：组件规则 → `.log` → 文档豁免（现仅 `.md`）→ 名字启发式。

### (b) 裁决 B —— **未改代码**（不需改）

`*.log` 在打包/冻结态的潜在误拦**未加任何例外规则**，按裁决作为**已接受的残余风险**记录（见 §附2.4-1）。我不再为此加 exemption —— 加了会重新打开 `logs/agent.log` 的口子，与 A10 直接冲突。

### (c) 更新后的 deny 规则清单（取代 §1.4 与 §附1.1(c)）

| 阶段 | 规则（**全部大小写不敏感**） | 作用域 / 豁免 | 样例 → 值 |
|---|---|---|---|
| ① 组件 | 任一分量为 `.claude` / `.git` / `.ssh` / `.aws` / `.gnupg` / `logs` | **任一分量**；不受文档豁免 | `.claude/README.md`→True；`logs/agent.log`→True |
| ② 后缀 | basename 以 `.log` 结尾 | basename；不受文档豁免 | `build.log`→True；`log.md`→False |
| ③ 豁免 | basename 以 **`.md`**（**仅此一个**）结尾 → 放行 | **仅豁免 ④** | `docs/tokens.md`→False；`secrets.txt`→**True**（不再豁免） |
| ④ 名字启发式（仅非 `.md`） | `.env` / `.env.*`；`id_rsa*` / `id_ed25519*` / `credentials*`；`*.key`/`.pem`/`.p12`/`.pfx`；含 `token` / `secret` | basename | `config/token.json`→True；`secrets.txt`→True；`notes.txt`→False |
| — | 其余放行 | | `docs/progress.md`→False；`desktop/src/App.tsx`→False |

最终常量实测：`_PREVIEW_DOC_SUFFIXES = ('.md',)`；`_PREVIEW_DENIED_DIR_NAMES = ['.aws', '.claude', '.git', '.gnupg', '.ssh', 'logs']`。

---

## 附2.2 自检命令与原始回显

### 附2.2.1 A19 —— 全量样例表（46 例，逐例"期望 vs 实际"，0 mismatch）

脚本内置期望值字典并**逐项断言**（不是"打印了就算过"）：
```
$ .venv/Scripts/python.exe -m py_compile your_agent/service/models_router.py
compiled-ok
$ .venv/Scripts/python.exe -c "import your_agent.service.models_router; print('ok')"
ok

$ .venv/Scripts/python.exe -c '<46 例 expect 字典 + 逐项断言>'
OK   '.claude/settings.json' -> True (expected True)
OK   'a/.claude/b.json' -> True (expected True)
OK   '.CLAUDE/SETTINGS.JSON' -> True (expected True)
OK   '.Git/CONFIG' -> True (expected True)
OK   'deep/.ssh/id_rsa' -> True (expected True)
OK   '.env' -> True (expected True)
OK   '.env.local' -> True (expected True)
OK   '.env.example' -> True (expected True)
OK   'app.key' -> True (expected True)
OK   'cert.pem' -> True (expected True)
OK   'client.p12' -> True (expected True)
OK   'credentials.json' -> True (expected True)
OK   'id_rsa' -> True (expected True)
OK   'id_ed25519.pub' -> True (expected True)
OK   'docs/progress.md' -> False (expected False)
OK   'desktop/src/App.tsx' -> False (expected False)
OK   'your_agent/service/models_router.py' -> False (expected False)
OK   'tests/__init__.py' -> False (expected False)
OK   'presets/providerPresets.json' -> False (expected False)
OK   '' -> False (expected False)
OK   '.' -> False (expected False)
OK   'DESKTOP/SRC/APP.TSX' -> False (expected False)
OK   'logs/agent.log' -> True (expected True)
OK   'logs/errors.log' -> True (expected True)
OK   'build.log' -> True (expected True)
OK   'a/b/deep.log' -> True (expected True)
OK   '.claude/README.md' -> True (expected True)
OK   'config/token.json' -> True (expected True)
OK   'my_secret_notes.md' -> False (expected False)
OK   'credentials.md' -> False (expected False)
OK   'README.md' -> False (expected False)
OK   'src/secrets.ts' -> True (expected True)
OK   'docs/tokens/readme.md' -> False (expected False)
OK   'notlogs/x.json' -> False (expected False)
OK   'LOGS/AGENT.LOG' -> True (expected True)
OK   'foo.MD' -> False (expected False)
OK   'log.md' -> False (expected False)
OK   'secrets.txt' -> True (expected True)
OK   'notes.txt' -> False (expected False)
OK   'docs/tokens.md' -> False (expected False)
OK   'credentials.txt' -> True (expected True)
OK   'id_rsa.txt' -> True (expected True)
OK   'api_token.txt' -> True (expected True)
OK   'docs/secret.txt' -> True (expected True)
OK   'requirements.txt' -> False (expected False)
OK   'README.txt' -> False (expected False)

TOTAL CASES: 46 | MISMATCHES: 0
A15 secrets.txt -> True (expect True)
A16 notes.txt   -> False (expect False)
A17 docs/tokens.md -> False (expect False)
_PREVIEW_DOC_SUFFIXES = ('.md',)
```

### 附2.2.2 A15 的**改前对照**（附录 #2 之前 = 附录 #1 的值）

附录 #1 的代码**未提交**（工作区改动，`git show` 取不到），故我用**同一个真实函数**、在进程内把常量还原为附录 #1 的 `(".md", ".txt")` 再调用（差分测试，非重实现）：
```
$ .venv/Scripts/python.exe -c '<swap _PREVIEW_DOC_SUFFIXES in-process, same function>'
current  _PREVIEW_DOC_SUFFIXES = ('.md',)
  secrets.txt          addendum1=False  addendum2=True   changed=True
  credentials.txt      addendum1=False  addendum2=True   changed=True
  id_rsa.txt           addendum1=False  addendum2=True   changed=True
  api_token.txt        addendum1=False  addendum2=True   changed=True
  notes.txt            addendum1=False  addendum2=False  changed=False
  requirements.txt     addendum1=False  addendum2=False  changed=False
  README.txt           addendum1=False  addendum2=False  changed=False
```
→ **A15 的判别力成立**：`secrets.txt` 在附录 #1 下为 `False`、现为 `True`；而 `notes.txt`/`requirements.txt`/`README.txt`（正常 `.txt` 名）**两版皆 False** ⇒ 收窄**只**命中可疑名字，不误伤正常 `.txt`（这正是裁决 A 的"零成本、有收益"论断的实测支撑）。注意 `api_token.txt`/`docs/secret.txt` 亦由 §附1.2.1 的 `False` 回到 `True`（即**相对附录 #1 恢复为与首版一致**，而相对**改前（P2）则更严**：改前对所有文件生效，现在亦然）。

### 附2.2.3 端到端（8165；403 只打印 deny 文案）
```
server up after 1s
--- addendum #2 targets ---
[A10] status=403  bytes=47  path=.../logs/agent.log
  body={"detail":"Preview denied for sensitive paths"}
[A18] status=200  bytes=10718  path=.../docs/progress.md
  body(first 50)=# 工作进度文档 > 最后更新：2026-10-12
[A18b] status=403  bytes=47  path=.../.env
  body={"detail":"Preview denied for sensitive paths"}
--- regressions ---
[A2] status=403  bytes=47  path=.../.claude/settings.json
  body={"detail":"Preview denied for sensitive paths"}
[A5] status=200  bytes=10718  path=.../docs/progress.md
[A8] status=403  bytes=56  path=C:/nonexistent-probe-xyz.json
  body={"detail":"Preview restricted to the project directory"}
[S1] status=200  bytes=10829  path=.../desktop/src/App.tsx
[S2] status=200  bytes=27171  path=.../your_agent/service/models_router.py
[S3] status=200  bytes=9114   path=.../docs/superpowers/orchestration/tasks/P8-preview-deny.md
--- normal .txt reverse sentinel (A16 spirit, e2e) ---
[T1] status=200  bytes=0      path=.../tests/__init__.py.txt          # 该文件本身为空
[T2] status=200  bytes=13835  path=.../your_agent/service/models_router.py.txt
[T3] status=200  bytes=1425   path=.../docs/superpowers/orchestration/reports/pytest-baseline-failures.txt
```
判定：**A18** `docs/progress.md` = `200` / **10718 B**（与改前**逐字节相同**）✅；**A10** 仍 `403` + deny 文案（未被裁决 B 影响）✅；正常 `.txt`（含非空样例 T2/T3）**仍 200**，`.txt` 移出豁免**未**砸掉正常 `.txt` 预览 ✅；A2/A5/A8 与 `.tsx`/`.py`/`.md` 未回归 ✅。

### 附2.2.4 附加核查 —— `presets/providerPresets.json` **独立复核**（裁决要求的"别只信我的话"）

我**未采信**编排方结论，独立定位并复核。实测**存在两份**（内容一致，均 8243 UTF-8 字节）：
```
$ find . -name "providerPresets.json" -not -path "*/node_modules/*"
./build-assets/presets/providerPresets.json
./dist/AgentGrap/_internal/presets/providerPresets.json
```
复核脚本**只输出键名与值形态，绝不打印任何值**：
```
$ .venv/Scripts/python.exe -c '<json walk: keys + shape only>'
--- build-assets/presets/providerPresets.json  bytes=8243 ---
distinct key names: ['apiKeyPrefix', 'apiKeyUrl', 'baseUrl', 'baseUrlInstructions', 'id', 'label', 'models', 'notes']
total key entries: 85
suspicious-looking VALUES (path,len,kind), values withheld:
  [('[1].id',25,'LONG-BARE'), ('[2].id',26,'LONG-BARE'), ('[3].id',25,'LONG-BARE'),
   ('[5].id',27,'LONG-BARE'), ('[6].id',28,'LONG-BARE'),
   ('[9].models[15]',29,'LONG-BARE'), ('[9].models[16]',30,'LONG-BARE'), ('[9].models[17]',31,'LONG-BARE')]
VERDICT: NEEDS REVIEW    # ← 我的初筛器对"长且无空格"的值一律标红，故需二次判别

$ .venv/Scripts/python.exe -c '<per-key shape summary + per-entry structural flags>'
  apiKeyPrefix           n= 12 len=0..6   with_url=  0 with_space=  0 with_dash=  9
  apiKeyUrl              n= 12 len=25..63 with_url= 12 with_space=  0 with_dash=  6
  baseUrl                n= 12 len=32..66 with_url= 12 with_space=  0 with_dash=  3
  baseUrlInstructions    n=  1 len=105..105
  id                     n= 12 len=7..28  with_dash= 11
  label                  n= 12 len=7..44  with_space= 11
  models[]               n=143 len=5..31
  notes                  n= 12 len=39..131 with_space= 12
=== the 8 LONG-BARE entries: structural shape flags only ===
  [1].id  len=25 hyphen_tokens=4 has_digit=False all_lower=True has_upper=False looks_url=False
  [2].id  len=26 hyphen_tokens=4 has_digit=False all_lower=True has_upper=False looks_url=False
  [3].id  len=25 hyphen_tokens=3 has_digit=False all_lower=True has_upper=False looks_url=False
  [5].id  len=27 hyphen_tokens=4 has_digit=False all_lower=True has_upper=False looks_url=False
  [6].id  len=28 hyphen_tokens=4 has_digit=False all_lower=True has_upper=False looks_url=False
  [9].models[15] len=29 hyphen_tokens=5 has_digit=True  all_lower=True has_upper=False looks_url=False
  [9].models[16] len=30 hyphen_tokens=5 has_digit=True  all_lower=True has_upper=False looks_url=False
  [9].models[17] len=31 hyphen_tokens=5 has_digit=True  all_lower=True has_upper=False looks_url=False
```
**复核结论：与编排方判断一致 —— 无需新增规则。** 依据：
- 键名集合与裁决所述**完全一致**（`apiKeyPrefix`/`apiKeyUrl`/`baseUrl`/`id`/`label`/`models`/`notes` + 1 个 `baseUrlInstructions`）；**不存在** `apiKey`/`key`/`token`/`secret`/`password` 一类键。
- 唯一被初筛标红的 8 个值，形态均为**全小写、3–5 段连字符**（无大写、无 `://`）⇒ 是 kebab-case 的 **provider id / 模型名**，且**未命中任何凭证正则**（`glpat-` / `ghp_` / `sk-[A-Za-z0-9]{16,}` / `AKIA…` / `xox…` / `AIza…` / `-----BEGIN` / JWT / 40+ 连续 token 字符）。
- `apiKeyPrefix` 全部 **0–6 字符**（如 `sk-` 一类模板，长度上不可能是密钥）；`apiKeyUrl`/`baseUrl` 100% 含 `://` ⇒ 是**获取密钥的 URL 与接口地址**，非密钥本身。
- 该文件可经 `/preview` 读出（实测 `P2: build-assets/presets/providerPresets.json → 200 / 8243 B`），因此"是否含真凭证"是**有实际意义的**问题；结论是**不含**。故 **不报 BLOCKED**。
- 字节数差异说明：裁决记 8508B，我实测 **8243** UTF-8 字节 —— 与 `.claude/settings.json`（磁盘 842B vs 明文 815B）同源：**磁盘上的加密容器比明文多出开销**。内容同源、结论不受影响。

### 附2.2.5 A9（未回归）
```
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no
16 failed, 168 passed, 1 skipped, 1 warning in 22.85s
```
`16 ≤ 16` ✅；`168 passed / 1 skipped` 与基线逐值相同（失败集合仍为 `pytest-baseline-failures.txt` 真子集）。

### 附2.2.6 收尾
```
$ netstat -ano | grep -E ":(8165|8000) " | grep -i listening
  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       35100   # 既有进程，未触碰
（8165 无输出 ⇒ 已退出）
$ git log --oneline -1
628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败      # 未 commit
$ git diff -U0 -- your_agent/service/models_router.py | grep -c "^@@"
3
```

---

## 附2.3 未做 / 偏离

1. **端口仍为 8165**（非 8000）：纪律禁止动 8000（实测仍在 `LISTENING 35100`）。e2e curl 除端口外与验收标准逐字一致。
2. **A15 的"改前"用进程内差分而非工作区旧文件**：附录 #1 的代码**未提交**，`git show` 取不到，故我把**同一个真实函数**的 `_PREVIEW_DOC_SUFFIXES` 在进程内还原为附录 #1 值后调用。这是真实代码路径的差分，**不是**重写一份判定逻辑；但载体与原"运行附录 #1 版本"仍有差别，如实声明。
3. **未按裁决 B 改任何代码**：我**没有**加"打包态 `*.log` 例外"。这是裁决指定的行为（避免重开 `logs/agent.log` 口子），已作为残余风险记入 §附2.4-1。
4. **`presets` 复核只读键名与值形态，未打印任何值**（且未改动该文件）。复核范围限 `build-assets/` 与 `dist/AgentGrap/_internal/` 两份副本；**未**遍历其它可能存在的 presets 副本（如用户运行时被 seed 到 `<root>/presets/` 的那份 —— 实测当前**不存在**：`P1 → 404`）。
5. **未新开包 / 未换写者**：三次附录均由我本人、同一文件完成。
6. **未顺手重构**：`/preview` 处理流程、`_within_allowed_roots`、扩展名白名单（**仍列着 `.log`/`.txt`**，只是 deny 先于它们生效）、其余端点一行未动。
7. **未处理 git 历史凭证 / 未改 `.gitignore` / 未 `git rm --cached`**；**未改 `tests/**`**（A15–A19 全部用 `-c` 与 curl 完成）；**未跑 `npm run build`**；**未 commit**。

---

## 附2.4 遗留不确定项

1. **【已接受的残余风险】打包/冻结态 `*.log` 可能误拦**：`_MEIPASS` 若含名为 `logs` 的目录或任意 `*.log`（构建日志）会被 403。**裁决 B 判定无需改**，我照此保持现状、未加例外。请将此视为**已知且有意接受**的行为：运行期 `logs/` 正是要拦的目标，而捆绑资源里的 `.log` 不是任何功能的预览对象（该前提系编排方实读前端得出，**我未独立复核**）。
2. **`.txt` 回到名字启发式后，正常 `.txt` 的可用性靠"名字不匹配"保障，而非靠豁免**：实测 `notes.txt`/`requirements.txt`/`README.txt`/`tests/__init__.py.txt`/`models_router.py.txt`/`pytest-baseline-failures.txt` 全部 `False`→`200`。但**名字里带 token/secret 的正常 `.txt`**（如 `tokenizer-notes.txt`、`secret-santa-list.txt`）现在会被 403。这是裁决 A 明确接受的取舍（".txt 是临时密钥清单的常见载体"），我认为合理，但**属于新增的误伤面**，特此登记。
3. **本仓库存在 `*.py.txt` 导出孪生文件**（`export_encrypted_to_txt.py` 产物，见 `models_router.py.txt` 等）：它们**不在**任何 deny 规则内（实测 200）。若某个 `.py.txt` 孪生的**源文件名**含 `token`/`secret`（例如 `*_token.py.txt`），会因**含子串**而被 403 —— **我未枚举全部 `.py.txt` 文件名**，未自验是否存在这类被误拦的孪生文件。
4. **组件 `logs` 只匹配精确分量名**（承接 §附1.4-4）：`notlogs/`、`logs-2024/`、`mylogs/` **不**拦（实测 `notlogs/x.json`→False）。未穷举本机日志目录形态。
5. **`.log` 后缀规则不受任何豁免影响**：`foo.log.md`? → 以 `.md` 结尾但以 `.log` 中段 —— 实测 `log.md`→False（以 `.md` 结尾、`.log` 规则不命中）；反之 `notes.log`→True。即"`.log` 只看**结尾**"，中段含 `.log` 不拦。这是按裁决字面（"文件名以 `.log` 结尾"）实现，未扩为"含 `.log`"。
6. **大小写/`resolve()` 归因仍未逐层做**（承接 §附1.4-5）：纯函数层已实测 `LOGS/AGENT.LOG`→True、`foo.MD`→False；HTTP 层由哪一层拦下未归因。
7. **仍未做全仓库影响面穷举**（承接首版 §4-9）：未枚举全部被跟踪文件核对"哪些从 200 变 403"。**现在预期新增的 403 面** = `logs/**` + 任意位置 `*.log` + 名字含 `token`/`secret`/以 `id_rsa`/`credentials`/`.env` 命名的**非 `.md`** 文件（含 `.txt`）。未自验该清单完整性。
8. **打包态仍未自验**（承接 §附1.4-8）：dev 模式 `get_meipass()=None`，允许根只有工程根；打包态的允许根与资源命名未验证（与第 1 条同源）。
9. **本包至此共 3 次修订、每次均以"新增验收 + 改前对照"扩面**：附录 #1/#2 的判据我均已实测通过（46 例纯函数 0 mismatch + 9 项 e2e）。若后续还有附录，请注意 §附2.2.1 的样例表是**当前唯一权威**的期望值来源（§1.4 / §2.2 / §附1.1(c) 均已被取代）。