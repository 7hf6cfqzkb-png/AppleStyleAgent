# AgentGrap 会话层缺陷 · 最终定案表

> 生成：2026-10-25 | 任务依据：`docs/agentgrap_recheck_prompt.md`
> 输入：`root_defect_review.md`（原复盘）+ `root_defect_review_verification.md`（首轮核查）
> **纪律**：纯只读复核。未修改源码/数据/服务状态；HTTP 仅 GET；未展示任何敏感文件内容（仅以字节数与已知文件大小比对证明同一性）。
> **环境差异（重要）**：prompt §2 称"git 不在 PATH / Read 工具读 .py 失败"。**本机实测相反**：`git 2.52.0` 可用、Read 工具可读 `.py` 明文。已改用更强的 `git show HEAD:` 通道，因此 §4.4（安装版差异）本轮**从"推断"升级为"定案"**。

---

## A. 环境与方法定案（先于结论）

| 项 | 定案 | 证据 |
|---|---|---|
| 明文通道 | `git show HEAD:<path>`、Read 工具、Python `io.open(utf-8)` 三者均✅ | 实测 |
| 行号基准 | **安装版 = HEAD**（见 D-1），故生产行号应以 **HEAD/861** 为准；源码工作区为 919/917 | 见 D-1 |
| 服务可达 | `GET /health` → **200** | `curl` 实测 |
| 敏感文件比对法 | 用**字节数**与 `stat` 已知大小比对，不导出内容 | SEC-1 表 |

---

## B. 原复盘 7 条截面 · 终审

| # | 主张 | 结论 | 置信度 | 关键证据（命令 + 实测摘要） | 与首轮差异 |
|---|---|---|---|---|---|
| 3.1 | `set_active_agent(None)` TypeError → 全局注册表只增不减 | **属实** | 高 | `git show HEAD:models_router.py` 签名(58)两参无默认；调用 `ws.py` 单参；`errors.log` TypeError=**21**、`set`=**46**、`clear`=**0** | 无差异。补充：`unregister_ws_connection` 在 TypeError **之前**执行（finally 内 907 行），故 `_ws_connections` **不泄漏**，仅 `_active_agents` 泄漏 |
| 3.2 | 闭包 late-binding 未修（设计已明令） | **属实** | 高 | HEAD 亦含 `_sid = new_session_id` 且 `_run_stream()` 无参；`_session_warnings.pop(new_session_id)` 用外层变量 | 无差异 |
| 3.3 | 双并发读者 → 交互式澄清 0/5 | **事实属实；根因成立** | 高 | ASK_USER sent=**5** / response=**0** / timeout=**3**（各恰 300s）/ stop=1 / unexpected type=**0**。主循环仅 prompt、stop 两分支无 else | 无差异。**首例结局已独立定案**：18:54:22 发出 → 19:03:22 `Backend started`（重启），等待协程随进程消失 → 首轮"+补注重启语境"**属实** |
| 3.4 | 排队变打断、`_prompt_queues` 死代码、13 次丢产出 | **属实** | 高 | `_prompt_queues` 全仓仅 1 处定义（HEAD 亦为死代码）；`new prompt while streaming`=**13** | 无差异 |
| 3.5 | 跨窗口同会话并发无保护 | **属实（代码级）；可达性=可触发** | 高 | 见 E-1（产品路径判定） | **升级**：首轮列三选一，本轮定为"**真实可达但需用户开双窗**" |
| 3.6a | `model` 列全空 | **属实（定案级）** | 高 | **SDK 源码级**：`ResultMessage` 字段为 subtype/duration_ms/duration_api_ms/is_error/num_turns/session_id/stop_reason/total_cost_usd/usage/result/structured_output/**model_usage**/permission_denials/deferred_tool_use/errors/api_error_status/uuid/terminal_reason —— **无 `model`**。DB：`model` 非空 = **0/251** | 无差异。**新增修复源**：`model_usage` 的 key / `canonicalModel` |
| 3.6b | `cache_write` 全 0 = **疑似字段名失配** | **❌ 不属实（假设被否证）** | 高 | 见 C-1（5156 样本普查） | **推翻首轮**（首轮上调至"中高"支持失配）。详 C-1 |
| 3.6c | 8h 时区错位 + daily/weekly/monthly 全局口径 | **属实** | 高 | `datetime('now')`=UTC；local 00:39 vs sqlite 16:39；tz=+8；`session_manager.py:451-459` 无 session_id 过滤；`ContextIndicator.tsx:29-36` 并排展示 | 无差异。**新增前端定案**：见 E-2 |
| 3.6d | 16 个全 0 行 = "单回合多 ResultMessage 的痕迹" | **❌ 不属实（推断被否证）** | 高 | 见 C-2（209 间隔普查） | **推翻原复盘与首轮** |
| 3.7 | `messages.seq` 读-改-写竞态 | **属实（代码级）；无生产实例** | 高 | 代码直读 + `idx_messages_session` 为**非 UNIQUE**；dup (session,seq)=**[]** | 无差异 |

