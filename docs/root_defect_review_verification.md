# AgentGrap 复盘核查报告（供再自查）

> 生成：2026-10-25 | 对象：`docs/root_defect_review.md` 的独立复核 | 核查方式：源码直读（Python io.open 明文通道）+ 安装目录日志/DB 实测 + 本地 HTTP 实测
> 结论概览：7 条主张 **6 条完全属实、1 条（§3.3）事实属实且根因置信度上调**；日志/DB 实测数据逐项精确命中；**另发现 2 个高危安全漏洞与 6 个中低危 bug（原文档未覆盖）**。

---

## 0. 核查环境（与 §0 复核环境警告的差异）

| 项 | 原文档声称 | 实测 |
|---|---|---|
| Read 工具读工作区 `.py` | ✅ 明文 | ❌ **报 binary 失败**（密文）。明文通道仅 Python `io.open(..., encoding='utf-8')` 可用 |
| 新写入文件 | 未声明 | ⚠️ **任何新写入文件（含 .txt）均被透明加密驱动加密**；`git` 不在 PATH，无法用 git 明文通道 |
| `logs/*.log`、`sessions.db`、`.md` | 明文 | ✅ 确认明文（Select-String / sqlite3 可用） |
| 行号基准 | 源码 | ⚠️ **安装版（AgentGrap.exe，2026-10-12 打包）与源码 ws.py 有 ~56 行偏移**（traceback 显示安装版 `set_active_agent(None)` 在 861 行，源码在 917 行）。主张均不依赖行号成立 |

---

## 1. 七条截面逐条核查

### 1.1 `set_active_agent(None)` TypeError → 全局注册表只增不减 —— ✅ 完全属实（置信度：高）

- **签名**：`models_router.py:58` `def set_active_agent(session_id: str, agent: object | None) -> None`，两参数均无默认值。
- **调用点**：`ws.py:795` `set_active_agent(new_session_id, current_agent)`（2 参 ✓）；`ws.py:917` `set_active_agent(None)`（1 参 → `None` 绑到 `session_id`，缺 `agent` → TypeError）。
- **无上层捕获**：完整 traceback（agent.log 17:42:03）：
  ```
  File "your_agent\service\ws.py", line 861, in ws_chat
  TypeError: set_active_agent() missing 1 required positional argument: 'agent'
  ```
  冒泡至 uvicorn，记为 "Exception in ASGI application"。**没有被任何 try/except 吞掉**（回答原文档 §7 问题 1）。
- **日志实测**：errors.log=21、agent.log=21、`set_active_agent=set`=46、`set_active_agent=clear`=**0**。逐项命中。
- **后果修正（比原文档更精确）**：`agents.clear()` 在 TypeError 之前执行，**agent 销毁正常**；残留的是全局 `_active_agents` 中对已销毁 agent 的引用（21 条）。后续 `request_stop` pop 到该引用时 `kill_agent_subprocess` 因 `returncode is not None` 返回 False → fallback `disconnect()` 被吞。注册表泄漏确定，但**不阻断断连清理主流程**。

### 1.2 闭包 late-binding 未修 —— ✅ 完全属实（置信度：高）

- `ws.py:830` `_sid = new_session_id  # capture for nonlocal`；`ws.py:832` `async def _run_stream():` **无参**。
- `ws.py:461` `stored_warning = _session_warnings.pop(new_session_id, None)` 使用**外层变量**而非同行签名参数 `session_id`。
- 架构文档 `agentgrap_session_architecture.md` §6.3.2（第 295 行）明确要求"显式把 session_id 作为参数传入 `_run_stream(session_id)`，消除任何 nonlocal 隐式依赖"。**设计-实现断层成立**。
- **补充后果（原文档未展开）**：461 行的外层变量在多会话并行窗口内会把**另一会话**的 context-pressure warning 串到本会话，或使本会话 warning 丢失（见 §3 补漏 D）。

### 1.3 双并发读者，交互式澄清 0/5 从未成功 —— ✅ 事实属实；根因置信度：中高 → **高**

