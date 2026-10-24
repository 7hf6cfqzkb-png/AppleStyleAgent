# AgentGrap 结构性缺陷复盘（待复核）

> 生成：2026-10-25 | 目的：交给**另一个智能体独立复核**。每条主张附可复现命令 + 期望结果 + 置信度。
> 复核者请优先攻击「置信度：高」的条目与 §5 的「不确定项」；§6 是留给你的任务清单。

---

## 0. 复核环境警告（必读，否则你会读到乱码）

本机对 `.py/.c/.h/.mdl` 做透明加密。

| 读法 | 结果 |
|---|---|
| `git grep` / `git show HEAD:` | ✅ 明文 |
| Read 工具 / Python `io.open(...,encoding='utf-8')` | ✅ 明文 |
| GNU `grep` / `head` / `wc` 直接读工作区 `.py` | ❌ **密文**（行数、匹配全部失真）|

非源码文件（`logs/*.log`、`sessions.db`、`.md`）不受影响，普通 `grep`/`sqlite3` 可用。

安装目录：`C:/Users/user001/AgentGrap/`（日志在其 `logs/`，DB 在其 `.your_agent/sessions.db`）。

---

## 1. 核心主张（一句话）

**根缺陷是作用域错位：AgentGrap 把「会话运行时」的全部状态放进了生命周期最短的地方——单条 WebSocket 连接的闭包——而系统其它部分（SQLite / 全局注册表 / SDK 子进程）都当它是全局的。**

推论：**「会话」不是一等对象，而是一个字符串 `sess_xxx` 在四处被分别翻译，四处之间无 owner、无一致性协议、无并发原语。**

## 2. 「会话」的四个副本

| # | 副本 | 位置 | 作用域 | 生命周期 |
|---|---|---|---|---|
| 1 | 元数据/消息/Token | SQLite `sessions`/`messages`/`token_usage` | 全局持久 | 永久（软删）|
| 2 | **Agent 与运行态** | `ws.py:318-328`（`agents`/`agent_models`/`agent_creds`/`session_auto_model`/`_streaming_sessions`/`_prompt_queues`）| **单连接闭包** | 断连即全灭 |
| 3 | 全局运行注册表 | `models_router.py:29-37`（`_stop_flags`/`_active_agents`/`_ws_connections`）| 进程级全局 | 见 §3.1 |
| 4 | 真实对话上下文 | `.claude/projects/*.jsonl` + `claude.exe` | **SDK 私有** | SDK 自管 |

**支撑事实**：service 层 `asyncio.Lock` 数量 = **0**。
```bash
git grep -n "asyncio.Lock\|asyncio.Semaphore\|threading.Lock" -- '*.py'
```
期望：仅 `your_agent/service/stt.py:58`（与会话无关）。→ 「会话级串行化」只能用闭包内一个 `set`（`ws.py:327`）假装，而它只覆盖单连接。

---

## 3. 七条截面（主张 / 证据 / 置信度）

### 3.1 双注册表产出了不通过类型检查的调用，生产运行数周

- **主张**：`set_active_agent` 的 `agent` 是必填位置参数，`ws.py:917` 却以 `set_active_agent(None)` 调用 → `finally` 里每次断连抛 TypeError → 全局注册表**只增不减**。
- **证据**
  ```bash
  git grep -n "set_active_agent" -- '*.py'   # 签名(58) + 调用(795, 917)
  cd C:/Users/user001/AgentGrap/logs
  grep -c "TypeError: set_active_agent() missing 1 required positional argument" errors.log agent.log
  grep -c "set_active_agent=set"   agent.log
  grep -c "set_active_agent=clear" agent.log
  ```
  期望：`errors.log=21`、`agent.log=21`、`set=46`、**`clear=0`**。
- **置信度**：**高**（签名与调用点均已直读；日志计数为实测）。
- **补充**：此非"手误"。全局 `_active_agents` 的 `pop(session_id)` 语义 vs 作者心中的 `clear` 语义在同一函数名下打架，是双注册表的必然产物。

### 3.2 闭包 late-binding：设计文档已明令修，未修

- **主张**：`ws.py:830` `_sid = new_session_id` 注释自称"capture for nonlocal"，但 Python 闭包捕获**变量引用**非值快照；`ws.py:832` 的 `_run_stream()` **无参**，未落地架构文档 §7.3 要求的 `_run_stream(session_id)`。`ws.py:461` 更直接用**外层变量** `new_session_id` 而非同行签名里的 `session_id` 参数。
- **证据**
  ```bash
  git grep -n "_sid = new_session_id\|async def _run_stream\|_session_warnings.pop" -- your_agent/service/ws.py
  python -c "import io;t=io.open('docs/agentgrap_session_architecture.md',encoding='utf-8').read();i=t.find('6.3');print(t[i:i+400])"
  ```
  期望：`_sid = new_session_id`(830)、`async def _run_stream()`(832, 无参)、`_session_warnings.pop(new_session_id, None)`(461)；文档 §6.3.2 要求"显式把 session_id 作为参数传入"。
