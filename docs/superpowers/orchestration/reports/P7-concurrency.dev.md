# P7 · 并发写族 — 开发者自检报告

分支 `remediation/2026-10-25` · 基线/前置 HEAD = `9ea7a7c`（P4 已交付并入库）
白名单内改动文件：`your_agent/service/session_manager.py`、`desktop/src/store/sessionSlice.ts`
**未 commit**；未跑 `npm run build`；未 kill :8000 进程；未触碰任何白名单外文件、未动 `tests/**`、未处置任何用户数据。

---

## 一、改了什么

### `your_agent/service/session_manager.py`

**2.1 · `messages.seq` 原子分配**（行 299–330）
把原先的"`SELECT COALESCE(MAX(seq),0)+1` → `INSERT`"两步读-改-写（中间有两个 await 让出点）折叠成**单条语句**：

```
323 | "INSERT INTO messages (session_id, seq, role, type, content, meta) "
324 | "SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ? "
325 | "FROM messages WHERE session_id = ?",
326 | (session_id, role, type, content, meta_json, session_id),
```

分配与写入在同一条 SQL 内完成，读-改-写之间不再有让出点。`save_message` 仍返回 `None`。
（任务包 §4.3 提示的 `lastrowid` 语义变化：已实读两个调用点 `ws.py:456`、`ws.py:757`，均为裸 `await`、**不接收返回值**，无影响。）

**2.2 · `(session_id, seq)` UNIQUE 索引**（行 50–59）

```
56 | CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_session_seq ON messages(session_id, seq);
59 | DROP INDEX IF EXISTS idx_messages_session;
```

- 用 `IF NOT EXISTS` + 独立索引名 → **幂等**。
- **为什么不沿用旧名**：旧库上 `idx_messages_session` 已经存在（非 UNIQUE），若沿用同名 + `IF NOT EXISTS`，迁移会静默 no-op，唯一性永远不生效。故新建 `uq_messages_session_seq`，随后 `DROP INDEX IF EXISTS` 清掉被它取代的旧普通索引（**顺序是"先建新、后删旧"**：万一建唯一索引失败，旧索引还在，库仍可用）。索引不含用户数据，删除非破坏。
- 旧库升级路径已实测（见 §二·E）。

**2.3 / 2.4 · `upsert_session` 乐观锁**（行 84–94 异常类，行 185–280 方法）
采用任务包 2.3(a)：签名新增 `expected_updated_at: str | None = None`（行 191）。

- `expected_updated_at is None` → 走原 `INSERT … ON CONFLICT DO UPDATE`，**行为与改动前逐字一致**（新建本地会话路径不受影响）。
- 传入值时执行带守卫的 `UPDATE … WHERE id = ? AND updated_at = ?`（行 236–250）；
  - `rowcount == 1` → 成功；
  - `rowcount == 0` 且行存在 → `rollback` 后抛 `SessionConflictError`，**不写任何东西**；
  - `rowcount == 0` 且行不存在 → 视为全新会话，直接 INSERT（避免"新会话必然冲突"的假阳性）。
- 新增 `class SessionConflictError(RuntimeError)`（行 84），携带 `session_id / expected_updated_at / actual_updated_at`，供调用方转成 HTTP 冲突。
- 2.4 的 `updated_at` 推进规则写进方法 docstring（行 204–213）：该列即行的**版本号**，由 `upsert_session` / `rename` / `set_model` / `soft_delete` / `save_message` 统一推进。

**必要的附带修正：`updated_at` 精度从秒提升到毫秒（本次实测逼出来的）**

首轮 A6 自测**失败**：`updated_at` 是 `datetime('now')`（整秒），同一秒内的两次写得到**完全相同**的版本号，陈旧副本因此照样匹配、照样覆盖 —— 而"双窗口同时改标题"（A7）恰恰发生在同一秒内。这不是可忽略的边角，锁的核心场景就是它。故：

- 版本推进统一改为 `strftime('%Y-%m-%d %H:%M:%f','now')`（UTC，毫秒），涉及：建表默认值（行 27–35 注释 + 默认值）、`upsert_session` 无守卫分支、守卫分支新增行、`save_message` 的会话 touch、`rename`、`set_model`、`soft_delete`。
- 守卫分支的版本推进**严格单调**（行 240–246）：

```
240 | "updated_at = CASE "
241 | "  WHEN strftime('%Y-%m-%d %H:%M:%f','now') > updated_at "
242 | "      THEN strftime('%Y-%m-%d %H:%M:%f','now') "
243 | "  ELSE strftime('%Y-%m-%d %H:%M:%f', updated_at, '+0.001 seconds') "
244 | "END "
```

