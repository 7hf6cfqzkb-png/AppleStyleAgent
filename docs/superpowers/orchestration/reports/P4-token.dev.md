# P4 · Token 统计族 — 开发者自检报告

- 包 ID：P4
- 分支/基线：`remediation/2026-10-25` @ `f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理`（`git branch --show-current` 与 `git log --oneline -1` 实读，见下）
- 白名单改动：`your_agent/service/session_manager.py`、`desktop/src/components/ContextIndicator.tsx`（仅此二文件）
- 未 commit（按纪律 §0）

---

## 一、改了什么（文件 : 函数 + 手段）

### 1. `your_agent/service/session_manager.py`

实读确认的改动点（行号为当前工作区实际行号，附该行原文）：

- **`session_manager.py:6`** —— 新增 stdlib 导入：
  `from datetime import datetime, timedelta, timezone`

- **`session_manager.py:67`** —— 新增模块级 helper `_local_day_start_utc`（对应验收 2.1/2.2）：
  `def _local_day_start_utc(days_back: int = 0) -> str:`
  手段：用 Python 计算**本地**当日 00:00（`.replace(hour=0,...)`）再 `.astimezone(timezone.utc)` 转 UTC，
  以 `"%Y-%m-%d %H:%M:%S"` 返回字符串。**关键点**：`token_usage.created_at` 由 SQLite `datetime('now')`
  写入，本身是 **UTC**（`session_manager.py:56`：`created_at  TEXT NOT NULL DEFAULT (datetime('now'))`），
  因此本地日界必须先转成 UTC 再参与字符串比较，否则会差 8 小时。**未使用** SQL `'localtime'`（避免依赖宿主 TZ 环境变量）。

- **`session_manager.py:427`（`async def get_token_stats`）** —— docstring 增补段（对应 2.3），行文如：
  `Scope is made explicit in the returned ``scope`` map ...` / `The daily/weekly/monthly windows break on the *local* calendar day ...`

- **`session_manager.py:446`** —— 返回结构**只增不改**加入 `scope` 映射（对应 2.3/2.4 与 A6）：
  `"scope": {` … `"daily": "all_sessions", "weekly": "all_sessions", "monthly": "all_sessions",`
  会话字段 `session_total` / `last_request` / `cache_hit_rate` 标 `"session"`。既有 6 个键名/结构完全未动。

- **`session_manager.py:485`–`494`** —— 日界改写（对应 2.1/2.2/A3）。对比原文与现文：
  - 原：`("daily", "datetime('now', '-1 day')")` 等，SQL 用 f-string 内插 `f"FROM token_usage WHERE created_at >= {since}"`
  - 现：`for label, days_back in (("daily", 0), ("weekly", 7), ("monthly", 30)):`，
    SQL 为 `"FROM token_usage WHERE created_at >= ?"`，参数 `(_local_day_start_utc(days_back),)`
  - daily → `days_back=0`，即**本地当天 00:00**；weekly/monthly 保留原有 7/30 天跨度、仅把锚点从 UTC 滚动改为**本地 00:00 锚点**（见 §三 偏离 2）。

全局语义（daily/weekly/monthly 仍为**全部会话**合计、SQL 无 `session_id` 过滤）**保持不变**，未动。

### 2. `desktop/src/components/ContextIndicator.tsx`

- **`ContextIndicator.tsx:8`–`9`** —— 本地 `TokenStats` 接口**只增**可选字段并加注释：
  `// Scope marker from the backend: "session" vs "all_sessions" per field.` / `scope?: Record<string, string>`
- **`ContextIndicator.tsx:35`–`37`** —— tooltip 三项加全局口径标注（对应 2.4）：
  - `` `今日（全部会话）: ...` ``
  - `` `本周（全部会话）: ...` ``
  - `` `本月（全部会话）: ...` ``
  主显示位（`<span className="tabular-nums">{fmt(sessionTotal)}</span>`，第 40 行）与"本会话/最近请求/缓存命中"三项**未动**（对应 2.5）。

其他文件（`ws.py` / `models_router.py` / `app.py` / `agent.py` / sidecar exe / vsix）在 `git diff --stat` 中亦显示为改动，但**非本包所为**（为并行包 P1/P2/P3 的改动），本包 `git diff` 仅覆盖上述两文件（见 §二 末）。

---

## 二、自检命令与原始回显

### 基线确认

```
$ git log --oneline -1 && git branch --show-current
f53f5c8 chore: 基线 — B.1 status 帧 + C-1 标题广播 + C-2 凭证签名 + C-3 磁盘清理
remediation/2026-10-25
```

### A1 — import 冒烟

```
$ ./.venv/Scripts/python.exe -c "import your_agent.service.session_manager; print('ok')"
ok
```