- **置信度**：**高**（代码直读）；**未引爆**（靠 asyncio FIFO 调度兜底），故为定时炸弹而非现网故障。

### 3.3 一个 WebSocket 有两个并发读者 → 交互式澄清**从未成功过一次**

- **主张**：`ws.py:543` `async for raw in websocket.iter_json()` 与 `ws.py:347` `await websocket.receive_json()` 是同一 socket 的两个并发读者（前者在 ask_user 等待期仍挂起接收），消息被瓜分；主循环只有 `prompt`/`stop` 两分支、**无 else 无日志**，`ask_user_response` 被静默吞掉。
- **证据**
  ```bash
  git grep -n "iter_json\|websocket.receive_json" -- '*.py'   # ws.py:543 与 ws.py:347
  cd C:/Users/user001/AgentGrap/logs
  grep -c "ASK_USER sent"                        agent.log   # 期望 5
  grep -c "ASK_USER response"                    agent.log   # 期望 0
  grep -c "ASK_USER: timed out waiting"          agent.log   # 期望 3
  grep -c "ASK_USER: unexpected message type"    agent.log   # 期望 0
  grep -n  "ASK_USER" agent.log                              # 逐条时间戳
  ```
  实测：5 发 / **0 成** / 3 次超时（每次恰 300.0s：19:02:11→19:07:11、10:15:44→10:20:44、17:28:02→17:33:03）/ 1 次 stop / 等待者收到非法类型的次数 0。
- **置信度**：**事实（0/5）＝高**；**根因（被主循环吞掉）＝中高**——`unexpected message type = 0` 说明等待者什么都没收到、另一读者通吃，但**未插桩直接证实**。
- **定案方法（一行）**：主循环加 `else: logger.warning("unhandled type=%s", msg_type)`，复现一次即见分晓。
- **同截面**：`ws.py:338-343` 的 `ask_user` 帧**不带 `session_id`**，前端 `InputArea.tsx:76-85` 收到即弹模态框、不做会话校验 → 后台会话的问题贴到当前视图。对比 `ws.py:822` 新加的 `status` 帧是带 `session_id` 的。

### 3.4 同一会话的第二条消息**杀掉**第一条产出（设计要排队，实现成打断）

- **主张**：设计（§7.2/7.3/7.4）用 `_prompt_queues[sid]` 排队并承诺"天然保序"；实现改成 `ws.py:817-824` 直接 `request_stop` 打断；`_prompt_queues` 成**死代码**。
- **证据**
  ```bash
  git grep -n "_prompt_queues" -- '*.py'                     # 期望：仅 ws.py:328 一处
  git grep -n "if new_session_id in _streaming_sessions" -A3 -- your_agent/service/ws.py
  cd C:/Users/user001/AgentGrap/logs
  grep -c "new prompt while streaming" agent.log             # 实测 13
  grep -n -A2 "Unexpected stream error" agent.log            # 伴随 exit code 1
  ```
- **置信度**：**高**（死代码与打断逻辑均为直读；13 次为实测）。后果：13 次用户补话，每次前一回合未落盘的产出丢失。

### 3.5 跨窗口同一会话并发，无任何保护

- **主张**：`agents`/`_streaming_sessions` **每连接一份**（`ws.py:318/327`，在 `ws_chat` 内声明），而 `resume_uuid` **全库共享**（`session_manager.py:100-116`）；工程支持多窗口（见 `docs/progress.md` 端口复用条目）→ 两窗口可对同一 session_id 各起一个 `claude.exe`、各自 `config.resume` 到**同一 UUID**，并发追加同一 jsonl，A 的 `_streaming_sessions` 拦不住 B。
- **证据**：上述四处代码事实 + §2 的「0 个锁」。
  ```bash
  cd C:/Users/user001/AgentGrap/.your_agent
  python -c "
import sqlite3;c=sqlite3.connect('sessions.db');q=lambda s:c.execute(s).fetchall()
print('dup resume_uuid:', q(\"SELECT resume_uuid,COUNT(*) n FROM sessions WHERE resume_uuid<>'' GROUP BY resume_uuid HAVING n>1\"))
print('dup (session,seq):', q('SELECT session_id,seq,COUNT(*) n FROM messages GROUP BY session_id,seq HAVING n>1'))"
  ```
- **置信度**：**代码级成立＝高；生产实例＝未见（两条查重均为空）**。判定：洞开着，尚未被触发（当前多为单窗口使用）。