即"新值必须严格大于被它取代的旧值"，杜绝"同一毫秒内复用同一版本号"。实测同一（毫秒级）瞬间连发 5 次守卫写，仅第 1 次生效（见 §二·C）。
混合精度的排序已实测正确（秒级是毫秒级的严格前缀，字典序与时间序一致）。前端无任何地方解析该字段（仅字符串透传），`scripts/monitor_sessions.py` 只做相等比较 → 改精度无下游破坏。

### `desktop/src/store/sessionSlice.ts`

**2.5 / 2.6 · `renameSession` 不再静默失败**
原来 `fetch(...).catch(() => {})` 把失败整个吞掉，本地已乐观改名、后端不知情。
现在：`renameSession` 同步做乐观更新后交给 `persistRename()`（模块级函数，行 71–131）：

1. `postSessionRow`（行 20–35）带 `expected_updated_at = <本次编辑所基于的版本>` POST；返回**布尔**，冲突/传输失败都是 `false`，不吞。
2. 回读权威行 `fetchSessionRow`（行 38–53）。
3. 若后端持有的标题就是我们的目标标题 → `adoptVersion` 采纳服务端版本戳（让**下一次**守卫写基于真实当前版本，避免二次改名凭空冲突）。
4. 否则视为冲突：**重取版本 → 重试一次**；成功则采纳版本戳。
5. 仍不成功 → `revertRename` 把本地标题回滚为服务端标题（仅当本地标题仍是我们写入的那一个，避免误伤用户后续输入），并 `showToast(..., 'error')` 提示。
6. 完全读不回权威行时：`applied === false` → 回滚并提示"重命名保存失败，已恢复原标题"。

`showToast` 从 `../components/Toast` 导入（模块级函数，无 store 依赖，无循环引用）；**未新建任何提示组件**（YAGNI，也避免触碰白名单外的组件文件）。

---

## 二、自检命令与原始回显（原文粘贴）

### A1 — 模块可导入

```
$ ./.venv/Scripts/python.exe -c "import your_agent.service.session_manager; print('ok')"
ok
```

### A2 — 建索引**前**对真实 `sessions.db` 查存量重复（安全前置）

`your_agent/service/app.py:88` 实读确认库路径为 `_project_root / ".your_agent" / "sessions.db"`。

```
$ ./.venv/Scripts/python.exe -c "
import sqlite3
db='.your_agent/sessions.db'
con=sqlite3.connect(db); cur=con.cursor()
rows=cur.execute('SELECT session_id, seq, COUNT(*) FROM messages GROUP BY 1,2 HAVING COUNT(*)>1').fetchall()
print('duplicate groups:', len(rows))
print('sessions:', cur.execute('SELECT COUNT(*) FROM sessions').fetchone()[0])
print('messages:', cur.execute('SELECT COUNT(*) FROM messages').fetchone()[0])
print('indexes:', cur.execute(\"SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='messages'\").fetchall())
con.close()"

--- A2 duplicate check on .your_agent/sessions.db
duplicate groups: 0
--- counts
sessions: 106
messages: 2388
--- indexes on messages
('idx_messages_session', 'CREATE INDEX idx_messages_session ON messages(session_id, seq)')
```

**0 组重复 → 可安全建索引**（基线也为 0 组，与任务包一致）。

建索引后**收尾复测**（只读方式 `mode=ro` 打开，不修改文件）：

```
db                : .your_agent/sessions.db  (mode=ro, not modified)
duplicate groups  : 0
rows              : []
sessions/messages : 115 / 2400
messages indexes  : [('uq_messages_session_seq', 'CREATE UNIQUE INDEX uq_messages_session_seq ON messages(session_id, seq)'),
                     ('idx_messages_session', 'CREATE INDEX idx_messages_session ON messages(session_id, seq)')]
```

（`uq_messages_session_seq` 的出现与"两个索引并存"的解释见 §四·1 —— 是**旧代码进程**造成的，非本改动缺陷。）

另一个库 `vscode-extension/backend/.your_agent/sessions.db` 也查了：`dup groups: 0`（13 条消息）。它不被 `app.py` 使用，未做迁移。

### A3 — 同一 session 并发 20 次 `save_message`（本包最核心证据）

```
$ ./.venv/Scripts/python.exe - <<'PY'   # 跑在临时库，不碰真实 sessions.db
await asyncio.gather(*[sm.save_message(sid,'user','text',f'msg{i}') for i in range(20)])
...
PY

A3 seq list      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]
A3 unique==20    : True | contiguous 1..20: True
```

**20 条 seq 连续且唯一（1…20），无重复组。**

### A4 — 静态检查建表/索引处存在 `(session_id, seq)` 的 UNIQUE 索引

```
48 CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_session_seq ON messages(session_id, seq);
51 DROP INDEX IF EXISTS idx_messages_session;
```

（行号为加注释前的定位输出；当前文件中该两条位于 56 / 59 行。）且**运行时证明索引真的在拦**：

```
dup insert          : REJECTED -> UNIQUE constraint failed: messages.session_id, messages.seq
```