**A1 = PASS**

### A2 — 本地日界（本包最核心证据，含构造 + 查询原文）

以 heredoc 直喂 stdin（避免落盘脚本；`python -` 从 stdin 读取程序）：

```
$ ./.venv/Scripts/python.exe - <<'PY'
import asyncio, os, tempfile
from datetime import datetime, timedelta, timezone
from your_agent.service.session_manager import SessionManager, _local_day_start_utc

async def main():
    d = tempfile.mkdtemp()
    sm = SessionManager(os.path.join(d, "t.db"))
    db = await sm._ensure_db()
    await db.execute("INSERT INTO sessions (id, title, model) VALUES ('s1','t','m')")

    local_now = datetime.now().astimezone()
    today_0030 = local_now.replace(hour=0, minute=30, second=0, microsecond=0)
    yest_2330  = today_0030 - timedelta(hours=1)   # straddles local midnight

    def utcs(dt):  # created_at is stored by SQLite as UTC
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")

    # yesterday 23:30 local -> 100 tokens ; today 00:30 local -> 7 tokens
    for created, inp in ((utcs(yest_2330), 100), (utcs(today_0030), 7)):
        await db.execute(
            "INSERT INTO token_usage (session_id, input_tokens, output_tokens, created_at)"
            " VALUES ('s1', ?, 1, ?)", (inp, created))
    await db.commit()

    print("local now            :", local_now.strftime("%Y-%m-%d %H:%M:%S %z"))
    print("local yesterday 23:30:", yest_2330.strftime("%Y-%m-%d %H:%M:%S"), "-> stored UTC", utcs(yest_2330))
    print("local today     00:30:", today_0030.strftime("%Y-%m-%d %H:%M:%S"), "-> stored UTC", utcs(today_0030))
    print("daily boundary (UTC) :", _local_day_start_utc(0))
    print("rows in token_usage  :", (await (await db.execute("SELECT COUNT(*) FROM token_usage")).fetchone())[0])
    st = await sm.get_token_stats("s1")
    print("get_token_stats daily:", st["daily"])
    print("EXPECT input==7 (only today 00:30) ->", "PASS" if st["daily"]["input"] == 7 else "FAIL")
    await sm.close()

asyncio.run(main())
PY
local now            : 2026-10-25 03:17:20 +0800
local yesterday 23:30: 2026-10-24 23:30:00 -> stored UTC 2026-10-24 15:30:00
local today     00:30: 2026-10-25 00:30:00 -> stored UTC 2026-10-24 16:30:00
daily boundary (UTC) : 2026-10-24 16:00:00
rows in token_usage  : 2
get_token_stats daily: {'input': 7, 'output': 1}
EXPECT input==7 (only today 00:30) -> PASS
```

判读：本地今天 00:30 对应 UTC 存储在 **2026-10-24 16:30**，本地昨天 23:30 对应 UTC **2026-10-24 15:30**——
两条在 **UTC 上同属"昨天"**（这正是缺陷 A：本地 0 点换日 == UTC 16:00 换日）。本地日界转 UTC 后为
`2026-10-24 16:00:00`，因此仅今天 00:30（16:30）被计入，昨天 23:30（15:30）被排除 → **daily.input == 7**。
**A2 = PASS**（日界落在本地 00:00）。

补充对照（非 A 项，证明修复有效性）——同样两条数据下旧/新口径对比：

```
$ ./.venv/Scripts/python.exe - <<'PY'
...（同上构造两条记录）...
    old = await db.execute("SELECT COALESCE(SUM(input_tokens),0) FROM token_usage WHERE created_at >= datetime('now','-1 day')")
    print("OLD  daily (UTC day boundary) input =", (await old.fetchone())[0])
    utc_day = await db.execute("SELECT COALESCE(SUM(input_tokens),0) FROM token_usage WHERE created_at >= datetime('now','start of day')")
    print("UTC-midnight  'today' input        =", (await utc_day.fetchone())[0])
    new = await sm.get_token_stats("s1")
    print("NEW  daily (local-midnight) input  =", new["daily"]["input"])
PY
OLD  daily (UTC day boundary) input = 107
UTC-midnight  'today' input        = 107
NEW  daily (local-midnight) input  = 7
```

旧口径把两条都算进"今日"（107），新口径只算本地今天（7）。

### A3 — 静态检查 daily/weekly/monthly SQL

（Bash `grep` 在本机对 `.py` 读到的是加密字节，返回空，故改用 venv Python 实读明文：）

