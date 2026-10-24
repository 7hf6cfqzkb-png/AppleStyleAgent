# AgentGrap 会话层缺陷 · 整改方案设计

> 生成：2026-10-25 | 依据：`docs/agentgrap_recheck_prompt.md` §6 | 配套定案表：`docs/root_defect_review_final_verdict.md`
> **行号基准**：生产（安装版）= **HEAD**；文中标注 `HEAD:n` 的为生产行号，未标注的为工作区行号（工作区 = HEAD + 未提交的 B.1/C-1/C-2 增量，ws.py 偏移 ≈ 56 行）。
> **前提**：本方案为**设计态**，尚未实施任何改动。

---

## 0. 缺陷总表与优先级速览

| 编号 | 缺陷 | 类别 | 优先级 | 工作量 | 用户日撞率 | 严重度 |
|---|---|---|---|---|---|---|
| **SEC-1** | SPA fallback 任意文件读取（可读 `.env`/`sessions.db`/全盘） | 安全 | **P0** | S | 低（需恶意页面/本机攻击者） | 🔴 严重 |
| **SEC-2** | `/preview` 任意路径读取（白名单内） | 安全 | **P0** | S | 低 | 🔴 严重 |
| **F-1** | 交互式澄清 0/5（双读者 + `ask_user` 无 session_id） | 功能 | **P0** | M | **高**（5/5 全失败） | 🔴 严重 |
| **F-2** | 新 prompt 打断丢产出（`_prompt_queues` 死代码） | 功能 | **P0** | M | **高**（13 次） | 🔴 严重 |
| **F-7** | 部署偏斜：安装版缺 B.1/C-1/C-2/C-3/get_presets 修复 | 交付 | **P0** | S | **极高**（每次启动） | 🔴 严重 |
| **F-3** | `set_active_agent(None)` TypeError + 注册表泄漏 | 稳定 | **P0** | S | 高（每次断连 ×21） | 🟠 中高 |
| **F-4** | 闭包 late-binding（`_sid`/`_session_warnings`） | 功能 | **P0** | S | 中（多窗/多会话） | 🟠 中高 |
| **F-5** | Token `model` 列全空 | 功能 | **P1** | S | 高（可见） | 🟡 中 |
| **F-6** | Token 时区（UTC 日界=本地 08:00）+ 全局口径未标注 | 功能 | **P1** | S | 高（可见） | 🟡 中 |
| **S-3** | `__all__` 全局 stop 只停一个流 | 稳定 | **P1** | S | 中 | 🟠 中 |
| **S-5** | `request_stop` 一次性 pop + 跨连接 kill 越权 | 稳定 | **P1** | M | 中 | 🟠 中 |
| **S-7** | `agent.stream()` 300s 静默截断无 error 帧 | 稳定 | **P1** | S | 中（3 次） | 🟠 中 |
| **S-1** | 跨窗口同会话并发无保护（乙类） | 稳定 | **P1** | L | 中 | 🟠 中高 |
| **S-6** | 双通道 stop 目标不一致 | 稳定 | **P1** | S | 中 | 🟡 中 |
| **S-8** | `broadcast_ws_json` 无超时；`_auto_title` 无句柄 | 稳定 | **P1** | S | 低 | 🟡 中 |
| **S-9** | `upsert_session` 全字段覆盖无版本守卫 | 稳定 | **P2** | S | 低 | 🟡 中 |
| **S-2** | `messages.seq` 读-改-写竞态 + 索引非 UNIQUE | 稳定 | **P2** | S | 低 | 🟡 中低 |
| **S-4** | `clear_stop_flag` 清 `__all__` 竞态 | 稳定 | **P2** | S | 低 | 🟡 低 |
| **S-10** | token 按 ResultMessage 写放大（潜在，无实证） | 稳定 | **P2** | S | 低 | 🟡 低 |
| **S-11** | `status` 广播串台 | 稳定 | **P2** | S | 低 | 🟡 低 |
| **丙-I/II/III** | SDK 生命周期 / resume 成本 / compact 计数 | 体系 | **P2** | — | — | ⚪ 界定项 |

**两条修复路径**：
- **最小切口**：就地改 1-3 行，当日可上线，不碰协议/架构。用于 P0。
- **SessionRuntime**：新增会话级运行时容器，一次性对消 8 项同源缺陷。用于 P1 收口。详见 §R。

---

## 1. 安全性（P0 · 全部置顶）

### SEC-1 SPA fallback 任意文件读取

- **根因**：`app.py:128-138` `candidate = _frontend_dir / full_path` 未做路径归一化校验，`candidate.is_file()` 通过即 `FileResponse`；`full_path` 来自 FastAPI 的 `{full_path:path}`，**Starlette 不解码 `..` 也不做前缀校验**。叠加 `app.py:150` `allow_origins=["*"]`，本机任意网页的 JS 可跨源读取。
- **影响面**：
  - **触发条件**：服务在跑（127.0.0.1:8000）+ 任一进程发起 GET。
  - **后果（已实测，字节数 1:1 比对）**：`/../../.env` → **200 / 2517 B**（API 密钥）；`/%2e%2e/%2e%2e/.env`、`/..%2f..%2f.env` 三种编码**全部 200**；`/../../.your_agent/sessions.db` → **200 / 15,056,896 B**（全部对话历史 + `resume_uuid`）；`/../../../../../Windows/win.ini` → 200 / 92 B（**逃出安装目录，任意盘任意文件**）；`/../../../../../Users/user001/.claude.json` → 200 / 3288 B。
  - **用户可感知性**：**现网**（漏洞在安装版 = HEAD 上，且 `_ws_connections` 等修复只是无关增量，不影响此路径）。
- **修复方案**：
  - **最小切口**（推荐，`app.py:130` 处）：
    ```python
    candidate = (_frontend_dir / full_path).resolve()
    front_root = _frontend_dir.resolve()
    if full_path and candidate.is_file() and candidate.is_relative_to(front_root):
        return FileResponse(str(candidate))
    ```
    单行级改动，无需新依赖（`Path.is_relative_to` 3.9+，工程 3.14）。
  - **加固（同 PR 建议）**：`app.py:150` CORS 由 `["*"]` 收敛为显式白名单（`tauri://localhost`、`vscode-webview://*`、`http://127.0.0.1:*`）；SPA fallback 仅对 **无扩展名** 路径生效（`if "." not in full_path.rsplit("/",1)[-1]`），把静态资源与"前台路由"分开。
  - **SessionRuntime 路径**：本项**不适用**（纯 HTTP 层，与运行时状态无关）。
- **修复风险**：
  - ⚠️ 若前端存在**子目录部署**或 `_frontend_dir` 是软链接，`resolve()` 后 `is_relative_to` 可能误判 → **回归点**：必须实测 `GET /`、`GET /grape.png`、`GET /assets/index-*.js`、深链 `GET /chat/xxx` 四条仍 200。
  - ⚠️ CORS 收敛会打断"浏览器直连 8000 端口"的开发用法 → 需在开发模式放行 `http://localhost:*`。