- `ws.py:543` `async for raw in websocket.iter_json()`（主循环）与 `ws.py:347` `await websocket.receive_json()`（ask_user 等待者）并存。
- 主循环仅 `prompt` / `stop` 两分支，**无 else、无日志**（ws.py:546-891）——`ask_user_response` 无论被谁拿到都无处理路径。
- 前端单一 WebSocket（`useWebSocket.ts` 单实例 `new WebSocket` + wsRef 复用），`ask_user_response` 确认从同一 socket 发出（`InputArea.tsx:512-516`）。
- **日志实测**：ASK_USER sent=5、response=**0**、timed out=3（19:02:11→19:07:11、10:15:44→10:20:44、17:28:02→17:33:03，各恰 300s）、stop=1（20:08:03→20:09:44，间隔 101s）、unexpected type=0。逐项命中。
- **原文档遗漏**：第 1 个 ASK_USER（18:54:22）**无结局日志**——19:03:22 Backend started（服务重启），等待协程随进程消失。"5 发"应补注此语境。
- **根因定案依据**：主循环常驻 `iter_json` 先注册先得（ASGI receive 竞争），等待者 1s 轮询几乎抢不到消息；且主循环无 else 分支使消息必然静默丢弃。代码级证据链完整，无需插桩即可定案"功能完全不可用"。

### 1.4 排队变打断，`_prompt_queues` 死代码，13 次丢产出 —— ✅ 完全属实（置信度：高）

- `_prompt_queues` 全文件仅 `ws.py:328` 定义一处，**零使用**（死代码）。
- `ws.py:818-820`：`if new_session_id in _streaming_sessions: request_stop(new_session_id)` → 打断而非排队。
- 架构文档 §7.2/7.3（第 335-360 行）明确 `_prompt_queues.setdefault(sid, []).append(msg)` + 串行消费。断层成立。
- **日志实测**：`new prompt while streaming`=13；`Unexpected stream error`=1（20:09:44，traceback 至 `agent.py:127 wait_for`，"Command failed with exit code 1"）——stop kill 子进程后 SDK 抛错的典型路径。逐项命中。

### 1.5 跨窗口同会话并发无保护 —— ✅ 属实（代码级高；无生产实例）

- `agents`/`_streaming_sessions` 在 `ws_chat` 内声明（ws.py:318/327，每连接一份）；`resume_uuid` 全库共享（session_manager.py:100-116）。
- **workers=1 不能排除**（回答原文档 §7 问题 3）：每个 WebSocket 连接一个 `ws_chat` 实例 → 多窗口各自独立 `agents` dict，各自 `config.resume` 到同一 UUID → 单进程内并发追加同一 jsonl 依然成立。`sidecar_entry.py:43` `workers=1` 只保证单进程，不消除连接级实例隔离缺失。
- **DB 实测**：dup resume_uuid=[]、dup (session,seq)=[]（49 sessions / 11068 messages）→ 确认"洞开着未触发"。

### 1.6 Token 三处失真 + 8h 时区错位 —— ✅ 基本属实（cache_write 置信度上调）

- **DB 实测（逐项命中）**：token_usage 行数=251、model 非空=**0**、cache_write>0=**0**、cache_read>0=**218**、全 0 行=**16**、本地 01:56 vs sqlite(UTC) 17:56（差 8h）。
- **model 全空**：`ws.py:387` `getattr(sdk_msg, "model", "")` → DB 全空，实证 SDK ResultMessage 无 model 字段。确定性缺陷。
- **cache_write**：`cache_read 非 0（218 行）而 cache_write 恒 0` 的不对称本身即强证据——SDK usage 字典无 `cache_creation_input_tokens` 键或键名不同。**置信度：中 → 中高**（缺一次 `usage.keys()` 打印定案）。
- **时区/全局口径**：`created_at` 用 `datetime('now')`（UTC）；`session_manager.py:451-459` daily/weekly/monthly 按 UTC 且**无 session_id 过滤**。属实。
- **冗余行机制**：`ws.py:378-388` 对流内每个 ResultMessage 写一行。属实。"子代理非零 usage 重复累计"维持**未验证**（DB 无法区分中间 ResultMessage）。