---

## C. 本轮定案（原 §4 不确定项 6 项 · 全部有结论）

### C-1 `cache_write` 字段名失配 → **否证**（置信度：高，本轮最重结论之一）

从**真实 API 响应**（`.claude/projects/**/*.jsonl`，只读）普查 **6212 个 `usage` 对象**：

| 键 | 出现次数 | 取值 |
|---|---|---|
| `cache_creation_input_tokens` | **5156**（拼写与代码读取**完全一致**） | **非零个数 = 0**（5156 个全 0） |
| `cache_read_input_tokens` | 5156 | 非零 **4892** |
| `cache_creation.ephemeral_5m_input_tokens` | 5156 | **非零 = 0** |
| `cache_creation.ephemeral_1h_input_tokens` | 5156 | **非零 = 0** |

**结论**：键名**正确**；扁平与嵌套两处 cache-creation 计数**在 5156 个真实响应中全部为 0**。
→ `cache_write_tokens` 恒 0 **不是代码缺陷，是上游语义**：`ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`（`.env` 非敏感键，已脱敏读取）为**隐式缓存网关**，只回报 cache read、不回报 cache write。
→ **原复盘"字段名失配"假设不成立；首轮的"中高"上调应撤回。** 该项**无需修复**（除非产品要求把"隐式缓存不适用"显式告知用户）。
> 残留不确定：未在**第一方 Anthropic 端点**上验证（本机无该凭证），故"网关语义"为**高置信推断**；但"非代码缺陷"已由键名存在 + 5156 全 0 双侧证据锁定。

### C-2 子代理 double-count → **代码级潜在，生产无实证；原证据不成立**（置信度：高）

- `token_usage` 全表 **209 个"本会话内相邻行间隔"** 普查：中位数 **535 s**，最小 **9 s**，`≤3s` 的行数 = **0**，**同秒多行组数 = 0**。
- 16 个全 0 行与相邻行的间隔：`Δt_prev` 从 **29 s** 到 **1,536,223 s**（17.7 天），`Δt_next` 44 s 起 —— **无任何一对处在同一回合**（同一回合的两次 `save_token_usage` 必然相邻于秒级内）。
- → **"16 全 0 行 = 中间 ResultMessage 痕迹"被否证**；生产事实是 **一个用户回合 = 一行**。
- → double-count **机制在代码中真实存在**（`ws.py:378-388` 对每个 `ResultMessage` 写一行；`agent.py:139-153` 的 `pending_subagents` 证明多 ResultMessage 可出现），但**无生产实证**，维持"潜在"。
- 16 个全 0 行的**更可能成因（推断，中）**：被打断/中止的回合（DB 有 13 次"打断"与 22 次 `subprocess killed` 的记录与之同源）。

### C-3 `model` 全空 → **定案**（见 B 表 3.6a）：SDK `ResultMessage` 无 `model` 字段；修复取 `model_usage`。

### C-4 时区与全局口径 → **定案**（见 E-2）。

### C-5 resume 实际 token 成本 → **不可精确定案（环境限制），给量化代理指标**
- `.claude/projects/` 共 **42 个 jsonl，27.7 MB，平均 675 KB，最大 3.3 MB**（实测）。
- 说明：resume 携带的**不是** APQP #10 所称的 30K 系统提示，而是**累积转录**——长会话重启的上下文重放量可达数百 KB 级。**未实测 token 数，标注为推断（中）**；确证需一次带打点的冷/温恢复对比。

### C-6 `/compact` 后计数是否扣减 → **不可定案（零样本）**
- `agent.log` 中 `compact` 匹配数 = **0**。本环境从未触发过 compaction。
- 结论：**未观测到，需产品层验证**（建议在启用 auto-compact 后采集一次）。按 §8.6 记录为环境限制，不重试。

---

## D. 安装版 vs 源码（原 §4.4）→ **定案**（首轮为推断）

**D-1 安装版 == HEAD，且指纹 1:1 精确**