- **验证方式**：
  1. 回归：上述 4 条正常路径 → 200；`GET /../../.env`、`/%2e%2e/%2e%2e/.env`、`/..%2f..%2f.env` → **全部 404/403**。
  2. 加 **pytest 参数化用例**（`tests/test_spa_fallback.py`）：枚举 `..`、`%2e%2e`、`..%2f`、`....//`、绝对路径 `/C:/Windows/win.ini` 五种形态，断言 `status_code != 200`。
  3. 安全扫描：`nuclei -t path-traversal` 或 `curl --path-as-is` 矩阵。
- **优先级/工作量**：**P0 / S**（0.5 天含测试）

### SEC-2 `/preview` 任意路径读取

- **根因**：`models_router.py:399` `p = _Path(path).resolve()` 仅校验 `exists` + 扩展名白名单（403-409 行），**无目录约束**。与 SEC-1 **不同源、修复不互相覆盖**。
- **影响面**：
  - **实测**：`preview?path=…\.claude\settings.json` → **200 / 681 B**（磁盘 704 B，差值 = 文本模式 CRLF→LF）；`presets\providerPresets.json` → 200 / 8487 B；`logs\agent.log` → **200 / 462,879 B**。`.env` → 403（扩展名挡）；`C:/Windows/win.ini` → 403（`.ini` 不在白名单）。
  - **后果**：可读盘上**任意** `.json/.py/.log/.md/.csv/.ts/.js/.c/.h/...`——含**其他工程源码、含 token 的配置文件、宿主 `.claude.json`**。无 CORS 直接放大（同源即可），但仍属本机信息泄露面。
  - **用户可感知性**：**现网**。
- **修复方案**：
  - **最小切口**（`models_router.py:399` 后插入）：
    ```python
    p = _Path(path).resolve()
    allowed_roots = [get_project_root().resolve(), get_meipass().resolve() if get_meipass() else None]
    if not any(r and p.is_relative_to(r) for r in allowed_roots):
        raise HTTPException(status_code=403, detail="Path outside workspace")
    ```
  - **收敛（建议）**：把白名单改为"**仅允许 `.uploads/` 与会话 workspace 目录**"（这是该接口的唯一产品用途：预览用户上传件与工程文件）。
  - **SessionRuntime 路径**：不适用。
- **修复风险**：
  - ⚠️ 前端"次级侧栏预览"当前支持**任意路径**（用户可粘贴绝对路径）→ 收紧后**用户粘贴外部路径会 403**，这是**预期行为变更**，需在 UI 给出提示文案。
  - ⚠️ `get_meipass()` 在开发态返回 `None`，需兼容。
- **验证方式**：
  1. `preview?path=<project_root>/README.md` → 200；`preview?path=C:/Windows/win.ini` → 403；`preview?path=<root>/../other/.env` → 403。
  2. 回归：上传一个 `.md` 后点预览 → 正常渲染。
- **优先级/工作量**：**P0 / S**（0.5 天）

---

## 2. 功能完整性

### F-1 交互式澄清 0/5（双并发读者 + `ask_user` 无 session_id）

- **根因**（三条并列，缺一不可）：
  1. **双读者竞态**：`ws.py:543`（HEAD:487）主循环 `async for raw in websocket.iter_json()` 常驻注册，与 `ws.py:347`（HEAD:291）的 `await asyncio.wait_for(websocket.receive_json(), timeout=1.0)` 竞争同一 ASGI receive 队列。**先注册先得**，主循环恒赢。
  2. **主循环无 else**：`ws.py:546-891` 仅 `prompt` / `stop` 两分支，**无 `else`、无日志** → 拿到的 `ask_user_response` 被**静默丢弃**。
  3. **帧缺 session_id**：`ws.py:338-343` 的 `ask_user` 帧只带 `questions`，不带 `session_id` → 即便有处理路径也无法定位会话。
- **影响面**：
  - **实测**：ASK_USER sent=**5** / response=**0** / timed out=**3**（19:02:11→19:07:11、10:15:44→10:20:44、17:28:02→17:33:03，**各恰 300s**）/ stop=1（间隔 101s）/ unexpected type=**0**。**功能 100% 不可用**（5/5 失败）。
  - **首例结局已定案**：18:54:22 发出 → 19:03:22 `Backend started`（服务重启），等待协程随进程消失（**非**超时、**非** stop）。
  - **用户可感知性**：**现网**（用户点"回答"后 UI 卡 300s 然后静默恢复，问题被吞）。
- **修复方案**：
  - **最小切口**（推荐先做，1 天内见效）：
    1. **删掉第二个读者**：把 `ws.py:347` 的 `receive_json()` 改为**从主循环投递的队列读取**——在主循环新增 `ask_user_response` 分支，`_ask_queues[sid].put_nowait(msg)`；等待者 `await asyncio.wait_for(queue.get(), timeout=300)`。**单一读者原则**。
    2. **主循环加 `else` + 兜底日志**：`else: logger.warning("Unhandled WS frame type=%s", raw.get("type"))` —— 这一行本身就是**未来同类 bug 的探测器**。
    3. **`ask_user` 帧补 `session_id`**（见前端改动面）。
  - **体系化（SessionRuntime）**：`SessionRuntime.ask_queue: asyncio.Queue` + `SessionRuntime.pending_ask: AskState | None`，由 runtime 统一路由，**同一会话只允许一个未决问题**。
- **前端改动面**（帧协议变更）：
  - `desktop/src/components/InputArea.tsx:76-85`（`ask_user` 分支）→ 增加 `session_id` 字段的读取与**会话门控**（`if (msg.session_id !== activeSessionId) return`，修复跨窗串扰）。
  - `InputArea.tsx:512-516`（`handleAskUserAnswer`）→ 回包加 `session_id`。
  - 需 `npm run build` 重新出前端产物（**注意**：见 F-7，产物必须同步进安装包）。
- **修复风险**：
  - ⚠️ 改读者模型是 **ws.py 核心路径改动** → 必须回归：prompt / stop / done / token_usage / session_title 五类帧。
  - ⚠️ 队列化后若主循环异常退出，等待者会挂 300s → 需在 `finally` 里 `queue.put_nowait(None)` 唤醒。
- **验证方式**：
  1. **端到端手测**：prompt 一个必触发澄清的问句（如"帮我在 A/B 方案里选一个"）→ 弹窗 → 选 → **流继续**。
  2. **日志断言**：`ASK_USER sent=1` 且 `resolved=1`（而非 timed out）。
  3. **并发回归**：两个窗口各弹一次 → 各自答案落到各自会话。
  4. 加 `tests/test_ask_user_roundtrip.py`：用 `TestClient.websocket_connect` 模拟 send/receive。
- **优先级/工作量**：**P0 / M**（2 天含前端）

### F-2 新 prompt 打断旧流、丢产出（`_prompt_queues` 死代码）

- **根因**：`ws.py:817-824`（HEAD:761-768）`if new_session_id in _streaming_sessions: request_stop(new_session_id)` —— **打断而非排队**；而 `_prompt_queues`（`ws.py:328`）**全仓仅 1 处定义、零使用**，架构文档 §7.2/7.3 明令的排队设计**从未落地**。
- **影响面**：
  - **实测**：`new prompt while streaming`=**13** 次；伴随 `Unexpected stream error`=1（20:09:44，traceback 至 `agent.py:127 wait_for`，"Command failed with exit code 1"）—— stop kill 子进程后 SDK 抛错的典型路径。
  - **后果**：用户的**前半段产出被丢弃**（前端已渲染的部分成为孤儿），且旧 agent 被 kill → 上下文（SDK 内部游标）**无法被新 prompt 承接**。
  - **用户可感知性**：**现网**，且**触发率高**——用户在 agent 正在干活时补充一句是很自然的操作。