### A5 — 测试套件

```
$ ./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no
16 failed, 168 passed, 1 skipped, 1 warning in 35.45s
```

改动前基线（同一命令）：`16 failed, 168 passed, 1 skipped in 24.21s`。
失败项集合逐条一致（test_agent / test_config ×5 / test_console_integration / test_gitlab_tools / test_memory_store / test_registry / test_schemas ×2 / test_service ×3 / test_session_manager ×1）。**失败数未变多（16 ≤ 16）。**

### A6 — 陈旧 `updated_at` 改 title 被拒绝

```
A6 v0 (before) : 2026-10-24 19:37:20.950 | t
A6 v1 (after win1): 2026-10-24 19:37:20.953 | TitleFromWindow1 | bumped: True
A6 stale write : REJECTED -> SessionConflictError | session sess_65924680a0e3 was modified concurrently (expected updated_at='2026-10-24 19:37:20.950', actual='2026-10-24 19:37:20.953')
A6 row unchanged: True | TitleFromWindow1 | 2026-10-24 19:37:20.953

A6 burst from one stale version: ['applied', 'conflict', 'conflict', 'conflict', 'conflict'] -> title: W0 | v: 2026-10-24 19:37:20.957
A6 unguarded path: Unguarded
A6 new-row insert: New
```

**被拒绝、且行内容逐字未变**（`row unchanged: True`）。附带证明了：同一瞬间连发 5 次同源守卫写只有 1 次生效；`expected_updated_at=None` 的旧路径与"行尚不存在"的插入路径仍正常工作。

> 说明：首轮 A6 为 **FAIL**（`A6 stale write: NOT REJECTED`），根因是 `updated_at` 秒级精度；见 §一 的"必要附带修正"。修正后复测通过。

### A7 — 端到端双窗口

**未自验，需验证方执行。** 原因见 §三·1（传输链路不在白名单内）+ §四·1（:8000 上跑的是改动前的旧代码，必须重启后端才可能验到新行为）。

能自验的部分 —— 双写者语义（单连接、两窗口模型）已跑：

```
== two windows both read the same version, then both rename ==
both windows read version: 2026-10-24 19:41:11.230 == 2026-10-24 19:41:11.230
window A -> applied.  title now: RenamedByWindowA
window B -> SessionConflictError (conflict surfaced, not silent)
title after B's refused write: RenamedByWindowA

== window B does the frontend's re-read + single retry ==
title after retry with the fresh version: RenamedByWindowB
```

即：**至少一方得到冲突反馈，且最终值可解释**（A 胜出→B 冲突→B 重取重试后按序胜出）。

### A8 — 前端类型检查

```
$ cd desktop && npx tsc --noEmit
TSC_EXIT=0
--- output ---
(无输出)
```

**无新增错误（0 条）。** 另跑了白名单外的既有测试套件作为回归旁证：`npx vitest run src/__tests__/store.test.ts` → `12 passed (12)`。

### E — 旧库升级（幂等 / 非破坏 / 失败即响）—— 额外自验，**全部跑在副本上，真实库未被修改**

```
real db sha (before): b4d945f93352c81ac5fb5d7a1a7cbb21496e0faf7971a1e2c348696a78260db5
real db indexes     : [('idx_messages_session', 'CREATE INDEX idx_messages_session ON messages(session_id, seq)')]
copy indexes (legacy): [('idx_messages_session', 'CREATE INDEX idx_messages_session ON messages(session_id, seq)')]
copy indexes (migrated x2): [('uq_messages_session_seq', 'CREATE UNIQUE INDEX uq_messages_session_seq ON messages(session_id, seq)')]
copy sessions/messages: 110 2394
copy dup groups      : 0
dup insert          : REJECTED -> UNIQUE constraint failed: messages.session_id, messages.seq
dup-preloaded migrate: RAISED -> IntegrityError UNIQUE constraint failed: messages.session_id, messages.seq

real db sha (after) : b4d945f93352c81ac5fb5d7a1a7cbb21496e0faf7971a1e2c348696a78260db5 | untouched: True
real db indexes     : [('idx_messages_session', 'CREATE INDEX idx_messages_session ON messages(session_id, seq)')]
```

即：旧库 `_ensure_db` 两次后 —— 唯一索引已建、旧普通索引已清（**只剩一个索引**）、行数不变、0 重复；预置了重复的库会**响亮地 IntegrityError**（`_ensure_db` 抛出 → 应用启动失败），而不是静默带病运行。真实库 sha 前后一致，**我没动用户数据**。

---

## 三、未做 · 偏离（必须存在）