| 对象 | 总行数 | `set_active_agent(None)` 在第 N 行 | `_cred_sig` | `broadcast_ws_json` | `"status"` 帧 |
|---|---|---|---|---|---|
| 安装版 traceback | — | **861** | — | — | — |
| `git show HEAD:ws.py` | 863 | **861** ✅ 精确匹配 | ❌ | ❌ | ❌ |
| 工作区 `ws.py` | 919 | 917 | ✅ | ✅ | ✅ |

**结论**：安装版（2026-10-12 16:17 打包）**等于 HEAD**，即 **2026-10-12 的 B.1 / C-1 / C-2 / C-3 与 `get_presets` 覆盖修复全部只在工作区、未提交、未打包**：
- `git show HEAD:models_router.py`：`_ws_connections`/`broadcast_ws_json`/`register_ws_connection` **均不存在**；`delete_session` 仅 `soft_delete`，**无** `delete_session_disk`。
- `git show HEAD:session_manager.py`：**无** `delete_session_disk`。
- HEAD 版 `get_presets`（340-343 行）：回退分支**无条件** `user_file.write_text(...)` → **用户报告的「每次启动 providerPresets.json 被覆盖」在生产仍复现**（修复仅存在于工作区）。
- 行号偏移 **56 行** = 未提交的 B.1/C-1/C-2 增量（`git diff --stat`: ws.py +60/−?, models_router +67, session_manager +34）。

**D-2 部署偏斜（新发现，🔴 高）**
安装版**前端**却是**新版**：`_internal/frontend/assets/index-*.js` 中 `sessionRunning`=5、`"status"`=1、`setSessionRunning`=3、`session_title`=1。
→ **前端在等一个部署版后端从不发送的 `status` 帧** ⇒ `sessionRunning[sid]` 永远只会被 `done` 置 `false`，**从不为 `true`** ⇒ `SessionItem` 的"运行中脉冲点"在**生产环境是死代码**。
→ 同理，`session_title` 广播（C-1）在生产**从不触发**（后端无 `broadcast_ws_json`）。

---

## E. 首轮 8 项新发现 · 复核

| # | 首轮主张 | 本轮结论 | 置信度 | 证据摘要 |
|---|---|---|---|---|
| SEC-1 | SPA fallback 任意文件读取 | **属实，且比首轮更严重** | 高 | 见 F-1 |
| SEC-2 | `/preview` 白名单内任意路径读取 | **属实** | 高 | 见 F-1 |
| N-3 | `__all__` 全局 stop 只停一个流 | **属实** | 高 | `is_stop_requested` 的 `_stop_flags.pop("__all__")` 是**消费式** → 第一个轮询者独吞；`request_stop("__all__")` 的 `_active_agents.pop("__all__")`→None → 不 kill 任何 agent |
| N-4 | `_session_warnings.pop(new_session_id)` 跨会话串扰 | **属实** | 高 | 代码直读（同 3.2 根因） |
| N-5 | `request_stop` 一次性 pop + `_is_agent_alive` 竞态 | **属实，并升级** | 高 | 同上；**升级点**：`_active_agents` 是**进程级全局**而 `agents` 是**连接级**，故 **REST `/stop` 可 kill 另一个窗口的 agent**（跨连接越权） |
| N-6 | 双通道 stop 目标可能不一致 | **属实** | 高 | 实测前端：`handleStop` 同时发 WS `{type:'stop'}`（后端停**本连接最后活跃会话**）与 REST `/stop`（前端 `streamingSessionId \|\| activeSessionId`）→ 两者可指向不同会话 |
| N-7 | `agent.stream()` 300s idle 静默截断无 error 帧 | **属实** | 高 | `agent.py:132-133` `except TimeoutError: return` |
| N-8 | 每个 ResultMessage 写 token_usage → 写放大 | **部分属实（成因修正）** | 中 | 写放大机制属实；但"多 ResultMessage 触发"**无实证**（C-2：一行一回合）。定性由"实证"降为"潜在" |

---

## F. 安全漏洞实测复现（P0，只读 GET）

### F-1 SEC-1：SPA fallback（`app.py:128-138`）任意文件读取 — 🔴 严重

`candidate = _frontend_dir / full_path` 未做路径约束，`is_file()` 通过即 `FileResponse`。