- **修复方案**：
  - **最小切口**：在 `ws.py:817-824` 改为"**拒绝并告知**"而非打断——若正在流式，回 `{"type":"busy","session_id":sid}`，前端显示"当前正在生成，请稍候或点停止"。**5 行改动，零风险，立即消除丢产出**（代价：用户不能补充输入，但**不会丢东西**）。
  - **体系化（SessionRuntime）**：落地架构文档原设计——`runtime.queue: asyncio.Queue`，`_run_stream` 结束后 `while not queue.empty(): next_prompt = queue.get_nowait()` 串行消费；前端把"排队中"作为 `status` 帧的一种（`queued: n`）展示。
- **前端改动面**：`InputArea.tsx:21-130` 增加 `busy` 分支；若走 SessionRuntime 路径，`SessionItem.tsx` 显示"排队 n"徽标。
- **修复风险**：
  - ⚠️ 走"拒绝"路径会改变交互手感（用户原以为可以打断重来）→ 需 UI 明确文案，否则是**体验回退**。
  - ⚠️ 走"排队"路径则引入**队列溢出/清空语义**（用户点 stop 时队列要不要清？）→ 建议：stop = 清空队列（"停止"的直觉语义）。
- **验证方式**：
  1. 手测：发长任务 → 立即再发一条 → (拒绝路径) 见 busy 提示；(排队路径) 第一条完整跑完、第二条自动开跑。
  2. 日志断言：`new prompt while streaming` 不再出现，改为 `prompt queued session=… depth=1`。
- **优先级/工作量**：**P0 / M**（拒绝路径 S=0.5 天；排队路径 M=2 天）

### F-3 `set_active_agent(None)` TypeError → 全局注册表只增不减

- **根因**：`models_router.py:58` 签名 `set_active_agent(session_id: str, agent)` **两参无默认值**；`ws.py:917`（**HEAD:861**，与生产 traceback **行号 1:1 精确匹配**）以**单参**调用 `set_active_agent(None)`。
- **影响面**：
  - **实测**：`errors.log` TypeError=**21**、`agent.log`=**21**；`set_active_agent=set`=**46** 而 `=clear`=**0** → 全局 `_active_agents` **只增不减**。
  - **精确后果（修正原复盘）**：`agents.clear()` 在 TypeError **之前**执行 → **agent 销毁正常**；残留的是全局表里 **21 条对已死 agent 的引用**。后续 `request_stop` pop 到该引用 → `kill_agent_subprocess` 因 `returncode is not None` 返回 False。**不阻断断连清理主流程**。
  - 另需澄清（首轮误判）：`unregister_ws_connection(websocket)` 在 finally **更早**执行 → **`_ws_connections` 不泄漏**，仅 `_active_agents` 泄漏。
  - **用户可感知性**：现网（间接：日志噪声 + stop 命中死引用 → 偶发"停止无效"）。
- **修复方案**：
  - **最小切口**：`ws.py:917` → `clear_active_agent()`（`models_router.py:121` **已有现成函数**）或 `set_active_agent(sid, None)`。**1 行**。
  - **同时**：给 `set_active_agent` 的 `agent` 加默认值 `= None`（防御性，避免同类误用）。
  - **SessionRuntime 路径**：该函数整体废弃，由 `runtime.release()` 承担。
- **修复风险**：⚠️ `clear_active_agent()` 会 **kill 所有** agent（不是清全部引用）→ 在 finally 里调用是**正确的**（连接断了本连接所有 agent 都该死），但**不能**在单会话清理处误用。
- **验证方式**：重启服务 → 开/关窗口 3 次 → `errors.log` 无新增 TypeError；`grep -c "set_active_agent=clear" agent.log` **> 0** 且与 `=set` 数量近似。
- **优先级/工作量**：**P0 / S**（0.5h）

### F-4 闭包 late-binding（`_sid` / `_session_warnings`）

- **根因**：`ws.py:830` `_sid = new_session_id  # capture for nonlocal` + `ws.py:832` `async def _run_stream():`（**无参**）；`ws.py:461` `_session_warnings.pop(new_session_id, None)` 使用**外层循环变量**而非签名参数 `session_id`。架构文档 §6.3.2（第 295 行）**明确要求** `_run_stream(session_id)` 显式传参。
- **影响面**：
  - 多会话/多窗口并行时，A 流会**取走 B 会话的 warning**（串扰）或**丢失 A 自己的 warning**。
  - `_sid` 同理：`_run_stream` 内部若在循环变量推进后被调度，会用**错误的 session_id** 写 token/广播。
  - **用户可感知性**：**潜在**（需并行才会显现；单窗口单会话不触发）。
- **修复方案**：
  - **最小切口**：`async def _run_stream(session_id: str):` + `asyncio.create_task(_run_stream(new_session_id))`；把 461 行改为参数 `session_id`；删除 `_sid`。**约 4 行**。
  - **SessionRuntime 路径**：`runtime.run()` 自带 `self.session_id`，闭包问题**结构性消失**。
- **修复风险**：⚠️ 低。唯一风险是 `_run_stream` 体内其他 `new_session_id` 引用未同步替换 → **必须全函数 grep `new_session_id` 逐一判定**（应替换为参数）。
- **验证方式**：两窗口各跑一个会话并发 → 检查各自日志中的 `session=` 归属正确；`grep "warning" agent.log` 无跨会话串扰。
- **优先级/工作量**：**P0 / S**（0.5h，但需仔细全函数核查）

### F-5 Token `model` 列全空

- **根因**：`ws.py:387` `model=getattr(sdk_msg, "model", "") or ""`，但 **SDK 的 `ResultMessage` 根本没有 `model` 字段**（**源码级定案**：字段为 subtype/duration_ms/duration_api_ms/is_error/num_turns/session_id/stop_reason/total_cost_usd/usage/result/structured_output/**model_usage**/permission_denials/deferred_tool_use/errors/api_error_status/uuid/terminal_reason）。`getattr` 的默认值把"字段不存在"**静默吞成空串**。
- **影响面**：**实测** `token_usage.model` 非空 = **0 / 251 行** → 前端无法按模型区分消耗；多模型路由场景下统计**无法归属**。**现网、用户可见**。
- **修复方案**：
  - **最小切口**（`ws.py:378-388`）：
    ```python
    mu = getattr(sdk_msg, "model_usage", None) or {}
    model = next(iter(mu), "")            # key 即模型 id
    # 或取 canonicalModel：next((v.get("canonicalModel") for v in mu.values() if v.get("canonicalModel")), "")
    ```
    并对 `usage` 字段名做一次**防御性归一**。
  - **建议同时**：把 `getattr(...)` 的静默默认值改为**显式告警**（`if not model: logger.warning("no model in ResultMessage usage=%s", list(u))`）——**一次告警胜过一次猜测**（这正是 C-1 那类误判的根源）。
  - **SessionRuntime 路径**：不适用（同函数内改动）。