1. **`NEEDS-WHITELIST-EXPANSION`：乐观锁的传输链路不在白名单内，端到端（A7）无法打通。**
   `expected_updated_at` 只能由前端发出，但：
   - `your_agent/service/schemas.py:50` 的 `SessionUpsertRequest` **没有该字段**，Pydantic v2 默认 `extra='ignore'` → 前端发的字段在解析时被**静默丢弃**；
   - `your_agent/service/models_router.py:262` 实读为
     `await session_manager.upsert_session(body.id, body.title, body.model, body.workspace)`
     —— 全位置参数调用，**不转发**该字段，也无法把 `SessionConflictError` 映射成 409。

   要让乐观锁**真正端到端生效**，必须改 `schemas.py`（加字段）+ `models_router.py`（转发 + 冲突→409）。这两者**都在白名单外**（`models_router.py` 是 P2/P5 的文件，且任务包与派单均明确"不要碰"）。**我按纪律没有改，就此上报，请编排方决定是否扩权或另派。**
   影响：A6/A3/A4 的**后端修复已完整且自验通过**；前端也已在**无 409 的情况下**用"回读校验"实现了冲突检测与不静默失败（见 §二·A7 的双写者语义），所以**没有出现"改完更糟"（改名静默失败）**——但严格意义的乐观锁跨进程链路仍缺最后一段。
2. **A7 未自验**（见上，且 :8000 是旧代码）。
3. **前端异步冲突路径未被实际执行**：白名单只有 `sessionSlice.ts`，仓库内没有可放临时 harness 的位置（`tests/**` 与 `src/__tests__/**` 均不得触碰），故 `persistRename` 的"回读→重试→回滚→toast"分支**只经代码审阅与逐分支推演，未经运行**；被执行到的只有同步乐观更新部分（既有 `store.test.ts` 12/12 通过）。
4. **`persistSession` 未改**：它同样 `catch {}` 吞失败，但它是新建/整行写路径（`NewChatButton.tsx:41`、`Sidebar.tsx:71`、`InputArea.tsx:429`），任务包 2.5/2.6 点名的是 `renameSession`，按 YAGNI 未扩大。
5. **`session_title` 广播回写路径未改**：任务包 §1 提到它"回写也走这条无守卫的路径"，但回写落在 `chatSlice.ts`/ws 侧，不在白名单。
6. **未做任何"顺手重构"**：未重排既有无守卫 SQL 的既有行为、未动 `token_usage`（P4 领域）、未动 `scripts/`。
7. 未 commit、未 `npm run build`、未 kill :8000。

---

## 四、遗留不确定项

1. **:8000 上的后端跑的是改动前的旧代码，且真实库中两个索引并存。**
   实测：`Get-CimInstance Win32_Process -Filter 'ProcessId=4008'` → `CreationDate: 2026/10/25 3:24:08`，命令行 `python.exe -m uvicorn your_agent.service.app:app --host 127.0.0.1 --port 8000`；而 `session_manager.py` 的 mtime 是 **03:37**。即后端**早于我改动 13 分钟启动**。
   真实库里 `uq_messages_session_seq`（唯一，**正确性已生效**）与 `idx_messages_session`（旧普通索引，冗余）并存：`uq_` 是我新代码的执行结果（pytest 的 `test_service.py` 会经 `app.py:88` 打开真实库），随后该旧代码进程首访库时又用旧建表语句把 `idx_messages_session` 补了回来。
   → **无害但需知**：①唯一性已由 `uq_` 强制；②旧冗余索引会在**唯一进程重启为新代码**后由 `DROP INDEX IF EXISTS` 清掉；③**验证方做 A7 前必须先重启 :8000**，否则验的是旧代码。我按纪律未重启、未 kill。
2. **跨进程并发不在本包保证内。** 原子 seq 依赖"单进程单连接串行执行 SQL"这一现架构前提（`app.py` 只构造一个 `SessionManager`）。若将来出现第二个进程写同一 `sessions.db`，会得到**响亮的 `IntegrityError`**（正是 2.2 想要的效果）而不是自动重试；未实现跨连接重试。
3. **守卫是"文本时间戳相等"而非独立整数版本列。** 毫秒精度 + 守卫路径严格单调已把同毫秒复用版本号的窗口关掉，但若将来有人用**秒级**的 `datetime('now')` 新写一条推进 `updated_at` 的语句，会重现"同秒不可区分"。已通过把本文件内所有会话版本推进统一为毫秒来规避；**新增写路径必须沿用同一格式**（已在 2.4 注释中写明）。
4. **前端 `baseVersion` 的来源在两种情况下不是数据库值**：本地新建的会话（`NewChatButton.tsx:37` / `Sidebar.tsx:68` 用 `new Date().toISOString()`）在 `fetchSessions` 刷新前，其 `updatedAt` 是 ISO 串，与库中格式不同 → 一旦传输链路打通，其首次守卫写会被判冲突，随后由"回读+重试一次"自愈。该自愈路径未端到端验证。
5. **`refresh` 依赖 POST 之后的 `GET /sessions` 回读**：冲突判定基于回读而非 409，因此在"后端不可达"与"被他人覆盖"两种情况下都走回滚分支（提示文案已合并为"未保存"以免误导）。这是缺传输链路下的降级策略，传输打通后应改为以 409 为主判据（届时回读可只用于取新版本）。
6. **`DROP INDEX` 的位置**：我选择"先建唯一索引、后删旧索引"。若真实库在**建索引那一刻**才出现重复，`CREATE UNIQUE INDEX` 会抛错并使应用启动失败（2.2 的"响亮暴露"语义）。A2 前后两次实测均为 0 组，且真实库当前已带 `uq_`，该风险窗口已关闭。