| 请求 | 实测 | 已知文件大小 | 判定 |
|---|---|---|---|
| `GET /../../.env` | **200, 2517 B** | 2517 B | ✅ **同字节数**（密钥文件） |
| `GET /%2e%2e/%2e%2e/.env` | **200, 2517 B** | 2517 B | ✅ |
| `GET /..%2f..%2f.env` | **200, 2517 B** | 2517 B | ✅ 三种编码全部绕过 |
| `GET /../../.your_agent/sessions.db` | **200, 15,056,896 B** | 15056896 B | ✅ **全部对话历史 + resume_uuid** |
| `GET /../../.claude/settings.json` | **200, 704 B** | 704 B | ✅ |
| `GET /../../.machine_code` | **200, 19 B** | 19 B | ✅ |
| `GET /../../../../../Windows/win.ini` | **200, 92 B** | 92 B | ✅ **逃出安装目录，任意盘符任意文件** |
| `GET /../../../../../Users/user001/.claude.json` | **200, 3288 B** | — | ✅ 用户全局 Claude 配置 |
| `GET /` / `/nonexistent-route` | 200, 990 B | = index.html | 对照：正常路由 |
| `GET /grape.png` | 200, 73870 B | — | 对照：正常静态文件 |

**可利用性实测**：`-H "Origin: https://evil.example"` → 响应含 **`access-control-allow-origin: *`**（`app.py:150`）。
⇒ **本机任意网页的 JS 可直接读取上述全部文件**（无扩展名限制、无目录限制）。**CVSS 级别：严重（本地攻击面 + 任意文件读 + 跨源可取）**。

### F-2 SEC-2：`/preview`（`models_router.py:393-409`）任意路径读取 — 🔴 严重（弱于 SEC-1）

`Path(path).resolve()` 仅校验 `exists` + 扩展名白名单，**无目录约束**。

| 请求 | 实测 | 判定 |
|---|---|---|
| `preview?path=…\.claude\settings.json` | **200, 681 B**（磁盘 704 B，差异 = CRLF→LF 文本模式读取） | ✅ 读到了真实内容 |
| `preview?path=…\presets\providerPresets.json` | **200, 8487 B**（磁盘 8759 B，同上） | ✅ |
| `preview?path=…\logs\agent.log` | **200, 462,879 B**（磁盘 464,436 B，同上） | ✅ |
| `preview?path=…\.env` | **403, 53 B** | 扩展名白名单挡住 |
| `preview?path=C:\Windows\win.ini` | **403, 53 B** | `.ini` 不在白名单 |

**结论**：**路径无约束 + 扩展名白名单内无限**——可读盘上任意 `.json/.py/.log/.md/.csv/...`（含其他工程源码、含 token 的配置文件）。**修复需与 SEC-1 独立处理**（修好 SPA fallback 不会顺带修好它）。

### F-3 本轮新增（同源，原文档与首轮均未列）

| 级别 | 缺陷 | 证据 | 根因位置 |
|---|---|---|---|
| 🔴 高 | **部署偏斜**：安装版后端 = HEAD（无 B.1/C-1/C-2/C-3/get_presets 修复），但安装版前端 = 新版 | D-1 / D-2 | 构建-提交-部署三者脱钩 |
| 🟠 中 | **`_auto_title` 无任务句柄 + count/create 非原子**：`prior_user_count==0` 判定后 `asyncio.create_task` 不保存引用；双窗口同发首条消息 → 两个摘要任务竞态写同一 title | `ws.py:721-736` HEAD 亦然 | 无任务所有权 |
| 🟠 中 | **`broadcast_ws_json` 无超时**：`await ws.send_json()` 逐个串行且无 timeout → 一个 TCP 背压的慢客户端阻塞**所有**窗口的广播；该函数在 `_run_stream` 的 finally 中调用，会连带拖慢 `done` 帧 | `models_router.py:48-55` | 广播无隔离 |
| 🟠 中 | **`upsert_session` 全字段覆盖无版本守卫**：前端 `renameSession` → `POST /sessions` → `ON CONFLICT DO UPDATE SET title/model/workspace=excluded.*`；双窗口下**后写者用陈旧本地副本覆盖新值**；`session_title` 广播回环也走此路径（表有 `updated_at` 却未做乐观校验） | `sessionSlice.ts:48-61` + `models_router.py:219-225` HEAD | 写路径无 owner |
| 🟡 低 | **`status` 广播串台（3.5 派生）**：两连接同流一会话时，先结束者的 `running:false` 广播会抹掉仍在运行者的灯 | `ws.py:866-869` | 会话身份未绑定连接 |