```
$ ./.venv/Scripts/python.exe - <<'PY'
import io
lines = io.open("your_agent/service/session_manager.py", encoding="utf-8").read().splitlines()
print("lines containing 'localtime':")
for i,l in enumerate(lines):
    if "localtime" in l:
        print(f"  {i+1}: {l.strip()}")
print("lines containing \"datetime('now'\" inside get_token_stats region (>=489):")
for i,l in enumerate(lines):
    if "datetime('now'" in l and i+1 >= 440:
        print(f"  {i+1}: {l.strip()}")
PY
lines containing 'localtime':
  75: The boundary is computed in Python rather than with SQL ``'localtime'`` so
  436: bound parameter, never via SQL ``'localtime'``.
  488: # no SQL 'localtime', so semantics stay fixed regardless of host TZ.
lines containing "datetime('now'" inside get_token_stats region (>=489):
  487: # bound as a parameter — no bare datetime('now', ...) day boundary and
```

前一条命令的输出（boundaries 实读行）：

```
489:         for label, days_back in (("daily", 0), ("weekly", 7), ("monthly", 30)):
493:                 "FROM token_usage WHERE created_at >= ?",
494:                 (_local_day_start_utc(days_back),),
--- A3 checks ---
bare '-1 day' day boundary present in get_token_stats: False
'localtime' present in get_token_stats: True
boundary passed as bound param (?): True
boundary computed in python helper: True
```

判读：`'localtime'` 仅出现在 **docstring/注释**（75/436/488 行），**无任何 SQL 使用**；`get_token_stats` 内
**不存在** `datetime('now', ...)` 形式的日界（487 行是注释）；日界为绑定参数 `created_at >= ?`，由 Python
helper 计算。**A3 = PASS**。

### A4 — 全量测试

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
16 failed, 168 passed, 1 skipped, 1 warning in 25.62s
```

判读：**16 failed / 168 passed / 1 skipped**，与验收给出的基线（168 passed / 16 failed / 1 skipped）**完全一致**，
失败数未变多。失败项均与本包无关（config/schemas/gitlab/websocket 等）。**A4 = PASS**。

### A5 — tooltip 文案静态检查

```
$ ./.venv/Scripts/python.exe - <<'PY'
import io
src = io.open("desktop/src/components/ContextIndicator.tsx", encoding="utf-8").read()
for label in ("今日", "本周", "本月"):
    hit = [l.strip() for l in src.splitlines() if label in l]
    print(f"{label}: {hit}")
print("all three annotated:", all(f"{lab}（全部会话）" in src for lab in ("今日","本周","本月")))
PY
今日: ['`今日（全部会话）: ${fmt(s.daily.input + s.daily.output)}\\n` +']
本周: ['`本周（全部会话）: ${fmt(s.weekly.input + s.weekly.output)}\\n` +']
本月: ['`本月（全部会话）: ${fmt(s.monthly.input + s.monthly.output)}`']
all three annotated: True
```

（终端把中文回显成乱码是控制台编码所致；末行布尔判定为原始输出 `True`。）
**A5 = PASS**（三项均含"全部会话"标注）。

### A6 — 返回结构可区分全局/会话字段

```
$ ./.venv/Scripts/python.exe - <<'PY'
...（构造 session 'sess-A' 一条 token 记录后）...
    st = await sm.get_token_stats("sess-A")
    print("top-level keys:", list(st.keys()))
    print("scope map     :", st["scope"])
    print("session fields:", [k for k,v in st["scope"].items() if v == "session"])
    print("global fields :", [k for k,v in st["scope"].items() if v == "all_sessions"])
    print("full structure:", json.dumps(st, ensure_ascii=False, indent=2))
PY
top-level keys: ['session_total', 'last_request', 'daily', 'weekly', 'monthly', 'cache_hit_rate', 'scope']
scope map     : {'session_total': 'session', 'last_request': 'session', 'cache_hit_rate': 'session', 'daily': 'all_sessions', 'weekly': 'all_sessions', 'monthly': 'all_sessions'}
session fields: ['session_total', 'last_request', 'cache_hit_rate']
global fields : ['daily', 'weekly', 'monthly']
full structure: {
  "session_total": { "input": 5, "output": 3, "cache_read": 0, "cache_write": 0 },
  "last_request": { "input": 5, "output": 3, "cache_read": 0, "cache_write": 0 },
  "daily": { "input": 5, "output": 3 },
  "weekly": { "input": 5, "output": 3 },
  "monthly": { "input": 5, "output": 3 },
  "cache_hit_rate": 0.0,
  "scope": {
    "session_total": "session", "last_request": "session", "cache_hit_rate": "session",
    "daily": "all_sessions", "weekly": "all_sessions", "monthly": "all_sessions"
  }
}
```

判读：返回结构新增 `scope` 键，显式区分 `"session"` 与 `"all_sessions"`，既有键**只增不改**。
**A6 = PASS**。

### 改动面确认

```
$ git diff --stat
 .../resources/sidecar/your-agent-sidecar.exe       | Bin 92697108 -> 106316738 bytes
 desktop/src/components/ContextIndicator.tsx        |   8 ++-
 vscode-extension/your-agent-latest.vsix            | Bin 8465 -> 8462 bytes
 your_agent/core/agent.py                           |  49 +++++++++++--
 your_agent/service/app.py                          |  64 ++++++++++++++---
 your_agent/service/models_router.py                |  76 +++++++++++++++++++--
 your_agent/service/session_manager.py              |  53 +++++++++++---
 your_agent/service/ws.py                           |  71 ++++++++++++++++---
 8 files changed, 280 insertions(+), 41 deletions(-)