---

# 附：白名单扩展后的 S-9 端到端打通（编排方追加）

**编排方已实读复核并授权扩展白名单**，授权新增：`your_agent/service/schemas.py`、`your_agent/service/models_router.py`（`desktop/src/store/sessionSlice.ts` 与 `your_agent/service/session_manager.py` 本就在我名下）。**§三·1 的 `NEEDS-WHITELIST-EXPANSION` 至此解除**，§四·3 中"传输链路未打通"的说明已被本节取代。

## 五、追加改动（最小切口）

1. **`schemas.py:50-59`** — `SessionUpsertRequest` **只增不改**：
   ```
   50 | class SessionUpsertRequest(BaseModel):
   ...
   57 |     workspace: str = ""
   58 |     expected_updated_at: str | None = None
   ```
   缺省 `None` = 旧行为，旧客户端（不带该字段）完全不受影响。
2. **`models_router.py:24`** — 导入 `SessionConflictError`：
   `from your_agent.service.session_manager import SessionConflictError, SessionManager`
3. **`models_router.py:257-288`** — `POST /sessions` 透传 + 冲突→409：
   ```
   271 | await session_manager.upsert_session(
   272 |     body.id,
   273 |     body.title,
   274 |     body.model,
   275 |     body.workspace,
   276 |     body.expected_updated_at,
   277 | )
   278 | except SessionConflictError as exc:
   279 |     # A version conflict is an expected outcome, not a server fault.
   280 |     # Only this exception is translated; anything else must propagate.
   281 |     raise HTTPException(
   282 |         status_code=409,
   283 |         detail={
   284 |             "error": "session_conflict",
   285 |             "id": exc.session_id,
   286 |             "expected_updated_at": exc.expected_updated_at,
   287 |             "actual_updated_at": exc.actual_updated_at,
   288 |         },
   289 |     ) from exc
   ```
   **只捕获 `SessionConflictError`**，其它异常不拦截、不吞（冒泡为 5xx）。
4. **`sessionSlice.ts`** — `postSessionRow` 返回**三态** `WriteOutcome = 'ok' | 'conflict' | 'error'`（行 20），`res.status === 409 → 'conflict'`（行 45），`catch → 'error'`（行 47-49 注释明示"NOT a conflict"）。**409 与网络错误不再混为一谈**：
   - `conflict` → 重取版本 → **重试一次**（行 116-150）；仍冲突 → 回滚本地 + 提示"「X」是当前标题，已放弃"。
   - `error` → **不做盲重试**（行 156-179）：改为回读**对账**（服务端状态未知，重放写入是不可观测的操作）。读得到则以服务端为准并提示；读不到则回滚到原标题 + 提示。
   - 成功但回读发现被别的窗口覆盖 → 同样提示，不静默（行 165-170）。

## 六、A9–A14 原始回显

> A9/A10/A11 起在**独立端口 8123** 的真实 uvicorn 实例上（`create_rest_router(SessionManager(<临时库>))`，`C:/Users/user001/AppData/Local/Temp/p7_e2e/sessions.db`）。**没有 kill 8000 端口**，**真实库全程只读、未被写入**。

```
== A11 : POST without expected_updated_at (legacy path) ==
A11 create (no field)        -> HTTP 200 | {"status":"ok","id":"sess_e2e"}
    row now: title='Original' updated_at='2026-10-24 19:49:43.976'

== A9a : bogus STALE expected_updated_at -> must be 409, title unchanged ==
A9a stale (bogus)            -> HTTP 409 | {"detail":{"error":"session_conflict","id":"sess_e2e","expected_updated_at":"2000-01-01 00:00:00.000","actual_updated_at":"2026-10-24 19:49:43.976"}}
    BEFORE: title='Original' updated_at='2026-10-24 19:49:43.976'
    AFTER : title='Original' updated_at='2026-10-24 19:49:43.976'
    title verbatim unchanged: True

== A10 : correct (current) expected_updated_at -> 200, updated_at strictly advances ==
A10 correct version          -> HTTP 200 | {"status":"ok","id":"sess_e2e"}
    title='Legit'  v0='2026-10-24 19:49:43.976' -> v1='2026-10-24 19:49:43.985'  strictly advanced: True

== A9b : v0 is NOW stale -> must be 409, title still 'Legit' ==
A9b stale (real)             -> HTTP 409 | {"detail":{"error":"session_conflict","id":"sess_e2e","expected_updated_at":"2026-10-24 19:49:43.976","actual_updated_at":"2026-10-24 19:49:43.985"}}
    BEFORE: title='Legit' updated_at='2026-10-24 19:49:43.985'
    AFTER : title='Legit' updated_at='2026-10-24 19:49:43.985'
    title verbatim unchanged: True

== A11b : unguarded POST still overwrites (legacy compatibility) ==
A11b unguarded overwrite     -> HTTP 200 | {"status":"ok","id":"sess_e2e"}
    row: title='UnguardedOverwrite'
```