- **修复风险**：⚠️ `model_usage` 可能为空 dict（无 usage 的 ResultMessage）→ 需保留空串分支，**不可**让它抛异常打断 `_drain_stream`。
- **验证方式**：跑一轮 prompt → `SELECT DISTINCT model FROM token_usage` 应出现真实模型 id；回归 `SELECT COUNT(*) FROM token_usage` 不减少。
- **优先级/工作量**：**P1 / S**（0.5h）

### F-6 Token 时区 + 全局口径未标注

- **根因**（两处独立）：
  1. `session_manager.py:450-463` daily/weekly/monthly 用 `datetime('now','-1 day')` 等 **UTC 日界**（本机 tz=+8 → **本地 08:00 换日**）。
  2. 同段 SQL **无 `session_id` 过滤**（对照 422-448 的 per-session 分支**有**过滤）。
- **影响面**：**实测** 本地 00:39 ↔ sqlite 16:39（差 8h）。前端 `ContextIndicator.tsx:29-36` tooltip **同列**展示"本会话"（过滤）与"今日/本周/本月"（**不过滤**），**未标注口径差异** → 用户切会话时发现"今日"数字不变，**误判统计失效**。**现网、用户可见**。
- **修复方案**：
  - **最小切口**：
    - (a) SQL 改用 `datetime('now','localtime','-1 day')`（或由 Python 传入本地日界 ISO 字符串，**更稳**，避免 SQLite 时区依赖宿主环境变量）。
    - (b) 前端 `ContextIndicator.tsx` 给全局值**加标签**：`今日（全部会话）`；或后端补 `session_id` 过滤参数 `scope=session|all`。
  - **判定（关键）**：**仅改 (a) 不足以消除误读**——"数字不随会话变"的困惑来自 (b) 的**口径未标注**。**两项都要做**。
- **修复风险**：⚠️ 改日界后**历史数据的既有归档不变**（只影响新查询边界），但用户会看到"今日数字突变" → 需在 release note 说明。
- **验证方式**：设宿主时区为 UTC+8 → 本地 23:30 与 00:30 各查一次 → 日界应落在**本地 00:00**；UI tooltip 文案含"全部会话"。
- **优先级/工作量**：**P1 / S**（0.5 天含前端 + 重 build）

### F-7 部署偏斜（安装版 = HEAD，缺 B.1/C-1/C-2/C-3 与 `get_presets` 修复）

- **根因**（**本轮新发现，原文档与首轮均未列**）：**构建-提交-部署三者脱钩**。安装版（2026-10-12 16:17 打包）后端 **== HEAD**，工作区里 B.1 / C-1 / C-2 / C-3 与 `get_presets` 覆盖修复**未提交、未打包**。
- **定案证据（1:1 指纹）**：生产 traceback `set_active_agent(None)` 在**第 861 行**；`git show HEAD:ws.py` = 863 行、该语句**恰在 861 行** ✅。且 HEAD **无** `_cred_sig` / `broadcast_ws_json` / `"status"` 帧 / `_ws_connections` / `register_ws_connection` / `delete_session_disk`，HEAD 版 `get_presets`（340-343 行）回退分支**无条件 `write_text`**。
- **影响面（严重，逐条现网）**：
  1. 🔴 **用户报告的"每次启动 `providerPresets.json` 被覆盖"在生产仍复现**（修复只在工作区）。
  2. 🔴 **部署偏斜**：安装版**前端却是新版**（`_internal/frontend/assets/index-*.js` 含 `sessionRunning`=5、`"status"`=1、`session_title`=1）→ 前端在等一个**部署版后端从不发送的 `status` 帧** ⇒ `sessionRunning[sid]` **永远不为 `true`** ⇒ `SessionItem` 的"运行中脉冲点"**在生产是死代码**；`session_title` 广播亦**从不触发**。
  3. 删除会话**不清 `.claude/projects/*.jsonl`**（HEAD 无 `delete_session_disk`）→ 删了会话，磁盘上下文还在。
- **修复方案**：
  - **最小切口**：**按既有 Green Package 流程重打包并覆盖安装**（`build_tauri.bat` → `build.py --clean` → `package_green.py`，见项目记忆 `green-package-rebuild-pipeline`）。**这是 P0，因为不做它，上面所有其他修复都不可能在用户机上生效。**
  - **流程加固（防复发）**：
    - CI/发布脚本加**一致性断言**：打包前 `git status --porcelain your_agent/ desktop/src/` 必须为空（或显式标记 `--allow-dirty`）。
    - 后端启动日志**打印源码指纹**（`ws.py` 行数 + `git rev-parse --short HEAD`），前端 `build` 产物写入 `version.json`；二者不一致时 UI 明确告警。**本次事故正是因为两端各自演进、无人比对**。
- **修复风险**：⚠️ 重打包会把**工作区所有未提交改动**一起带上线（含本方案尚未实施的项）→ **建议：先提交/评审工作区增量，再打包**，否则会把"已知未修"一起发布。
- **验证方式**：
  1. 安装后启动 → `presets/providerPresets.json` 保持用户编辑内容（改一行 → 重启 → 验证未被覆盖）。
  2. `logs/errors.log` 无 TypeError；`agent.log` 出现 `set_active_agent=clear`。
  3. SessionItem 运行中**脉冲点可见**（验证 `status` 帧已通）。
  4. 删会话后 `.claude/projects/<id>.jsonl` 消失。
- **优先级/工作量**：**P0 / S**（打包 0.5 天，前提是工作区增量已定稿）

---

## 3. 稳定性（竞态 / 泄漏 / 超时）

### S-3 `__all__` 全局 stop 只停一个流

- **根因**：`models_router.py:115-118` `is_stop_requested` 用 **`_stop_flags.pop("__all__")`（消费式）** → **第一个轮询到的流独吞**；而 `request_stop("__all__")`（`models_router.py:94`）先 `_active_agents.pop("__all__")` → **None** → **不 kill 任何 agent**（阻塞中的 SDK 调用停不下来）。
- **影响面**：多会话并行时点"全部停止" → **只有一个会话停**；且**没有子进程被真正 kill**（只能等 SDK 自然返回）。**潜在→现网**（并行时必现）。
- **修复方案**：
  - **最小切口**：`is_stop_requested` 改为**非消费式读** `_stop_flags.get("__all__", False) or _stop_flags.pop(session_id, False)`，由 `clear_stop_flag(session_id)`（每 prompt 开头调用）负责清理；`request_stop("__all__")` 改为**遍历 `_active_agents.items()` 全部 kill**。
  - **SessionRuntime 路径**：`runtime.stop()` 只操作**自己的** agent + 自己的 stop 标志；"全部停止"由 registry 遍历。
- **修复风险**：⚠️ 非消费式读会让 `__all__` 标志**长期驻留** → 若清理时机不当，**下一个 prompt 一起步就被判为 stop**（这正是 `clear_stop_flag` docstring 描述的"request 2 produces no response"病症）→ **必须确认 `clear_stop_flag` 在每个 prompt 入口都被调用**（现有代码在 ws.py 主循环 prompt 分支已有）。
- **验证方式**：开两个会话同时跑 → REST `POST /stop {}` → **两个都停**且日志出现 2 条 `subprocess killed`；随后发新 prompt **能正常开始**（回归 stale flag）。
- **优先级/工作量**：**P1 / S**（0.5 天）

### S-5 `request_stop` 一次性 pop + 跨连接 kill 越权