```

`git diff -- your_agent/service/session_manager.py desktop/src/components/ContextIndicator.tsx` 审阅确认：
两文件 diff **全部为本包所述改动**，无外来内容。`agent.py` / `app.py` / `models_router.py` / `ws.py` / exe / vsix
为并行包（P1/P2/P3）改动，本包未触碰。

---

## 三、未做 / 偏离（必填）

1. **未跑 `npm run build`** —— 任务包 §0/§5 明确规定本包不构建，由编排方统一构建。故前端为**源码改动**，
   未经 tsc/build 验证；`ContextIndicator.tsx` 为纯文案与可选接口字段改动，未新建/删除符号。（对应风险 §4.3）
2. **偏离（最小化选择）**：weekly/monthly 的**跨度**沿用原 `-7 days` / `-30 days`，仅把**锚点**从"UTC 滚动 now"
   改为"**本地当天 00:00** - N 天"。即"本周/本月"仍是**滚动 7/30 天窗口**、非自然周/自然月。理由：任务 2.1
   只要求"边界从 UTC 改本地"，2.3 要求"保持全局语义不变"；改为自然周（周一起）/自然月属语义变更，超出范围
   （YAGNI / §5.7）。A2 只对 daily 设了日界断言，daily 已精确落在本地 00:00。
3. **未重新生成 `your_agent/service/session_manager.py.txt`**（加密迁移镜像）。该 `.txt` 由
   `export_encrypted_to_txt.py` 生成，脚本会**整树重写**所有 `.py/.c/.h/.mdl` 镜像并覆盖 `_migration_manifest.txt`，
   远超本包白名单；且基线提交时该镜像**本就已过期**（源 `session_manager.py` mtime 2026-10-12，`.txt` 为 2026-09-02，
   且 `ws.py` 等并行改动同样未回填镜像），属项目既有的迁移前快照流程、非本包职责。故**不动**，避免越界。
   **不认为需要 NEEDS-WHITELIST-EXPANSION**（该镜像非本包验收项）。
4. **未做前端运行的目视验证**（无 build、无启动 Tauri）。见 §四。
5. `desktop/src/store/chatSlice.ts` 内**另有一份**独立 `TokenStats` 接口（第 14–21 行），**不在白名单**、未同步
   `scope` 字段。运行时 JSON 多一个键对 TS 无影响（非校验型），故不阻塞；如需类型完全对齐，需由编排方授权扩展白名单。

---

## 四、遗留不确定项

1. **前端未经 build/tsc 编译验证** —— 需由编排方在统一 `npm run build` 时确认 `ContextIndicator.tsx` 通过。
   风险极低（仅字符串文案 + 一个可选接口字段），但按纪律**如实标注未自验**。
2. **"今日数字跳变"为预期** —— 改日界后，用户的 daily/weekly/monthly 数值在首次查询时会相对旧口径变化
   （如 A2 对照：旧 107 → 新 7），历史归档数据未改、仅查询边界改变。符合风险 §4.1，应写入 release note。
3. **`scope` 键的下游消费** —— 已确认现有消费者（`ws.py:390` 仅透传 `json.dumps(stats)`、`models_router.py:248`
   仅透传、前端 `ContextIndicator.tsx` 只读既有字段）均**只读既有键**，新增键安全；但因 `chatSlice.ts` 未同步，
   前端目前**不消费** `scope`（详见 §三.5）。标注为**未自验**（无法运行前端确认渲染无碍）。
4. **weekly/monthly 语义留待裁决** —— 若产品期望"本周=自然周（周一）""本月=自然月（1 号）"，需另开任务包；
   本包按最小改动处理（见 §三.2）。标注为**不确定项，需验证方/产品确认**。
5. **DST 边界** —— helper 用 `datetime.now().astimezone()` 取本地 tz，DST 切换日的 `replace(hour=0,...)` 理论上可能
   落到不存在/重复时刻；本机为中国标准时间（无 DST，实测 `+0800`），未受影响。非 +8 时区部署时需复核（**未自验**）。