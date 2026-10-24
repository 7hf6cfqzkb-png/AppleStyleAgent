# P7 · 并发写族：`messages.seq` 读-改-写竞态 + `upsert_session` 无版本守卫

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P7 |
| 波次 | W3（**必须等 P4 完成后开工** —— 同改 `session_manager.py`，单文件单写者） |
| 前置依赖 | P4 已交付（`get_token_stats` 的日界改动已在工作区） |
| **允许修改的文件白名单** | `your_agent/service/session_manager.py`、`desktop/src/store/sessionSlice.ts` |
| **不得触碰** | 白名单外任何文件；`tests/**`；不 `git commit`；不 kill 占用 8000 端口的进程；**不要**跑 `npm run build` |
| Python 解释器 | **`.venv/Scripts/python.exe`** |

## 1. 背景（自包含）

两个缺陷同属"**写路径没有 owner**"这一族：并发写者用非原子的读-改-写，或整行覆盖，且没有任何版本校验。

**S-2 · `messages.seq` 读-改-写竞态**
`session_manager.py` 的 `save_message` 用 `SELECT MAX(seq)+1` → **多个 await 让出点** → `INSERT`。aiosqlite 的单连接 worker 只串行化 **SQL 执行**，**不消除应用层读-改-写竞态** —— A 的 SELECT 与 INSERT 之间，B 的 SELECT 可以插进来，两者算出同一个 seq。
更糟的是：`messages` 上的 `idx_messages_session` 是**普通索引，不是 UNIQUE**（`session_manager.py` 的建表处）→ 重复 seq **可静默落库，无任何报错**。后果是前端按 seq 渲染时消息**乱序**。
**当前生产数据未触发**：实测重复 `(session_id, seq)` 组合为 **0 组**（49 sessions / 11068 messages）。但这只说明"洞开着还没被踩到"—— 触发前提是先出现跨窗口同会话并发。

**S-9 · `upsert_session` 全字段覆盖，无版本守卫**
调用链：前端 `sessionSlice.ts` 的 `renameSession` → `POST /sessions` → `models_router.py` → `session_manager.upsert_session`，SQL 是 `ON CONFLICT DO UPDATE SET title/model/workspace = excluded.*`。
**整行覆盖 + 无版本校验** → 双窗口下**后写者用陈旧的本地副本覆盖新值**（改名被吞、模型选择回退）。会话表**已有 `updated_at` 字段却没有被用作乐观锁**。
额外的放大路径：`session_title` 广播（B.1 新增）会触发前端回写标题，**回写本身也走这条无守卫的路径**。

## 2. 范围

**`session_manager.py`**
- 2.1 `save_message`：改为**原子分配 seq**，二选一：
  - (a) 单语句 `INSERT INTO messages(...) SELECT ..., COALESCE(MAX(seq),0)+1 FROM messages WHERE session_id=?`（推荐，一步到位）
  - (b) 保留读-改-写但捕获 `IntegrityError` 后重算重试
- 2.2 给 `messages` 加 **UNIQUE 索引** `(session_id, seq)`，让同类竞态**以异常暴露**而非静默损坏
  - **前置检查（必须做）**：先查存量是否有重复。基线实测为 **0 组**，可安全建索引。**建索引前必须重跑一次该检查并把结果贴进报告**
  - 若查出重复，**停下报 BLOCKED**，不要自行删数据（用户的对话数据不可擅自处置）
- 2.3 `upsert_session`：加**乐观锁**，二选一：
  - (a) 传入 `expected_updated_at`，不匹配则返回冲突（由调用方处理）
  - (b) 保留整行 upsert 但**只在 `updated_at` 未被他人推进时**覆盖
- 2.4 明确 `updated_at` 的推进规则（谁写、何时写），写进注释

**`desktop/src/store/sessionSlice.ts`**
- 2.5 `renameSession` 改为**只改 title 单字段**的语义（若后端提供了单字段路径），或处理后端返回的冲突（重取 → 重试一次 → 仍失败则回滚本地乐观更新并提示用户）
- 2.6 **不得静默吞掉失败**：当前若 POST 失败，本地已乐观更新，UI 与后端会不一致 —— 必须处理

## 3. 验收标准（**开发者无权修改本节**）

| # | 命令 / 操作 | 期望（唯一值） |
|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.session_manager; print('ok')"` | `ok` |
| A2 | 建索引前查增量重复：对真实 `sessions.db` 执行 `SELECT session_id, seq, COUNT(*) FROM messages GROUP BY 1,2 HAVING COUNT(*)>1` | **0 行**（把命令与回显原文贴进报告） |
| A3 | 并发压测：对同一 session 并发调用 `save_message` 20 次（`asyncio.gather`） | 20 条消息 seq **连续且唯一**（贴出实际 seq 列表） |
| A4 | 静态检查建表/索引处 | 存在 `(session_id, seq)` 的 **UNIQUE** 索引 |
| A5 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | 失败数 **≤ 16**（基线 168 passed / 16 failed / 1 skipped；**不得变多**） |
| A6 | 乐观锁：用陈旧的 `updated_at` 调 `upsert_session` 改 title | **被拒绝**（冲突/不生效），**不**静默覆盖 |
| A7 | 端到端：双窗口同时改同一会话标题 | 至少一方得到冲突反馈；最终值可解释（不再静默丢失） |
| A8 | 前端类型检查：`desktop/` 下 `npx tsc --noEmit` | 无**新增**错误 |

A2 是**安全前置**，A3 是本包最核心的证据。

## 4. 已知风险（必须防）

1. **建 UNIQUE 索引若存量已有重复会直接失败** → A2 必须先跑。查出重复就 BLOCKED，**绝不擅自删用户数据**。
2. 加乐观锁后前端会首次遇到冲突路径 → 2.5/2.6 必须同时处理，否则改名会**静默失败**（比现状更糟）。
3. 2.1 若改成单语句 INSERT，注意 `execute` 返回的 `lastrowid` 语义变化 —— 检查是否有调用方依赖它。
4. `session_manager.py` 被多处并发使用，任何 schema 变更都要考虑**旧库升级**（已存在的 `sessions.db` 不会自动重建）—— 用 `CREATE UNIQUE INDEX IF NOT EXISTS` 这类幂等写法。

## 5. 硬性工作纪律（逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 行号必须附实际代码文本。
2. 动手前 `git log --oneline -1` + `git diff --stat` 确认在基线上且 P4 改动已在工作区；不在则报 **BLOCKED**。
3. **不许偷懒**：验收标准逐条尽力自跑；跑不了的（A7）如实写"未自验，需验证方执行"。
4. **不许幻觉**：回显必须是真实执行的原文。禁止"我确认已修复"。
5. **不许谄媚**：做不到就如实报告理由，**不要改验收标准**。
6. **不许扩大改动面**：宁可 BLOCKED，也不动白名单外文件；必须扩展时标 `NEEDS-WHITELIST-EXPANSION` 并停下。
7. **不许顺手重构**（YAGNI）。
8. **绝不处置用户数据**：不得删除/修改任何既有会话或消息；schema 变更必须幂等且非破坏。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P7-concurrency.dev.md`，必含四节：**改了什么** / **自检命令与原始回显**（含 A2 的重复检查与 A3 的 seq 列表）/ **未做·偏离**（必须存在）/ **遗留不确定项**