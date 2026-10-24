# P2 · 会话状态归属族：ws.py / models_router.py 小修综合

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P2 |
| 波次 | W2（文件面与 P1 不重叠，可并行） |
| 前置依赖 | T1 基线已提交（分支 `remediation/2026-10-25`） |
| **允许修改的文件白名单** | `your_agent/service/ws.py`、`your_agent/service/models_router.py` |
| **不得触碰** | 白名单外任何文件；`tests/**`；`desktop/**`（前端由 P3 负责）；不 `git commit`；不 kill 占用 8000 端口的进程 |
| Python 解释器 | **`.venv/Scripts/python.exe`**（全局 Python 的 dist-info 被加密驱动损坏） |

## 1. 背景（自包含）

这 6 个缺陷同属一个根因：**会话运行时状态在错误的作用域被翻译**。SQLite、全局注册表、SDK 子进程都当会话是全局的，而 `ws.py` 把会话状态放进了单条 WebSocket 连接的闭包。四份"会话"之间只有字符串级软关联，无 owner、无一致性协议、无并发原语。

**F-3 · `set_active_agent(None)` TypeError（生产日志实测 21 次）**
`models_router.py` 的签名是 `def set_active_agent(session_id: str, agent: object | None) -> None`，**两个参数都没有默认值**；而 `ws.py` 的 `finally` 块以**单参**调用 `set_active_agent(None)` → `None` 绑到 `session_id`，缺 `agent` → `TypeError`，冒泡到 uvicorn。
后果（已核实，比表面更精确）：`agents.clear()` 在异常**之前**已执行，所以 **agent 销毁是正常的**；真正的残留是全局 `_active_agents` 里**只增不减**的已死 agent 引用（`set` 日志 46 次 vs `clear` 日志 **0 次**）。后续 `request_stop` pop 到死引用时静默失效。

**F-4 · 闭包 late-binding（架构文档 §6.3.2 明令要求修，代码未照做）**
`ws.py` 中 `_sid = new_session_id  # capture for nonlocal`，而 `async def _run_stream():` **不接收参数**；`_drain_stream` 内还有一处 `_session_warnings.pop(new_session_id, None)` 用的是**外层循环变量**而非同签名参数 `session_id`。多会话并行时，A 流会取走 B 会话的 warning 或丢失自己的 warning。

**F-2（后端止血）· 新 prompt 打断旧流**
`ws.py` 中 `if new_session_id in _streaming_sessions: request_stop(new_session_id)` —— **打断而非排队**，生产日志 `new prompt while streaming` 出现 **13 次**，用户的产出被丢弃。本轮只做**止血**：改为**拒绝并告知**（回一个 `busy` 帧），不再 kill 正在跑的流。（完整排队方案属下一周期的 SessionRuntime，本轮不做。）

**F-5 · token `model` 列全空**
`ws.py` 中 `save_token_usage(..., model=getattr(sdk_msg, "model", "") or "")`，但 **SDK 的 `ResultMessage` 根本没有 `model` 字段**（已源码级定案：字段为 subtype / duration_ms / duration_api_ms / is_error / num_turns / session_id / stop_reason / total_cost_usd / usage / result / structured_output / **model_usage** / permission_denials / deferred_tool_use / errors / api_error_status / uuid / terminal_reason）。`getattr` 的默认值把"字段不存在"静默吞成空串。DB 实测 `token_usage.model` 非空 = **0 / 251 行**。
正确取值来源：`msg.model_usage`（`dict[str, ModelUsage]`，**key 即模型 id**；每个 value 是 TypedDict，含 `canonicalModel`、`inputTokens`、`outputTokens`、`cacheReadInputTokens`、`cacheCreationInputTokens`）。

**S-5 · `request_stop` 一次性 pop + 跨连接越权 + 存活判定竞态**
`models_router.py` 的 `request_stop` 用 `_active_agents.pop(session_id, None)`：① **一次性消费** —— 同会话第二次 stop 就 pop 不到东西，不再 kill；② `_active_agents` 是**进程级全局**而 `agents` 是**连接级闭包**，REST `/stop` 按 session_id 操作全局表 → **窗口 A 能 kill 窗口 B 正在跑的 agent**；③ `kill_agent_subprocess` 依赖 `process.returncode is None` 判存活，kill 后 `returncode` 未即时更新时会**复用死 agent**（`ws.py` 顶部注释自认此症状）。