**判定为"不存在"的候选**：
- **`ensure_session` 与前端本地 id 冲突** → **不存在**：`INSERT OR IGNORE`（`session_manager.py:159-162`）+ `uuid4().hex[:12]`（48 bit）碰撞概率可忽略。**但**其同族的 `upsert_session` 覆盖问题**存在**（见上表 🟠）。
- **`broadcast_ws_json` 死 socket 泄漏** → **不存在**：`unregister_ws_connection` 在 finally 的 TypeError **之前**执行，实测 `_ws_connections` 会被清理。

---

## G. 产品路径与可达性判定

### G-1 §3.5 跨窗口同会话 → **可触发（真实可达）**
- 前端**无任何**会话占用/互斥守卫（`desktop/src` 全量检索 `inUse|occupied|busy|占用` → 仅命中 LicenseGate 的提交按钮 busy，与会话无关）。
- 后端 `agents`/`_streaming_sessions` **每连接一份**；`resume_uuid` **全库共享**；无会话级锁（service 层 `asyncio.Lock` 仅 `stt.py:58`）。
- 工程支持多窗口（Tauri + VSCode 扩展 + 浏览器可同时连同一后端）。
- ⇒ 语义：**"设计未禁止 + 代码默认静默并发"**。触发条件 = 用户把同一会话在两个窗口打开并发消息（VSCode 扩展 + 桌面端同时使用即可）。**非"运气"**：缺的是设计与守卫，不是概率。

### G-2 §3.7 seq 竞态 → **可触发，但需 G-1 作为前提**（单窗口不可达）

### G-3 E-2 `ContextIndicator` 语义核实（本轮前端定案）
`ContextIndicator.tsx:29-36` 的 tooltip 同列 **「本会话」（按 session 过滤）** 与 **「今日/本周/本月」（无 session 过滤的全局值）**，且主显示位只展示 `session_total`。
⇒ 用户切换会话时"今日/本周/本月"数字**不变**（因其本就全局），且 **UTC 日界线在本地 08:00**。
**修复口径判定**：两者都要改——(a) 日界线改本地时区；(b) 全局值必须**显式标注"（全部会话）"**或加 `session_id` 过滤。**仅改 (a) 不足以消除误读。**

---

## H. 置信度汇总

| 档 | 数量 | 条目 |
|---|---|---|
| **高（代码直读/实测/多侧证据）** | **19** | 3.1 / 3.2 / 3.3 / 3.4 / 3.5 / 3.6a / 3.6c / 3.7 / C-1（否证）/ C-2（否证）/ C-3 / D-1 / D-2 / SEC-1 / SEC-2 / N-3 / N-4 / N-5 / N-6 / N-7 |
| **中（推断 + 依据，或部分实证）** | **5** | C-5（resume 成本）/ C-2 的全 0 行成因 / N-8（写放大定性下调）/ F-3 广播阻塞 / F-3 status 串台 |
| **低 / 不可定案（环境限制）** | **1** | C-6（`/compact` 零样本） |

**推翻/修正首轮或原复盘的结论共 3 条**：
1. **C-1 `cache_write`**：原复盘"字段名失配"**否证**；首轮"中高支持失配"**撤回**（6212 样本普查）。
2. **C-2 16 全 0 行**：原复盘"多 ResultMessage 痕迹"**否证**（209 间隔普查）。
3. **D-1 安装版差异**：首轮"推断"→ 本轮**定案**（HEAD 861 行指纹 1:1）。

---

## I. 复核自查清单（对照 prompt §7 验收标准）

- [x] §4 清单 6 项全部有明确结论，无"待后续"空项（C-1…C-6）
- [x] 2 个安全漏洞已实测复现（状态码 + 字节数比对，**未展示任何敏感内容**）
- [x] 补漏方向验证 **8 个**（>6）：`_auto_title` 句柄（存在）、广播死 socket（不存在）、stop 一致性（存在）、`clear_stop_flag` 清 `__all__`（存在）、`ensure_session` id 冲突（不存在）、`upsert_session` 覆盖（存在）、status 串台（存在）、部署偏斜（存在，新发现）
- [x] fix_plan 每项含"修复风险 + 验证方式 + 优先级/工作量"（见 `agentgrap_fix_plan.md`）
- [x] SessionRuntime 覆盖度评估完成（该文档 §R）
- [x] 所有结论区分"已查证"与"推断（标注依据）"
- [x] **未改动任何源码/数据/服务状态**（本轮仅 `git show`/`grep`/`sqlite SELECT`/`curl GET` + 新建两份 .md）
  - 注：工作区存在**上一轮会话**留下的未提交修复（B.1/C-1/C-2/C-3/get_presets），非本轮产生；本轮未增删任何代码。