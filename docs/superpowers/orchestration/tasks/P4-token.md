# P4 · Token 统计族：本地时区日界 + 全局口径标注

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P4 |
| 波次 | W3（与 P1/P2/P3 文件不重叠，可并行） |
| 前置依赖 | T1 基线已提交（分支 `remediation/2026-10-25`） |
| **允许修改的文件白名单** | `your_agent/service/session_manager.py`、`desktop/src/components/ContextIndicator.tsx` |
| **不得触碰** | 白名单外任何文件；`tests/**`；不 `git commit`；不 kill 占用 8000 端口的进程；**不要**改 `ws.py`（token 的 `model` 列问题由 P2 负责，不在本包） |
| Python 解释器 | **`.venv/Scripts/python.exe`**；前端构建用项目既有的 `npm run build`（**本包不跑 build，由编排方统一构建**） |

## 1. 背景（自包含）

Token 统计的时区与口径有两处独立缺陷，均已实测：

**缺陷 A · UTC 日界，本地 08:00 换日**
`session_manager.py` 的 `get_token_stats` 中，daily / weekly / monthly 三个区间用 `datetime('now','-1 day')` 之类计算 —— 这是 **UTC** 日界。本机时区为 +8，实测：本地时间 **00:39** 时，SQLite 的 `datetime('now')` 返回 **16:39**（前一日）。后果：用户看到的"今日消耗"在**本地早上 8 点**跳变，与直觉的"0 点换日"不符。

**缺陷 B · 全局口径未标注（这才是用户困惑的主因）**
同一函数里，daily / weekly / monthly 的 SQL **没有 `session_id` 过滤**（对照：per-session 的两个分支**有** `WHERE session_id = ?`）。
前端 `desktop/src/components/ContextIndicator.tsx` 的 tooltip 把**"本会话"（按 session 过滤）**与**"今日 / 本周 / 本月"（全库无过滤）**并列展示，**没有任何口径标注**。后果：用户切换会话时发现"今日"数字**不变**，误判统计失效。
实测：`grep` 全前端 `session_id` 相关过滤逻辑确认，tooltip 文案中不存在"全部会话 / 所有会话"之类标识。

**判定（重要）**：**仅修时区不足以消除误读。** "数字不随会话变化"的困惑来自口径未标注，两个缺陷都要修。

## 2. 范围

**`session_manager.py` · `get_token_stats`**
- 2.1 daily / weekly / monthly 的时间边界从 **UTC 改为本地时区**
- 2.2 优先做法：由 **Python 计算本地日界**（如本地当天 00:00 的 ISO 字符串）作为参数传给 SQL，**不要在 SQL 里写 `'localtime'`** —— 那会让结果依赖宿主进程的 TZ 环境变量，在打包环境里不可控
- 2.3 保持 daily / weekly / monthly 的**全局语义不变**（它们本来就是全部会话的合计），但要在返回结构里**显式表达**这是全局口径（见 2.4）

**`ContextIndicator.tsx`**
- 2.4 tooltip 中"今日 / 本周 / 本月"三项文案**加上全局口径标注**（例如"今日（全部会话）"）
- 2.5 主显示位当前只展示会话合计 —— 保持不变，只改标注，避免动布局

## 3. 验收标准（**开发者无权修改本节**）

| # | 命令 / 操作 | 期望（唯一值） |
|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.session_manager; print('ok')"` | `ok` |
| A2 | 本地时区为 +8 时，构造"本地昨天 23:30"与"本地今天 00:30"两条 token 记录，查询 daily | 日界落在**本地 00:00**：昨天 23:30 的记录计入昨天，今天 00:30 的计入今天 |
| A3 | 静态检查 `get_token_stats` 的 daily/weekly/monthly SQL | **不含**裸 `datetime('now','-1 day')` 作为日界；边界由参数传入 |
| A4 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | 失败数 **≤ 16**（基线 168 passed / 16 failed / 1 skipped；**不得变多**） |
| A5 | 静态检查 `ContextIndicator.tsx` 中"今日 / 本周 / 本月"的文案 | 三项均含全局口径标注（如"全部会话"） |
| A6 | `.venv/Scripts/python.exe -c "..."` 调用 `get_token_stats('<某会话id>')` 并打印返回结构 | 返回的全局字段在结构上可区分于会话字段（如带 `scope`/`all_sessions` 语义的键或明确注释） |

**A2 请把实际构造与查询命令原文贴进报告** —— 这条是本次最核心的证据。

## 4. 已知风险（必须防）

1. **改日界会让"今日数字突变"** —— 历史数据的既有归档不变，只影响新查询边界。用户首次看到数字跳动是**预期行为**，不是 bug（会写进 release note）。
2. 不要为了"让数字好看"去改 daily/weekly/monthly 的**全局语义** —— 它们**本来就该是全局的**。本次只修**日界**与**标注**。
3. 前端改动后**必须经 `npm run build` 才会生效**（Tauri 窗口加载的是嵌入的构建产物）。**本包不跑 build**，由编排方统一构建 —— 你只需改源码。
4. 若 `get_token_stats` 的返回结构被前端多处消费，加字段要**只增不改**，避免打破既有消费方。

## 5. 硬性工作纪律（逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 报告中的行号必须附你实际读到的该行代码文本。
2. 动手前 `git log --oneline -1` 确认在 `remediation/2026-10-25` 基线上。
3. **不许偷懒**：验收标准逐条尽力自跑；跑不了的**如实写"未自验，需验证方执行"**，不编造输出。
4. **不许幻觉**：报告中的命令回显必须是**真实执行过的原文**。禁止"我确认已修复""预计正确"。
5. **不许谄媚**：做不到就如实报告理由，**不要改验收标准**（你无权修改），也不要绕开它。
6. **不许扩大改动面**：宁可 BLOCKED，也不动白名单外文件。认为必须扩展时，报告中标 `NEEDS-WHITELIST-EXPANSION` 并停下。
7. **不许顺手重构**（YAGNI）。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P4-token.dev.md`，必含四节：
   - **改了什么**（文件:函数 + 手段）
   - **自检命令与原始回显**（未加工原文，含 A2 的构造查询）
   - **未做 / 偏离**（**必须存在**，没有就写"无"）
   - **遗留不确定项**