**S-8 · 广播无超时 + 自动标题任务无句柄**
`models_router.py` 的 `broadcast_ws_json` 逐个 `await ws.send_json(data)`，**无 timeout、无并发**：一个 TCP 背压的慢客户端会**阻塞所有窗口的广播**；该函数还在 `_run_stream` 的 `finally` 里被调用，会连带拖慢 `done` 帧。
`ws.py` 的 `_auto_title` 用 `asyncio.create_task(...)` **不保存句柄**，且 `prior_user_count == 0` 的判定与创建**非原子** → 双窗口同发首条消息时两个摘要任务竞态写同一 title。
（澄清：`broadcast_ws_json` 的"死 socket 泄漏"**不存在** —— `unregister_ws_connection` 在 finally 的 TypeError 之前执行，实测 `_ws_connections` 会被清理。只需修超时阻塞。）

## 2. 范围

**`models_router.py`**
- 2.1 `set_active_agent`：给 `agent` 参数**加默认值 `= None`**（防御性，杜绝同类误用）
- 2.2 `request_stop`：`pop` → **`get`**（不再一次性消费）；清理职责交给显式清理路径
- 2.3 `kill_agent_subprocess`：存活判定加固（`returncode` 之外再看 `poll()`，异常包裹）
- 2.4 `broadcast_ws_json`：`asyncio.wait_for(..., timeout=2.0)`，超时即从 `_ws_connections` 中 `discard` 该 socket，**继续**广播给其它 socket
- 2.5 **SEC-2 · `/preview` 路径约束**：该接口 `p = _Path(path).resolve()` 目前只校验 `exists` + 扩展名白名单，**无目录约束**。实测可读 `C:\Users\user001\AgentGrap\.claude\settings.json`（200 / 681 字节）、`presets\providerPresets.json`（200 / 8487 字节）、`logs\agent.log`（200 / 462879 字节）。加**允许根目录**校验（工程根 / 安装根）

**`ws.py`**
- 2.6 F-3：`finally` 块的单参 `set_active_agent(None)` 改为正确调用（`models_router` 已有现成的 `clear_active_agent()` —— 注意它会 kill 全部 agent，在连接断开的 finally 里正是想要的语义）
- 2.7 F-4：`async def _run_stream(session_id: str):` 显式接收参数；`asyncio.create_task(_run_stream(new_session_id))`；删除 `_sid`；把 `_drain_stream`/`_run_stream` 内**所有** `new_session_id` 的闭包引用**逐一判定**并替换为参数
- 2.8 F-2 止血：新 prompt 落在 `_streaming_sessions` 中时，**不再** `request_stop`，改为发送
  `{"type":"busy","session_id":<sid>}` 并 `continue`（不启动新流、不杀旧流）
- 2.9 F-5：`model` 改从 `model_usage` 取；取不到时**记一条 warning**（不要再静默吞）
- 2.10 S-8：`_auto_title` 任务句柄保存到 `_title_tasks` 字典；用 `setdefault`/占位保证"判定 + 创建"原子

## 3. 验收标准（**开发者无权修改本节**）

> 服务启停由验证方负责。你须自己尽力跑通可跑的部分。

| # | 命令 / 操作 | 期望（唯一值） |
|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"` | `ok` |
| A2 | `.venv/Scripts/python.exe -c "from your_agent.service.models_router import set_active_agent; set_active_agent(None); print('ok')"` | `ok`（**不得** TypeError） |
| A3 | `.venv/Scripts/python.exe -c "from your_agent.service.models_router import request_stop, _active_agents; _active_agents['x']=object(); request_stop('x'); print('x' in _active_agents)"` | `True`（证明不再一次性 pop） |
| A4 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | 失败数 **≤ 16**（基线 168 passed / 16 failed / 1 skipped；**不得变多**） |
| A5 | ~~启动服务后 `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/preview?path=C:/Windows/win.ini"` → `403`~~ | ~~`403`~~ **⚠️ 本条已作废（见下方行后注）** |