- **根因**：`models_router.py:94` `_active_agents.pop(session_id, None)`（**一次性消费**）；`_active_agents` 是**进程级全局**，而 `agents` 是**连接级闭包** → 二者不对齐。且 `kill_agent_subprocess` 依赖 `process.returncode is None` 判定存活 → kill 后 `returncode` 未即时更新时**复用死 agent**（`ws.py:71-85` 注释自认此症状）。
- **影响面**：
  1. 同会话**第二次 stop 不再 kill 新 agent**（pop 后表里已空）。
  2. 🔴 **越权**：REST `/stop`（`models_router.py:251-260`）按 `session_id` 操作**全局表** → 窗口 A 可 kill **窗口 B** 正在跑的 agent。前端 `handleStop` 同时发 WS + REST 两条通道，**进一步放大**。
  3. 死引用让"停止无效"偶发。
- **修复方案**：
  - **最小切口**：
    - `request_stop` 改 `_active_agents.get(...)`（**不 pop**），清理交给 `clear_active_agent()` / agent 正常结束时。
    - `kill_agent_subprocess` 的存活判定加 **`process.poll()`** 或 try/except 包裹，避免复用死 agent。
    - REST `/stop` **加 owner 校验**（body 带 `conn_id`，或干脆**下线 REST stop**，只保留 WS 通道）。
  - **SessionRuntime 路径**：`runtime.agent` 唯一 owner = `runtime.owner_conn`；`stop(conn_id)` 校验 owner，**非 owner 拒绝**。
- **修复风险**：⚠️ 去掉 pop 后，`_active_agents` 需要**明确的清理时机**，否则回到 F-3 的"只增不减"。**F-3 与 S-5 必须同 PR 修**（F-3 提供 clear，S-5 取消 pop）。
- **验证方式**：同会话连点两次 stop → 第二次仍能 kill（日志 2 条 `subprocess killed`）；双窗口 → A 点 stop，B 的 agent **不受影响**。
- **优先级/工作量**：**P1 / M**（1 天，含前端 stop 单通道化）

### S-7 `agent.stream()` 300s idle 静默截断

- **根因**：`core/agent.py:132-133` `except TimeoutError: return` —— **无 error 帧、无日志、无告警**，调用方**无法区分"正常结束"与"超时截断"**。
- **影响面**：**实测**日志中 3 次 ask_user 超时**各恰 300s**，与 `asyncio.wait_for(..., timeout=300)` 一致；agent 侧同源 300s 静默返回会让**长时间无输出的任务（大文件构建、长 tool 链）被无声腰斩**，用户看到"回答突然没了"，且**前端 state 收到的是正常 done**。
- **修复方案**：
  - **最小切口**：`except TimeoutError:` 分支**至少**：`logger.warning("stream idle timeout after %ss session=%s", ...)` + `yield {"type":"error", "reason":"idle_timeout", "session_id":...}`（或抛出让 `_drain_stream` 转成 error 帧）。
  - **建议**：超时值**可配置**（`AgentConfig.stream_idle_timeout`），并把 300s 提到 **600-900s**（长 tool 链场景 300s 偏紧）。
  - **SessionRuntime 路径**：超时事件进 `runtime` 的事件流，统一广播。
- **修复风险**：⚠️ 新增 `error` 帧 → **前端必须处理**（`InputArea.tsx:21-130`，否则会走到"未知帧"静默分支——正是 F-1 的病理）。**必须同 PR 加前端分支。**
- **验证方式**：临时把超时调到 5s，发一个长任务 → 前端出现明确错误提示（而非静默结束），日志有 `idle timeout` 记录。
- **优先级/工作量**：**P1 / S**（0.5 天含前端）

### S-1 跨窗口同会话并发无保护（乙类 · 需产品语义）

- **根因**：会话身份在**四个作用域**间只有字符串级软关联——SQLite（全局）/ 连接闭包 `agents`·`_streaming_sessions`（每连接）/ 全局 `_active_agents`·`_stop_flags`（进程）/ SDK 子进程（每 agent）——**无 owner、无一致性协议、无并发原语**（service 层 `asyncio.Lock` 计数 = **0**，仅 `stt.py:58` 有一处与会话无关的锁）。
- **影响面（可达性已定案）**：**真实可达**。
  - 前端**无任何**会话占用/互斥守卫（`desktop/src` 全量检索 `inUse|occupied|busy|占用` → 仅命中 LicenseGate 的提交按钮，与会话无关）。
  - 两窗口各自 `config.resume` 到**同一 `resume_uuid`**（全库共享，`session_manager.py:100-116`）→ 单进程内并发追加**同一 jsonl**。
  - 触发条件 = VSCode 扩展 + 桌面端同时打开同一会话发消息（**工程本身就支持三端并存**）。
  - `workers=1`（`sidecar_entry.py:43`）**不能排除**——每连接一个 `ws_chat` 实例，连接级隔离缺失依然成立。
  - **DB 现状**：dup `resume_uuid`=**[]**、dup `(session,seq)`=**[]** → **洞开着、尚未触发**（用户尚未双窗口并发同会话）。
- **修复方案**：
  - **最小切口（先定语义，再上守卫）**：
    - **产品决策必须先做**：同会话并发要 **(A) 互斥**（第二个窗口只读/提示"此会话正在别处运行"）还是 **(B) 共享**（两窗口看同一流）？
    - **建议 (A)**（与"单 SDK 游标"的现实一致，改动最小）：`SessionRuntimeRegistry.acquire(sid, conn_id)` 用 `asyncio.Lock` + `owner_conn` 字段；已被占用则回 `{"type":"session_busy","owner":"ch-xxxx"}`，前端禁输入并提示。
  - **体系化（SessionRuntime）**：见 §R——`runtime.lock` 串行化所有写、`runtime.owner_conn` 唯一占用者、`runtime.subscribers` 支持 (B) 的只读订阅。
- **前端改动面**：`chatSlice.ts` 增 `sessionOccupied: Record<string,string>`；`InputArea.tsx` 在占用时禁用发送并显示横幅；`SessionItem.tsx` 显示占用标记。
- **修复风险**：⚠️ **最大风险是产品语义**：若选 (A)，用户"我想在两台设备上同时看"的诉求会被拒 → **建议 (A) 运行 + (B) 只读订阅**的组合；⚠️ 占用状态的**释放时机**必须覆盖崩溃/断网（依赖 WS 断连事件 + 心跳超时），否则会出现"僵尸占用"。
- **验证方式**：
  1. 双窗口同会话并发发消息 → (A) 第二窗口被拒并有明确提示；DB 中 `messages` **无重复 seq**、jsonl **无交错损坏**。
  2. 窗口 A 强杀 → B 能在 **N 秒内**拿到占用权（验证释放路径）。
- **优先级/工作量**：**P1 / L**（3-5 天，含产品决策 + 前后端 + 释放语义）

### S-6 双通道 stop 目标不一致