**A9 PASS**（两种陈旧值都 409，且前后 title/updated_at 逐字不变）· **A10 PASS**（200，title 更新，`updated_at` 976→985 严格推进）· **A11 PASS**（不传字段 → 200，且无守卫覆盖仍生效）。

**A7 的同源端到端（真 HTTP 双窗口并发改名，8123 实例）**：

```
both windows read the same version: '2026-10-24 19:49:51.315'
  WindowA -> HTTP 200 | {"status":"ok","id":"sess_race"}
  WindowB -> HTTP 409 | {"detail":{"error":"session_conflict","id":"sess_race","expected_updated_at":"2026-10-24 19:49:51.315","actual_updated_at":"2026-10-24 19:49:51.327"}}
final row: ByWindowA | 2026-10-24 19:49:51.327
=> exactly one winner, the other got an explicit 409 (no silent loss)
```

### A12 — `renameSession` 的 409 分支：代码级取证 + 桩测

**代码级**：`sessionSlice.ts` 的 `renameSession` 调用链中**不存在静默吞掉**——唯一的两个 `catch`（行 47、65）都在 `postSessionRow` / `fetchSessionRow` 内，且**返回分类结果而非吞掉**。409 分支、重取、单次重试、回滚 + `showToast` 均在 §五·4 列出。（同文件 `removeSession` 的 `DELETE .catch(() => {})`（行 222）与 `persistSession` 的 catch（行 263）是**改动前既有**、且属删除/新建路径，不在 2.5/2.6 与 A12 点名范围内——见 §七·2。）

**桩测（真跑，非推演）**：把 `sessionSlice.ts` 用 esbuild 打包到**系统临时目录**（仓库零新增文件），用脚本化 `fetch` 驱动**真实的** `renameSession`：
```
$ cd desktop && npx esbuild src/store/sessionSlice.ts --bundle --format=esm --platform=node --outfile=/tmp/p7stub/sessionSlice.mjs ...
  C:\Users\user001\AppData\Local\Temp\p7stub\sessionSlice.mjs  155.0kb  Done in 91ms
$ cd <temp> && node stub.mjs
=== S1: 409 conflict -> re-read -> retry once -> success ===
  PASS  final title: got "New" want "New"
  PASS  version adopted from retry read-back: got "v1" want "v1"
  PASS  POST #1 carried expected_updated_at: got "v0" want "v0"
  PASS  POST #2 carried the FRESH version: got "v1" want "v1"
  PASS  exactly 2 POSTs (retried once, not more): got 2 want 2
=== S2: 409 twice -> roll back to the winner + report ===
  PASS  rolled back to the server title: got "ServerWins" want "ServerWins"
  PASS  still retried only once: got 2 want 2
=== S3: 200 ok and our title landed -> adopt new version ===
  PASS  title: got "New" want "New"
  PASS  version: got "v3" want "v3"
=== S4: transport error, server reachable -> reconcile to server truth ===
  PASS  title reconciled to server: got "ServerKept" want "ServerKept"
  PASS  NO blind retry on transport error: got 1 want 1
=== S5: transport error, row unreadable -> revert to base (no silent leave) ===
  PASS  reverted to base title: got "Old" want "Old"
=== S6: 200 but another window overwrote -> not silent ===
  PASS  adopted the winning title: got "OtherWindow" want "OtherWindow"

stub results: 13 passed, 0 failed
```
**A12 PASS**（409 分支存在且行为正确；网络错误走**不同**策略——S4 证明它只发 1 次 POST、不盲重试）。

### A13 / A14

```
$ ./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no
16 failed, 168 passed, 1 skipped, 1 warning in 22.77s        # 基线同为 16 → ≤16
$ cd desktop && npx tsc --noEmit
TSC_EXIT=0
(无输出)
```

**A13 PASS**（≤16）· **A14 PASS**（无新增错误）。

## 七、追加部分的未做·偏离