### 1.7 `messages.seq` 读-改-写竞态 —— ✅ 属实（代码级高；无生产实例）

- `session_manager.py:180-192`：`SELECT MAX(seq)+1` → await（execute/fetchone 多个让出点）→ INSERT。
- **补充**：`idx_messages_session` 是**普通索引非 UNIQUE**（session_manager.py:41）→ 重复 seq 可静默落库无报错。
- aiosqlite 单连接 worker 只串行化 SQL 执行，**不消除应用层读-改-写竞态**（A 的 SELECT 与 INSERT 之间 B 的 SELECT 可插入）。竞态真实可达。

---

## 2. 三档归类与丙类判定

| 项 | 判定 |
|---|---|
| 甲（3.1/3.2/3.3/3.4/3.6/3.7） | ✅ 成立。共享"会话身份在错误作用域被翻译"形状；`_prompt_queues` 为设计-实现断层化石（架构文档 §7.2/7.3 与 ws.py:818 对照）。修法已在架构文档写好、代码未照做——属实 |
| 乙（3.5） | ✅ 成立。"两窗口同会话"语义未定义，代码默认选了"静默并发"。workers=1 不改变此结论 |
| 丙-I | ✅ 属实：`InMemorySessionStore`（agent.py:67）、`CLAUDE_CONFIG_DIR`（app.py:85-87、config.py:145）、resume_uuid 指针（session_manager.py:100-116）；架构文档 §5.2（第 243 行）自认"重建不了 SDK 内部游标/流式断点" |
| 丙-II | ✅ 属实：preset claude_code（registry.py:158 system_prompt、349 tools）确认；resume 实际 token 成本**未实测**（维持不确定项） |
| 丙-III | ✅ 属实：`receive_messages()`（agent.py:122）；`/compact` 是否扣减**未实测**（维持不确定项） |

---

## 3. 原文档 §7 待攻击问题（答复）

1. **§3.1 无上层 try/except** → 确认无，TypeError 冒泡到 uvicorn。
2. **Starlette 并发 receive 语义** → "主循环独吞"解释成立度**高**（常驻 receive 先注册先得 + 无 else 分支），可从"未插桩证实"定案为"代码级证据链完整"。
3. **workers=1 是否排除 §3.5/3.7** → **不能**（见 1.5/1.7）。
4. **根因定性** → "作用域错位"准确，无需更换；精确表述补充："会话身份在 SQLite/连接闭包/全局注册表/SDK 四作用域间只有字符串级软关联，无 owner、无一致性协议、无并发原语"。
5. **补漏截面** → 见 §4（新增）。

---

## 4. 新发现（原文档未覆盖）