- **根因**：前端 `InputArea.tsx:498-510` `handleStop` **同时**发 WS `{type:'stop'}`（后端语义 = 停"本连接**最后活跃**会话"，`ws.py:890-892` HEAD:834）**与** REST `POST /stop`（前端传 `streamingSessionId || activeSessionId`）；两条通道**各自解析目标**，多会话并行时可指向**不同会话**。
- **影响面**：用户点一次停止 → **停错会话**（或停两个）。**潜在→现网**（并行时）。
- **修复方案**：
  - **最小切口**：**WS 通道停用 `stop` 的隐式目标**——后端要求 `stop` 帧**必须带 `session_id`**；前端 `handleStop` **只走一条通道**（建议 WS，带 sid），删除 REST 调用（或反之，二选一，**不要双发**）。
  - **SessionRuntime 路径**：`runtime.stop(sid, conn_id)` 由 registry 统一解析，**无隐式目标**。
- **修复风险**：⚠️ 去掉 REST stop 会影响**不持有 WS 的调用方**（若有）→ 检索确认后删除；⚠️ 帧协议加必填字段 → 旧前端会发无 sid 的 stop，**需兼容一个版本**（无 sid 时回 `error: missing session_id` 而非静默）。
- **验证方式**：两会话并行 → 点其中一个的 stop → **只有它停**（另一条日志无 `subprocess killed`）。
- **优先级/工作量**：**P1 / S**（0.5 天）

### S-8 `broadcast_ws_json` 无超时；`_auto_title` 无句柄

- **根因（两项）**：
  1. `models_router.py:48-55` `await ws.send_json(data)` **逐个串行、无 timeout** → 一个 TCP 背压的慢客户端**阻塞所有窗口的广播**；该函数还在 `_run_stream` 的 `finally` 中调用（`ws.py` 尾部），会**连带拖慢 `done` 帧**。
  2. `ws.py:721-736`（HEAD:665-680）`_auto_title`：`if prior_user_count == 0: asyncio.create_task(...)` —— **任务无句柄** + **count-then-create 非原子** → 双窗口同发首条消息时**两个摘要任务竞态写同一 title**。
- **影响面**：慢客户端拖慢全局广播（潜在）；重复摘要（低概率、可感知为"标题闪变"）。
  - **澄清（首轮误判）**：`broadcast_ws_json` 的**死 socket 泄漏不存在**——`unregister_ws_connection` 在 finally 的 TypeError **之前**执行，实测 `_ws_connections` 会被清理。**仅慢客户端阻塞成立**。
- **修复方案**：
  - **最小切口**：`broadcast_ws_json` 改 `await asyncio.wait_for(ws.send_json(data), timeout=2.0)` + 超时即 `discard`（顺手解决了死连接清理）；`_auto_title` 保存句柄到 `runtime.title_task`，创建前用 `runtime.lock` 或 `setdefault` 占位保证原子。
  - **SessionRuntime 路径**：`runtime.title_task` + `runtime.subscribers`。
- **修复风险**：⚠️ 超时 discard 可能误踢**瞬时卡顿**的正常客户端（它会被前端 WS 重连机制自动重连，可接受）。
- **验证方式**：模拟慢客户端（`socket` 只读不 recv 或 `tc` 限速）→ 其他窗口的广播**不被阻塞**且延迟 < 2s。
- **优先级/工作量**：**P1 / S**（0.5 天）

### S-9 `upsert_session` 全字段覆盖无版本守卫

- **根因**：前端 `sessionSlice.ts:48-61` `renameSession` → `POST /sessions` → `models_router.py:219-225` → `session_manager.upsert_session` 的 `ON CONFLICT DO UPDATE SET title/model/workspace = excluded.*`（**HEAD 亦同**）；表已有 `updated_at` 却**未做乐观校验**。
- **影响面**：双窗口下**后写者用陈旧本地副本覆盖新值**（改名被吞、模型选择回退）；`session_title` 广播回环（C-1）也走此路径 → **回环自身可能覆盖**。
- **修复方案**：
  - **最小切口**：`upsert_session` 加 `expected_updated_at`（或单调 `version` 整数）乐观锁 → 不匹配回 **409**，前端重取后重试。**或**更简：`renameSession` 只 PATCH `title` 单字段，不走全字段 upsert。
  - **SessionRuntime 路径**：写路径统一进 `runtime.lock`，串行化。
- **修复风险**：⚠️ 加 409 需前端处理冲突重试逻辑（否则改名失败无反馈）；⚠️ 改 PATCH 单字段需后端新增路由 + 前端改造。
- **验证方式**：双窗口同时改同一会话标题 → 至少一方收到冲突提示，**最终值可解释**（不再静默丢失）。
- **优先级/工作量**：**P2 / S**（0.5 天）

### S-2 `messages.seq` 读-改-写竞态

- **根因**：`session_manager.py:180-192` `SELECT MAX(seq)+1` → **多个 await 让出点** → `INSERT`；`idx_messages_session`（`session_manager.py:41`）是**普通索引非 UNIQUE** → 重复 seq **可静默落库无报错**。aiosqlite 单连接 worker 只串行化 **SQL 执行**，**不消除应用层读-改-写竞态**。
- **影响面**：**可达但需 S-1 作前提**（单窗口不可达）。现状 dup `(session,seq)`=`[]` → **未触发**。后果：消息**乱序**（前端按 seq 渲染）。
- **修复方案**：
  - **最小切口（推荐，5 分钟）**：`CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_session_seq ON messages(session_id, seq)` → 让竞态**以异常暴露**而非静默损坏；配合 INSERT 重试（捕获 IntegrityError → 重算 seq）。
  - **更优**：改为 `INSERT ... SELECT COALESCE(MAX(seq),0)+1 FROM messages WHERE session_id=?` **单语句原子**；或直接放弃 seq，按 `created_at, rowid` 排序。
  - **SessionRuntime 路径**：`runtime.lock` 包住整个写路径。
- **修复风险**：⚠️ 加 UNIQUE 索引时**若存量已有重复 seq，建索引会失败** → 需先跑迁移去重（**先查 dup 再建索引**，本机现状 = 空，可安全建）。
- **验证方式**：双窗口并发发消息 → 无 IntegrityError、seq 连续唯一。
- **优先级/工作量**：**P2 / S**（0.5 天）

### S-4 `clear_stop_flag` 清 `__all__` 竞态

- **根因**：`models_router.py:145-146` `clear_stop_flag(sid)` **同时** `_stop_flags.pop("__all__")` —— 任何**一个**会话开新 prompt 都会**清掉广播 stop**，使"全部停止"对**其他仍在跑的流**失效。
- **影响面**：用户点"全部停止" → 恰有一会话开了新 prompt → **其余会话的停止被吞**。低概率、可感知（"停止有时候不灵"）。
- **修复方案**：
  - **最小切口**：`clear_stop_flag` **只清自己的 sid**；`__all__` 的清理改由 `request_stop("__all__")` 的消费者或超时清理负责。
  - **SessionRuntime 路径**：stop 状态**内聚在 runtime**，无全局广播标志。
- **修复风险**：⚠️ 与 S-3 联动——若 S-3 把 `is_stop_requested` 改成非消费式读，则 `__all__` 的**清理时机**必须重新设计，**S-3/S-4 必须同 PR 修**。
- **验证方式**：会话 A 跑长任务 + 会话 B 发新 prompt + 点全部停止 → A **仍被停**。
- **优先级/工作量**：**P2 / S**（0.5 天，与 S-3 合并）

### S-10 token 按 `ResultMessage` 写放大（潜在）