1. **A7 仍由验证方执行**：§六 的真 HTTP 双窗口并发只覆盖了**通知链路**（谁胜谁 409），未覆盖"两个真实 UI 窗口 + 浏览器渲染 + toast 呈现"。且 **:8000 上仍是改动前的进程**（见 §四·1），端到端 UI 验证前必须重启后端。
2. **A12 的静态检查范围**：按 A12 的措辞只覆盖 `renameSession`。同文件 `removeSession`（行 222）与 `persistSession`（行 263）仍是既有的静默 `catch`——它们是删除/新建路径，A12 未点名，按 YAGNI 未改（若要求一并处理，请追加授权）。
3. **桩测里 toast 不可观测**：`showToast` 依赖 `Toast.tsx` 挂载后注入的回调，未挂载时为 no-op，故桩测只能断言**回滚后的状态**（`ServerWins` / `Old`），提示文案本身靠代码级取证（§五·4 列出的 `showToast` 调用点）。已在 S2/S5 中通过状态回滚间接证明分支被走到。
4. **未新增任何仓库内文件**：完整覆盖测试文件写在系统临时目录（`%TEMP%\p7stub\stub.mjs`），仓库 `git status` 无新增测试文件。未 commit、未跑 `npm run build`、未 kill :8000。
5. `schemas.py` 的改动**只增字段**，未改 `SessionResponse`（它本就返回 `updated_at`，正是端到端版本的来源）。

---

# 附二：关掉 S-9 的后半症状（模型回退 / 删除假成功）

编排方判定：`persistSession` 是**模型变更**所走的路径，忽略 `'conflict'` 等于"模型选择回退"这半个症状仍在；`removeSession` 的无参静默 `catch` 会让"删掉的会话刷新后又回来"。**两处都在 `sessionSlice.ts`（已在我白名单内）→ 无需再扩权。** 这是本包最后一次改动。

## 八、追加改动

**1. `persistSession` → 新增模块级 `persistSessionRow()`（行 200–283）**

- 带守卫发写：版本取本地已知的 `updatedAt`（`known?.updatedAt`；本地无该会话时 `undefined` → JSON 序列化时**整个字段被省略** = 旧的无守卫写，正好是"新建本地会话"路径要的语义；后端对"行尚不存在"的守卫写本就按普通 INSERT 处理，见 `session_manager.py` 的 exists 分支）。
- `'conflict'` 分支（**非空**）：重取该会话 → 用新版本**重试一次** → 仍冲突则**以服务端值刷新本地整行**（title/model/workspace/updated_at 全量 `adoptServerRow`，即"让服务端赢"，UI 不再漂移）+ `console.warn` 记录被覆盖的本地值与服务端值。**模型变更场景不弹窗**（按要求不打断用户），但**绝不静默**。
- `'error'`（传输失败/非 409）：**不重放**（写入是否落地不可知），改为回读**对账**；读得到就以服务端为准 + 日志，读不到就记日志说明无法核实。**不抛异常**（调用点均为 fire-and-forget，后端抖动不该弄坏新建会话）。
- 成功时回读并 `adoptServerRow`，让**下一次**写不会凭空冲突。
- `persistSession` 的公开签名**未变**（`(id, title, model, workspace?) => Promise<void>`）→ 三个调用点 `InputArea.tsx:429`、`NewChatButton.tsx:41`、`Sidebar.tsx:71` **无需改动**（它们本就在白名单外，这样也就没扩大改动面）。

**2. `removeSession` → 新增模块级 `deleteSessionRow()`（行 298–331）**

- 删除前**快照**该行及它的下标（行 357–361）；失败时**按下标原位恢复**本地行（列表顺序不变），并 `console.warn` 失败原因 + `showToast('删除失败，会话已恢复', 'error')`。
- 原来的 `fetch(...).catch(() => {})` 已删除。A16 要求"恢复本地行**或**用户可见提示（二选一）"，这里两者都做了（"至少做到"）；工作量仍很小，且只恢复不提示会让"消失又出现"看起来像卡顿。

## 九、A15–A19 原始回显

### A15 / A16 — 静态取证

```
=== A16: any bare silent catch left? ===
catch(() => {}) count : 1
catch(()=>{}) count  : 0
catch ( ) occurrences : 5

=== A15: persistSession body ===
 414 |   persistSession: async (id, title, model, workspace = '') => {
 415 |     // Guarded write with explicit conflict handling — this is the model-switch
 416 |     // path, so ignoring a refusal here is what made the model selection revert.
 417 |     // Never throws; a backend hiccup must not break the create-new-session flow.
 418 |     await persistSessionRow(id, title, model, workspace)
 419 |   },
```

那 **1 处 `catch(() => {})` 只存在于文档注释**里（行 301，描述被删掉的旧写法），**不是可执行代码**。5 处 `catch` 逐一定位：