### 3.6 Token 统计三处失真 + 8 小时时区错位

- **主张**
  - `model` 列全空：`ws.py:387` 读 `sdk_msg.model`，但 SDK `ResultMessage` **无 `model` 字段**（model 在 `model_usage` 的 key 里）。
  - `cache_write` 全 0：`ws.py:386` 读 `cache_creation_input_tokens`（**疑似字段名失配**）。
  - 冗余行：`ws.py:378-388` 对流里**每个** ResultMessage 都写一行；`agent.py:139-153` 的 `pending_subagents` 逻辑存在的唯一理由就是"一个流里会有多个 ResultMessage"。
  - 时区：`created_at` 用 SQLite `datetime('now')` = **UTC**，而 `session_manager.py:451-459` 的今日/本周/本月也按 UTC 算 → **日界线落在本地 08:00**；且该查询**无 `session_id` 过滤**，却被 `ContextIndicator.tsx:29-36` 与"本会话"并列挂在单个会话的悬浮框里。
- **证据**
  ```bash
  cd C:/Users/user001/AgentGrap/.your_agent
  python -c "
import sqlite3,datetime,time;c=sqlite3.connect('sessions.db');q=lambda s:c.execute(s).fetchall()
print('rows',q('SELECT COUNT(*) FROM token_usage')[0][0])
print('model非空',q(\"SELECT COUNT(*) FROM token_usage WHERE model<>''\")[0][0])
print('cache_write>0',q('SELECT COUNT(*) FROM token_usage WHERE cache_write_tokens>0')[0][0])
print('cache_read>0',q('SELECT COUNT(*) FROM token_usage WHERE cache_read_tokens>0')[0][0])
print('全0行',q('SELECT COUNT(*) FROM token_usage WHERE input_tokens=0 AND output_tokens=0 AND cache_read_tokens=0 AND cache_write_tokens=0')[0][0])
print('local',datetime.datetime.now(),'utc',datetime.datetime.utcnow(),'tz',-time.timezone/3600)
print('sqlite now',q(\"SELECT datetime('now')\")[0][0])"
  ```
  实测：251 行 / `model非空=0` / `cache_write>0=0` / `cache_read>0=218` / `全0行=16` / tz=+8 / local 00:39 vs sqlite(UTC) 16:39。
  ```bash
  git grep -n "cache_creation_input_tokens\|getattr(sdk_msg, \"model\"" -- your_agent/service/ws.py
  git grep -n "created_at >= {since}\|datetime('now', '-1 day')" -- your_agent/service/session_manager.py
  ```
- **置信度**：`model` 全空＝**高（确定性缺陷）**；`cache_write`＝**中（疑似，需实测 `usage.keys()` 定案）**；时区与全局口径＝**高**；冗余行机制＝**高**，但"子代理非零 usage 会重复累计"＝**未验证**。

### 3.7 `messages.seq` 读-改-写竞态

- **主张**：`session_manager.py:180-192` `SELECT MAX(seq)+1` → `INSERT`，中间隔 `await` 让出点；§3.5 的多窗口场景下可算出同一 `seq`。
- **证据**：代码直读 + §3.5 的 `dup (session,seq)` 查询。
- **置信度**：**代码级成立＝高；实测无重复行＝未见实例**。

---

## 4. 三档归类

| 档 | 条目 | 判断 |
|---|---|---|
| **甲 · 可彻底修（尚未彻底解决）** | 3.1 / 3.2 / 3.3 / 3.4 / 3.6 / 3.7 | 共享同一形状：会话身份在错误作用域被翻译。抽出 `SessionRuntime` 可成片关闭。**佐证程序性事实**：修法早在架构文档 §6.3.2 / §7.2-7.3 写好，**代码没照做**，`_prompt_queues` 是"设计-实现断层"的化石。 |
| **乙 · 难修（需产品决策）** | 3.5 | 两窗口同会话的语义**从未被定义**（拒绝/排队/合并/独立？四选一都能实现）。代码默认选了没人选过的第五项：**静默并发**。语义不定则修不干净。 |
| **丙 · 无法彻底解决（依赖边界，非 bug）** | I / II / III | 见下。 |

**丙-I 上下文所有权不在自己手里**：`session_manager` 对上下文的全部能力 = 一个指针 `resume_uuid`（`session_manager.py:100-116`）；SDK 侧会话存储还是 **`InMemorySessionStore`**（`agent.py:67`）；真正持久化在 `claude.exe` → `CLAUDE_CONFIG_DIR`（`app.py:85-87`、`config.py:145`）→ `.claude/projects/*.jsonl`。`messages` 表是**渲染日志**而非可重建状态。
→ **编辑历史 / 分支对话 / 精确 context 预算 / 真正的冷恢复，四类需求永做不彻底**，除非接管会话存储。文档 §5.2 自认："本地 replay 只能重建应用层消息历史，**重建不了 SDK 内部游标/流式断点**"。可达上限＝**界定**它（新增 `EXPIRED` 态 + 显式降级告警）。**置信度：高。**