- **根因**：`ws.py:378-388` 对流内**每个** `ResultMessage` 写一行 `token_usage`；`agent.py:139-153` 的 `pending_subagents` 启发式证明**多 ResultMessage 可出现**（Task +1 / ToolResultBlock −1）。
- **影响面（本轮修正，重要）**：**机制真实存在，但无生产实证**。
  - **实测否证原推断**：`token_usage` 全表 **209 个"本会话内相邻行间隔"**——中位数 **535 s**、最小 **9 s**、**`≤3s` 的行数 = 0**、**同秒多行组数 = 0**；16 个全 0 行与相邻行的 `Δt_prev` 从 **29 s 到 1,536,223 s**（17.7 天）→ **无任何一对处在同一回合**。
  - ⇒ **"16 全 0 行 = 中间 ResultMessage 痕迹"被否证**；生产事实是 **一个用户回合 = 一行**。
  - 16 个全 0 行的**更可能成因（推断，中）**：被打断/中止的回合（与 DB 中 13 次"打断"、22 次 `subprocess killed` 同源）。
- **修复方案**：**降级为观察项**。若未来观测到密集多行，再按"回合聚合"改（`_drain_stream` 内累积 usage，回合结束时**一次**写入）。
- **修复风险**：⚠️ 现在改聚合 = **无实证驱动的重构**，风险大于收益。
- **验证方式**：加一条**监控断言**——同会话内 `created_at` 间隔 < 3s 的行数应恒为 0；若出现即触发本项。
- **优先级/工作量**：**P2 / S（暂不实施，仅加监控）**

### S-11 `status` 广播串台

- **根因**：`ws.py:866-869` `running:false` 广播**不带 conn 归属** → 两连接同流一会话时，**先结束者的 `running:false` 会抹掉仍在运行者的灯**（S-1 的派生）。
- **影响面**：双窗口同会话时**状态灯错误**。**潜在**（且生产因 F-7 部署偏斜**根本不发 status 帧**，此项被 F-7 掩蔽）。
- **修复方案**：随 §R 的 `runtime.subscribers` 一并解决——状态由 **runtime 单点产生**，`running` 由 `runtime.task is not None` 推导，**不再由连接各自广播**。
- **优先级/工作量**：**P2 / S**（并入 SessionRuntime）

---

## R. SessionRuntime 覆盖度评估（prompt §6.4）

### R.1 建议形态

```python
# your_agent/service/session_runtime.py（新文件，~150 行）
@dataclass
class SessionRuntime:
    session_id: str
    lock: asyncio.Lock                      # 串行化该会话所有写路径
    agent: object | None = None             # 唯一 owner 的 SDK 客户端
    owner_conn: str | None = None           # 占用者 conn_id；None=空闲
    task: asyncio.Task | None = None        # 当前 _run_stream 句柄
    queue: asyncio.Queue | None = None      # 待处理 prompt（架构文档 §7.2 原设计）
    ask_queue: asyncio.Queue | None = None  # ask_user 回答队列（替代双读者）
    pending_ask: AskState | None = None
    stop: bool = False                      # 会话级停止标志（唯一副本）
    subscribers: set = field(default_factory=set)  # 只读订阅窗口
    title_task: asyncio.Task | None = None

class SessionRuntimeRegistry:
    _runtimes: dict[str, SessionRuntime]
    def get_or_create(sid) -> SessionRuntime
    async def acquire(sid, conn_id) -> bool      # 占用权（S-1）
    def release(sid, conn_id) -> None            # 释放 + 清执行态
    async def stop(sid, conn_id) -> None         # 仅 kill 本会话 agent（S-5/S-6）
    def snapshot(sid) -> dict                    # status 帧单一真源（S-11）
```

**替换的既有全局/闭包状态**（4 全局 + 3 闭包 → 1 容器）：

| 现状 | 位置 | 归属 |
|---|---|---|
| `_stop_flags` | `models_router.py:29` | → `runtime.stop` |
| `_active_agents` | `models_router.py:32` | → `runtime.agent` |
| `_streaming_sessions` | `ws.py:327`（闭包） | → `runtime.task is not None` |
| `_session_warnings` | `ws.py:323`（闭包） | → `runtime.warning` |
| `_prompt_queues`（死代码） | `ws.py:328` | → `runtime.queue`（**落地**） |
| `_ask_waiters`（隐含于 347 行） | `ws.py:347` | → `runtime.ask_queue` |
| `_sid`（late-binding） | `ws.py:830` | → `runtime.session_id` |

### R.2 一键关闭的缺陷（**8 项**）

| 缺陷 | 关闭机制 |
|---|---|
| **F-4** 闭包 late-binding | `runtime.session_id` 显式持有，闭包问题**结构性消失** |
| **F-1** 交互式澄清 | `runtime.ask_queue` 单一读者；`pending_ask` 保证一会话一未决 |
| **F-2** 排队变打断 | `runtime.queue` 落地架构文档 §7.2/7.3 原设计 |
| **S-1** 跨窗口并发 | `runtime.lock` + `owner_conn`（+ `subscribers` 支持只读） |
| **S-2** seq 竞态 | 写路径统一进 `runtime.lock` |
| **S-3** `__all__` stop | stop 内聚会话，"全部"由 registry 遍历 |
| **S-4** `clear_stop_flag` 竞态 | 无全局广播标志，清理内聚 |
| **S-11** status 串台 | `runtime.snapshot()` 单一真源 |

**附赠**：`F-3`（`set_active_agent` 整体废弃）、`S-5`（pop 语义消失）、`S-8` 的 `_auto_title`（`runtime.title_task`）也可顺带关闭 → **实际覆盖 11 项**。

### R.3 仍需单独修的（**6 项**，SessionRuntime **不覆盖**）

| 缺陷 | 原因 |
|---|---|
| **SEC-1 / SEC-2** | 纯 HTTP 层（路由/路径校验），与运行时状态无关 |
| **F-5** `model` 全空 | SDK 字段读取问题，函数内 1 行改动 |
| **F-6** 时区 / 全局口径 | SQL 与前端展示口径，非状态归属问题 |
| **F-7** 部署偏斜 | 构建/交付流程问题，**代码层无法自愈** |
| **S-7** 300s 静默截断 | `core/agent.py` 单点行为 + 前端需加 error 分支 |
| **S-9** upsert 覆盖 | 属 **DB 写并发**，可用 `runtime.lock` 缓解但**根治需乐观锁/单字段 PATCH** |

### R.4 新引入的风险

1. 🔴 **单点复杂度**：`registry` 自身成为**新的全局**——若其实现有 bug，影响面**大于**现在的分散缺陷。**必须配单元测试**（acquire/release/stop/崩溃释放四条路径）。
2. 🟠 **占用状态的生命周期**（**最易出错**）：WS 断连、进程崩溃、心跳超时三种释放路径都要覆盖，否则出现**僵尸占用**（比现在的"静默并发"更让用户困惑：明明没跑，却说会话被占用）。
3. 🟠 **迁移期双轨**：`ws.py` 919 行需**整体改写**（闭包字典 → runtime 调用），**回归面覆盖全帧协议**（prompt/stop/done/token_usage/session_title/status/ask_user/error）→ 建议**分片迁移**（先 F-4/F-3 最小切口，再上 runtime），**不要一次性切换**。
4. 🟡 **`runtime.queue` 的语义**：stop 时**清空队列与否**需产品决策（建议清空）；队列无限增长需上限（建议 10，超出拒绝）。
5. 🟡 **内存驻留**：`registry` 的 runtime 需在会话删除/长期空闲时回收，否则**又一处只增不减**（**别把 `_active_agents` 的病复制到 registry**）。