> **A5 更正（编排方事后记账，不改写历史回显）**：本条的原文与期望值均**保留原样**以存真，但它**零判别力、不得再被引用为证据**。P2 独立验证方发现并实测确认、编排方实读两个版本的代码后裁定：`win.ini` **修复前后都返回 403** —— 修复前因 `.ini` 不在扩展名白名单（走"Preview not supported for this file type"分支），修复后因包含性校验（走"Preview restricted to the project directory"分支）。**只看状态码无法区分二者**。
> **后续已改用真判别探针**：`path=C:/nonexistent-probe-xyz.json` → 修复前 **404**（`File not found`，存在性检查在前）→ 修复后 **403**（包含性检查已被插到存在性检查之前）。已同步进 `manual-acceptance.md` B2 与 `tasks/T10-package.md` A6。
> **沉淀出的硬规则**（已写入 `VERIFIER-CHARTER.md` §7-1）：**凡"修复前后取值相同"的判据一律无效；只看状态码不足以区分分支时，必须同时断言响应体文案**。
| A6 | 启动服务后 `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/preview?path=<工程根>/README.md"` | `200`（回归哨兵：正常预览仍可用） |
| A7 | 静态检查：`_run_stream` 的函数签名 | 形如 `async def _run_stream(session_id: str):`（含参数） |
| A8 | 静态检查：`ws.py` 的 `finally` 块中不再出现单参 `set_active_agent(None)` | 不存在 |
| A9 | 静态检查：`_streaming_sessions` 命中分支不再调用 `request_stop` | 改为 `busy` 帧 |
| A10 | 静态检查：`save_token_usage` 的 `model=` 实参来源 | 不再是 `getattr(sdk_msg, "model", ...)` |

A4 是**硬门禁**：pytest 失败数从 16 变多即 FAIL。

## 4. 已知风险（必须防）

1. **2.6 的陷阱**：`clear_active_agent()` 会 kill **全部** agent。在"连接断开的 finally"里这是正确语义；但**绝不要**把它用到单会话清理路径上。
2. **2.2 的联动**：`request_stop` 改为不 pop 之后，`_active_agents` 需要明确的清理时机，否则会退回到 F-3 的"只增不减"。清理点 = `clear_active_agent()`（断连/关闭）与 agent 正常结束。
3. **2.7 必须全函数核查**：`_run_stream` / `_drain_stream` 体内可能还有其它 `new_session_id` 引用。**逐处判定**是应该用参数（本次会话）还是外层变量（当前活跃会话）。改错会引入比原缺陷更隐蔽的 bug。
4. **2.8 是行为变更**：用户原本可以"打断重来"，改后会被拒绝。这是**刻意的止血**（丢产出比不能补充输入更糟），但**前端提示由 P3 补**，你只需发帧。
5. **2.5 收紧 `/preview`** 会让"用户粘贴外部绝对路径预览"从可用变为 403 —— 这是**预期行为变更**。
6. `get_meipass()` 在开发态返回 `None`，允许根列表要能容忍。

## 5. 硬性工作纪律（逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 报告中的行号必须附你实际读到的该行代码文本。
2. 动手前 `git log --oneline -1` 确认在 `remediation/2026-10-25` 基线上。
3. **不许偷懒**：验收标准逐条尽力自跑；跑不了的（需服务的 A5/A6）**如实写"未自验，需验证方执行"**，不编造输出。
4. **不许幻觉**：报告中的命令回显必须是**真实执行过的原文**。禁止"我确认已修复""预计返回 403"。
5. **不许谄媚**：做不到就如实报告理由，**不要改验收标准**（你无权修改），也不要绕开它。
6. **不许扩大改动面**：宁可 BLOCKED，也不动白名单外文件。认为必须扩展白名单时，在 dev 报告中标注 `NEEDS-WHITELIST-EXPANSION` 并停下。
7. **不许顺手重构**（YAGNI）：只改与验收标准直接相关的代码。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P2-ws-core.dev.md`，必含四节：
   - **改了什么**（文件:函数 + 手段）
   - **自检命令与原始回显**（未加工原文）
   - **未做 / 偏离**（**必须存在**，没有就写"无"）
   - **遗留不确定项**（特别是 2.7 逐处判定的结论清单）