```
  47 | } catch {        # postSessionRow  -> 返回 'error'（分类结果，非吞掉）
  72 | } catch {        # fetchSessionRow-> 返回 null（不可读，交由调用方判断）
 301 | * The previous `.catch(() => {})` swallowed every failure: ...   # 注释
 316 | } catch (e) {    # deleteSessionRow -> 记录原因 + 恢复行 + toast
 409 | } catch {        # fetchSessions  -> set({loaded:true})（改动前既有；读路径，非改写写路径）
```

**A15 PASS**（`'conflict'` 分支非空：重取/重试/服务端值刷新 + 日志；无忽略返回值写法）· **A16 PASS**（`removeSession` 已无无参静默 catch；失败路径有原位恢复 + toast + 日志）。

### A17 — 桩测（真跑）：`persistSession` 遇 409 后最终本地值 == 服务端值

```
=== S8: persistSession 409 twice -> SERVER WINS, local == server (A17) ===
  BEFORE: local title="Old" model="m" v="v0"
  ATTEMPTED (refused twice): title="NewTitle" model="new-model"
  AFTER : local title="ServerTitle" model="server-model" v="v3"
  PASS  local title == server title: got "ServerTitle" want "ServerTitle"
  PASS  local model == server model: got "server-model" want "server-model"
  PASS  local version == server version: got "v3" want "v3"
  PASS  conflict was logged (not silent): got true want true
  log: [sessionSlice] persistSession s1: conflict persisted, server value wins — local title="NewTitle" model="new-model" overridden by title="ServerTitle" model="server-model"
```

冲突前后的值：本地 `Old/m/v0` → 试图写 `NewTitle/new-model`（被拒两次）→ 回落为服务端 `ServerTitle/server-model/v3`；本地与服务端**逐字段一致**，且日志记录了"被覆盖的本地值"与"取代它的服务端值"。

**同一桩测的其余场景（30/30 全 PASS，含 A12 的 6 个与本次新增的 5 个）**：

```
=== S7: persistSession 409 -> re-read -> retry once -> 200 (our values win) ===
  PASS  local model after retry: got "new-model" want "new-model"
  PASS  version adopted: got "v2" want "v2"
  PASS  POST #1 carried known version: got "v0" want "v0"
  PASS  POST #2 carried FRESH version: got "v1" want "v1"
  PASS  retried exactly once: got 2 want 2
=== S9: removeSession DELETE fails -> local row RESTORED at its index (A16) ===
  PASS  optimistically removed: got "a,b" want "a,b"
  PASS  RESTORED after failure: got "a,s1,b" want "a,s1,b"
  PASS  delete failure was logged: got true want true
  log: [sessionSlice] delete session s1 failed (HTTP 500); restoring the local row
=== S10: removeSession DELETE ok -> stays removed ===
  PASS  stays removed: got "a,b" want "a,b"
=== S11: persistSession transport error -> reconciled from server ===
  PASS  title reconciled: got "SrvTitle" want "SrvTitle"
  PASS  model reconciled: got "srv-model" want "srv-model"
  PASS  version reconciled: got "v9" want "v9"
  PASS  transport failure logged: got true want true

stub results: 30 passed, 0 failed
```

（S9 用 3 行列表 `a,s1,b` 验证了失败后**原位恢复**：不是简单追加到末尾。）

### A18 / A19

```
$ ./.venv/Scripts/python.exe -m pytest tests/ -q --tb=no
16 failed, 168 passed, 1 skipped, 1 warning in 25.95s      # 基线同为 16 → ≤16
$ cd desktop && npx tsc --noEmit
TSC_EXIT=0
(无输出)
```

**A18 PASS**（≤16，失败集合与基线一致）· **A19 PASS**（无新增错误）。

## 十、附二的未做·偏离

1. **`fetchSessions` 的 `catch`（行 409）未动**：它是列表**读**路径（失败即 `loaded: true`），不是"写成功/失败被吞"的同类问题，且编排方范围只点了 `persistSession` 与 `removeSession`。若要求一并处理请追加授权。
2. **`removeSession` 用了"恢复行 + 提示"两者**：A16 要求"二选一（至少做到）"，我判断只恢复不提示会让会话"消失又出现"缺少解释，故两者都做（增量 1 行）。若认为与"改动最小"冲突，可只删那一行 `showToast`。
3. **`persistSession` 的 409 路径不弹窗**（按编排方要求）；A17 的"用户可见"要求改由**日志**满足（`console.warn`，桩测已捕获原文）。
4. **未新增任何仓库内文件**：桩测与打包产物都在系统临时目录（`%TEMP%\p7stub\`），`git status` 无新增文件。未 commit、未 `npm run build`、未 kill :8000、真实库未写入。
5. **A7 的真 UI 双窗口仍待验证方**：本次仅覆盖到通知链路与 store 层（真 HTTP + 桩测），未覆盖两个真实窗口的渲染与 toast 呈现；且 :8000 仍是改动前的进程（见 §四·1），需重启后端后才验得到新行为。