| 级别 | 问题 | 证据（实测） | 根因位置 |
|---|---|---|---|
| 🔴 严重-安全 | **SPA fallback 任意文件读取**：`GET /../../.env`、`/%2e%2e/%2e%2e/.env`、`/..%2f..%2f.env` → **实测 200 返回 .env 全文（2517B，含密钥）**；同理可读 `sessions.db`（全部对话历史+resume_uuid）、`.claude/settings.json` 等**任意文件、无扩展名限制**。叠加 `CORS allow_origins=["*"]`（app.py:150）→ 本机任意网页 JS 可窃取密钥与全部历史 | 服务在跑时实测（127.0.0.1:8000） | `app.py:128-138` `candidate = _frontend_dir / full_path` 未校验 `..`，`is_file()` 通过即 FileResponse |
| 🔴 严重-安全 | **`/preview` 白名单扩展名内任意路径读取**：`preview?path=C:\Users\user001\AgentGrap\.claude\settings.json` → 200 返回内容；`presets\providerPresets.json` 同理。`.env` 因扩展名 403，但 `.json/.md/.log/.py/.csv` 等全覆盖 | 实测 200/403 | `models_router.py:393-409` `Path(path).resolve()` 仅查 exists + 扩展名白名单，无目录约束 |
| 🟠 中 | **`__all__` 全局 stop 只停一个流**：`is_stop_requested` 的 `pop("__all__")`（models_router.py:116-117）单次消费；`request_stop("__all__")` 因 `_active_agents.pop("__all__")→None` 不 kill 任何 agent，阻塞中的 SDK 调用停不下来 | 代码直读 | 广播 stop 语义与 kill 机制未对齐 |
| 🟠 中 | **`_session_warnings.pop(new_session_id)` 跨会话串扰**（§3.2 深化）：461 行外层变量，多会话并行时 A 流会取走 B 会话的 warning 或丢失 A 的 warning | 代码直读 | late-binding 未修的直接后果 |
| 🟠 中 | **`request_stop` 的 `_active_agents.pop` 一次性消费 + `_is_agent_alive` 竞态**：同 session 第二次 stop 不再 kill 新 agent；kill 后 `returncode` 未即时更新时复用死 agent → "Cannot write to terminated process"（ws.py:71-85 注释自认的症状，未根治） | 代码直读 | pop 语义 + 存活判断竞态 |
| 🟠 中 | **WS stop 与 REST stop 目标可能不一致**：前端 handleStop 同时发 `{type:'stop'}`（后端 stop"最后活跃会话" ws.py:890-892）与 REST /stop（精确 session_id）；多会话并行时可能停错 | `InputArea.tsx:498-510` + ws.py:890 | 双通道 stop 无统一目标解析 |
| 🟡 低 | **agent.py stream() 300s idle 超时静默截断**：`except TimeoutError: return`（agent.py:132-133）无 error 帧 | 代码直读 | 静默吞超时 |
| 🟡 低 | **每个 ResultMessage 都写 token_usage + 全表聚合广播**（ws.py:378-397 + get_token_stats），多 ResultMessage 回合 DB 写放大 | 代码直读 | 未按回合聚合 |

---

## 5. 原文档自身问题（复核者注意）

1. **§0 声称"Read 工具读 .py 明文"不准确**：当前环境 Read 工具读加密 .py 报 binary 失败，明文通道仅 Python `io.open`；且任何新写文件（含 .txt）均被透明加密。
2. **§3.3 统计漏第 1 个 ASK_USER（18:54:22）无结局**：非超时非 stop，是 19:03:22 服务重启。
3. **行号混用**：源码 917 vs 安装版 traceback 861（~56 行偏移），复核时以行为/语义为准。
4. **§6 判定核对**："切换会话即杀 agent 已真修" ✅ 属实（ws.py:741-750 附近 agents 字典）；"providerPresets.json 覆盖已修" ✅ 属实（models_router.py:357-391 只写不覆盖）；tips.md 工程遗漏 ✅。

---

## 6. 修复优先级建议

1. **立即（安全）**：SPA fallback 与 /preview 加目录约束（`candidate.resolve().is_relative_to(_frontend_dir)` / project_root 前缀校验）。
2. **P0 速修**：`set_active_agent(None)` → `clear_active_agent()`（models_router.py:121 已有现成函数）；主循环加 `else` 日志；`__all__` stop 遍历 kill。
3. **P1**：按原文档 §8 建 `SessionRuntime`（session_id → {agent, lock, queue, owner}），一并对消 §3.2/3.4/3.5/3.7。
4. **P2**：token 按回合聚合、request_stop 语义收敛、300s 静默超时补 error 帧。

## 7. 复核者自查清单（本次未能 100% 定案项）

- [ ] `usage.keys()` 打印一次，定案 `cache_creation_input_tokens` 失配（§1.6）。
- [ ] 实测 resume 的实际 token 成本（丙-II）。
- [ ] 实测 `/compact` 后计数是否扣减（丙-III）。
- [ ] 子代理中间 ResultMessage 是否带非零 usage（§1.6 double-count 触发条件）。
- [ ] 安装版（AgentGrap.exe 内）ws.py 与源码的具体差异（git 不可用时用 .code-review/install.log 推断）。
- [ ] 双窗口同会话的**产品路径**是否真实存在（决定 §3.5 是"运气"还是"设计不可达"）。