### R.5 结论

**SessionRuntime 是对消甲类缺陷的正确终局**（架构文档 §6.3.2/§7.2 本就如此设计，属"设计已写好、实现未照做"）。但：
- **不应作为 P0 的第一动作**——P0 的四项（**SEC-1 / SEC-2 / F-1 / F-7**）用**最小切口**当天可上线，且 **F-7（重打包）不做，任何修复都到不了用户机**。
- **建议节奏**：**P0 最小切口 → 发布验证 → P1 收口（S-3/S-5/S-6/S-7/S-8）→ P1 末段引入 SessionRuntime（关 F-1/F-2/F-4/S-1/S-2）**。

---

## 4. 丙类：不可彻底解决项（界定而非根治）

| 项 | 性质 | 界定与缓解 |
|---|---|---|
| **丙-I** SDK 生命周期 / 上下文所有权 | `InMemorySessionStore`（`agent.py:67`）+ `CLAUDE_CONFIG_DIR`（`app.py:85-87`）+ `resume_uuid` 指针（`session_manager.py:100-116`）；架构文档 §5.2（第 243 行）**自认**"重建不了 SDK 内部游标/流式断点" | **不可根治**（SDK 不暴露游标）。**缓解**：(a) 明确"resume 是**弱恢复**"并在 UI 文案声明；(b) 落盘 SDK `session_id` 与 `resume_uuid` 的**映射与时间戳**，便于故障归因；(c) `resume` 失败时**降级为新会话**而非静默卡住 |
| **丙-II** resume 实际 token 成本 | **定量代理（实测）**：`.claude/projects/` **42 个 jsonl / 27.7 MB / 平均 675 KB / 最大 3.3 MB**。resume 携带的是**累积转录**而非 APQP #10 所称的"30K 系统提示"，长会话重启重放量可达**数百 KB 级** | **不可精确量化（需打点）**。**缓解**：展示"会话上下文体积"指标；长会话提示用户"建议新开会话" |
| **丙-III** `/compact` 后计数是否扣减 | **零样本**：`agent.log` 中 `compact` 匹配数 = **0**（本环境从未触发 compaction）→ **不可定案（环境限制）** | **需产品层验证**：启用 auto-compact 后采集一次 usage 对比；或在 SDK 文档确认 `ResultMessage.usage` 是否已扣除压缩段 |

---

## 5. 总优先级路线图（按"用户日撞率 × 严重度"，安全置顶）

### Wave 0 · 立即（P0，合计 ≈ 3.5 天）—— *未做则其余全部无效*

| 序 | 项 | 工作量 | 理由 |
|---|---|---|---|
| 0 | **F-7 重新打包部署** | S | **元问题**：当前安装版 = HEAD，用户报告的 presets 覆盖在**生产仍复现**；不重打包，下面 1-4 项**用户永远看不到** |
| 1 | **SEC-1** SPA fallback 路径约束 + CORS 收敛 | S | 可读 `.env`（密钥）/ `sessions.db`（15 MB 全历史）/ **任意盘任意文件**，且 `ACAO: *` → **本机任意网页可窃取** |
| 2 | **SEC-2** `/preview` 目录约束 | S | 同族信息泄露（`.json/.py/.log` 无限） |
| 3 | **F-1** 单读者 + 主循环 `else` + 帧补 sid | M | **5/5 全失败**，最高功能撞率之一；修完顺带得到"未处理帧"探测器 |
| 4 | **F-3 / F-4** 各 1-4 行 | S | 零风险、立即可上（`clear_active_agent()` 已有；`_run_stream(sid)` 显式传参） |
| 5 | **F-2** 先上"拒绝并告知"（busy 帧） | S | **5 行消除"丢产出"**；排队版留到 Wave 2 |

### Wave 1 · 短期（P1，合计 ≈ 4 天）

| 序 | 项 | 工作量 |
|---|---|---|
| 6 | **S-3 + S-4**（同 PR：`__all__` 语义重设计） | S |
| 7 | **S-5 + S-6**（stop 单通道 + owner 校验；**必须与 F-3 同 PR**） | M |
| 8 | **S-7** 300s 超时告警 + error 帧（前端同步加分支） | S |
| 9 | **S-8** 广播超时 + `_auto_title` 原子化 | S |
| 10 | **F-5 + F-6** token 修复（`model_usage` 取值 + 本地日界 + UI 标注"全部会话"） | S |

### Wave 2 · 中期（P1 末段 / P2，合计 ≈ 5-7 天）

| 序 | 项 | 工作量 |
|---|---|---|
| 11 | **SessionRuntime 引入**（分片迁移：先 registry 骨架 + F-4/F-3 切换，再迁 queue/ask/subscribers） | L |
| 12 | **S-1** 产品语义定案（互斥 A + 只读订阅 B）+ 占用释放三路径 | L |
| 13 | **F-2 排队版**（`runtime.queue` 落地架构文档原设计） | M |
| 14 | **S-2** UNIQUE 索引 + 原子 INSERT（建索引前先查 dup） | S |
| 15 | **S-9** 乐观锁或单字段 PATCH | S |
| 16 | **S-11** status 单一真源（随 runtime） | S |
| 17 | **丙-I/II/III** 缓解项（弱恢复声明 / 上下文体积指标 / compact 采样） | M |

### Wave 3 · 观察项（不实施）

| 序 | 项 | 动作 |
|---|---|---|
| 18 | **S-10** token 写放大 | **仅加监控断言**（同会话 `created_at` 间隔 <3s 的行数应恒为 0），出现密集多行再改聚合 |

### 跨 Wave 的流程加固（防 F-7 复发）

| 项 | 动作 |
|---|---|
| 打包前一致性断言 | `git status --porcelain your_agent/ desktop/src/` 必须为空，或有显式 `--allow-dirty` |
| 版本可观测 | 后端启动日志打印 `ws.py 行数 + git rev-parse --short HEAD`；前端 build 产出 `version.json`；两端不一致时 **UI 告警** |
| 前端产物同步 | `desktop/src/**` 改动后 **必须 `npm run build`** 且产物进安装包（本次偏斜的直接成因） |

---

## 6. 自检（对照 prompt §6 全局要求）

- [x] 覆盖三组：功能完整性（F-1…F-7）/ 稳定性（S-1…S-11）/ 安全性（SEC-1、SEC-2）
- [x] 方案可执行：均给出**文件 + 函数 + 关键代码方向**（含伪代码片段），未停留在"建议引入锁"
- [x] 前端改动面已标注（F-1 / F-2 / F-6 / S-1 / S-6 / S-7 / S-9 / S-11 各自列出对应 `.tsx`/`.ts` 与 **重 build 要求**）
- [x] SessionRuntime 覆盖度评估完成：**关闭 11 项 / 遗留 6 项 / 新风险 5 类**（§R）
- [x] 总优先级路线图按"用户日撞率 × 严重度"排序，**安全项置顶**（§5 Wave 0 序 1-2）
- [x] 每项含 **修复风险 + 验证方式 + 优先级/工作量**
- [x] 未改动任何源码/数据/服务状态（本轮为设计态，纯只读）