**丙-II「零重载」承诺不可达**：§7.4 明确 N 会话 = N 个 `claude.exe`；system prompt/tools 均出自 `preset: claude_code`（`registry.py:158`、`registry.py:349`）→ 每次重建重放完整预设（APQP #10 记录的 ~30K Token 痛点）。resume 仅当"SDK 侧会话存活 + 凭证未变"有效（`ws.py:764-773`）。→ 重建成本**不可归零**，只能减少次数；§四 P2 的"零重载"字面不可达，需下调承诺。**置信度：高置信推断，未实测**（未测 resume 实际 token 成本）。

**丙-III「一次回合 = 一行 token」不可保证**：usage 来自 SDK `ResultMessage`，而 `agent.py:122` 用 `receive_messages()`（多 ResultMessage 语义）。叠加文档 §5.6 自列 backlog："`/compact` 压缩后历史 Token 是否从计数器扣除"。→ **可缓解**（按回合聚合、只认终结 ResultMessage、compact 后重算），**不可达"绝对准确"**，除非 SDK 提供 per-turn canonical usage。**`/compact` 是否已扣减：不确定，需实测。**

---

## 5. 不确定项（复核者请重点打这里）

1. **3.3 根因**：0/5 是事实；"被主循环 `iter_json` 吞掉"是推断，未插桩证实。定案只需主循环加 `else` 日志。
2. **3.6 `cache_write`**：字段名 `cache_creation_input_tokens` 是否失配未验证 → 打印一次真实 `usage.keys()`。
3. **3.6 子代理 double-count**：机制确凿、触发条件未验证（当前中间 ResultMessage 的 usage 恰为全 0）。
4. **丙-II**：resume 的实际 token 成本未实测。
5. **丙-III**：`/compact` 后计数是否扣减未实测。
6. **3.5 / 3.7**：代码级成立但**无生产实例**——请判断"未触发"是运气还是设计上不可达（例如是否真有双窗口同会话的产品路径）。

## 6. 明确**不是**结构性的（防止复核滑向泛泛而谈）

| 项 | 判定 |
|---|---|
| 「切换会话即杀 agent」 | **已真修**（v0.4.0，`agents` 字典替代单变量，`ws.py:741-750`）。非结构缺陷。 |
| `providerPresets.json` 每次启动被覆盖 | 纯 bug，根因＝解析失败时覆写；已修（`models_router.py:357-391`）。 |
| tips.md 部署缺口 | 工程遗漏，非架构问题。 |

## 7. 交给复核者的任务清单

1. **攻击 §3.1**：确认 `agent` 参数确无默认值，且该 `finally` 外无捕获。是否存在我漏掉的上层 try/except 使 TypeError 实际被吞？
2. **攻击 §3.3**：Starlette/uvicorn 下对同一 WebSocket 并发调用 `receive()` 的确切语义是什么？我的"两读者瓜分消息"是否成立？还是存在别的解释（例如前端 `AskUserModal` 根本未渲染、或 `ask_user_response` 未发出）？
3. **攻击 §2 的「0 个锁」推论**：是否存在非 Lock 的隐式串行化（aiosqlite 单连接 worker、GIL、uvicorn 单 worker `workers=1`）足以让 §3.5/§3.7 实际不可达？—— `desktop/pyinstaller/sidecar_entry.py:43` 为 `workers=1`，请评估其影响。
4. **攻击 §1 的定性**：是否有比"作用域错位"更准确的表述？若你认为根缺陷另有其物，请给出你的候选与证据。
5. **补漏**：指出 §3 未覆盖、但同源（即同样由"会话非一等对象"导致）的截面。

## 8. 最小切口建议（供参考，非结论）

1. 建进程级单例 `SessionRuntime`：`session_id → {agent, model, creds, lock, stream_task, queue, owner_connection}`；DB 三表降级为派生视图。
2. **帧规范**：所有出站帧必须带 `session_id`（`ask_user` / `token_usage` / `error` 目前不带或部分带）。
3. **单读者**：主循环为唯一 socket 读者，`ask_user` 改为 frame→future 路由表。
4. `request_stop` / `set_active_agent` 收敛为 `runtime.stop(sid)`（顺带消掉 §3.1）。
5. 定下"两窗口同会话"语义（乙类）。

**落地优先级**：§3.3（功能完全不可用 0/5）与 §3.4（13 次丢产出）用户每天撞得到；§3.1 零风险速修；§3.5/§3.7 洞开着等触发。