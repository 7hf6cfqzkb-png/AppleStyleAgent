# 对独立复审报告 MA1 的复核（第三层）

> 被复核对象：[`AUDIT-MA1.md`](AUDIT-MA1.md)（基线 `1b4a918`，分支 `remediation/2026-10-25`）
> 复核日期：2026-10-28 · 复核方：复盘方（作者）
> 复核纪律：只读；负向断言必须读完整函数；顺序断言必须给出两处符号；锚点一律用
> **标识符 / 符号 / 表列名**，不用行号；高风险断言由独立子代理二次核验。
> 本报告不修改产品代码；仅更正了文档表述（03 §3.3 / §5.1、01 §2.2、README §2.1）。

---

## 0. 总判定

**审计报告 MA1 的核心结论成立，可以作为整改依据。** 但有三处事实表述需要修正、
两处证据基座需要补齐、一处排序建议需要调整。

| 对象 | 裁决 | 一句话理由 |
|---|---|---|
| A1–A12 | **12/12 成立** | 逐条独立复核，未发现被推翻的断言；A6 的理由表述需修正，A11 的写入量需并入 N2 |
| N1 | **成立，证据升级** | 产品自身库同样 `Agent`=11 / `Task`=0，计数器惰性不再是外部样本推断 |
| N2 | **成立** | `save_message` 确为 `INSERT messages` + `UPDATE sessions` + `commit` |
| N3 | **主体成立，括号归因错误** | 字段确实存在且未用于身份；但"用于 ask_user 路由"不成立（前端无消费者） |
| N4 | **部分成立** | 只对**后台**子智能体成立；前台/同步子智能体仍可能触发 300 s 空闲超时 |
| D1 | **成立** | 03 初版"没有 `tool_use_id`"确为错误；但 03 的更正沿用了 N3 的错误归因（已改正） |
| §2 三处薄弱点 | **维持"不能推翻"** | 三处证伪均未成功；薄弱点 1 的证据强度因产品库数据上调 |
| §6 "可作为整改依据" | **维持** | 见上 |
| §6 "最应当先修 03 P0" | **修正** | 机制 B 的止血点在 `Agent.stream()`，应与 01-P0 合并为一个变更单元 |

**对审计本身的新发现（R1–R7）**：3 条事实/表述问题（R1 中、R2 低、R3 中）、
2 条证据基座不足（R4/R5，本次已补齐）、1 条排序建议（R6，判断类）、
1 条方法论问题（R7，锚点全用行号）。

**没有任何一条审计结论被整体推翻。** 审计指出的"文档错了"（D1）与"文档少算"（N2）
均属实；审计没有抓到的，是它自己的三处措辞与一处排序。

---

## 1. 复合法与证据边界

### 1.1 做了什么

1. **代码级复核**：`Agent.stream()` 完整函数、SDK `parse_message`、`Query` 的消息缓冲与
   任务生命周期、`ws_chat` 的 prompt 分支、`_stream_and_forward` / `_drain_stream`、
   `save_message`、`StreamMessage`、前端 `InputArea` / `MessageList` / `chatSlice`。
2. **产品数据复核**：`.your_agent/sessions.db` 以 `mode=ro` 只读打开，只输出聚合计数；
   运行前后 `size` 与 `mtime` 一致（脚本与查询均自证"原库未改动"）。
3. **复现复核**：重跑 `repro/test_turn_desync.py`，C1–C4 全部 PASS；
   重跑 `repro/analyze_sessions_db.py`，核心数字与审计 §0 完全一致。
4. **第二意见**：两个独立子代理分别复核后端 7 条与前端 8 条断言，
   全程只读，结论与本复核一致（后端子代理 `aca1854c6ca5f5797`，
   前端子代理 `a98d8ace2dbb8ff67`）。

### 1.2 没做什么（证据边界）

- **没有在产品进程内打点**。机制 B（§5.1）与"减法分支运行时不触发"仍是
  **代码级可判定**，不是进程内实证。
- **没有真机 Performance trace**，问题二的 FPS/延迟仍为未测。
- **没有评审** `your_agent/service/session_runtime.py`（工作树未跟踪文件）。
- 没有修改任何产品代码、没有提交、没有启动/停止服务、没有写任何会话数据。

### 1.3 环境要点

本机 `.py` 文件被 E-SafeNet 透明加密。复核只使用 `Read`、`git grep`、`git show`
与 `.venv/Scripts/python.exe`；未用 grep/rg 直接搜 `.py`，避免密文静默空结果。

---

## 2. A1–A12 逐条复核

| ID | 审计结论 | 复核裁决 | 复核证据（标识符锚点） |
|---|---|---|---|
| A1 | `pending_subagents` 仅 `Task` +1、`ToolResultBlock` -1；`success` 且计数为 0 即返回；默认 300 s；全文无 `tool_use_id` 用于完成判定 | **成立** | 完整读 `Agent.stream`；`pending_subagents` 的 +1 只在 `ToolUseBlock.name == "Task"`；-1 在 `isinstance(msg, AssistantMessage)` 分支内；`_DEFAULT_STREAM_IDLE_TIMEOUT_SECS`；`_asyncio.wait_for(msg_iter.__anext__(), timeout=idle_secs)`；函数内无 `tool_use_id` |
| A2 | SDK 解析器把 `tool_result` 放进 `UserMessage`；`AssistantMessage` 分支虽存在但运行时不触发 | **成立** | `parse_message` 的 `case "user"` / `case "assistant"` 均有 `case "tool_result"`；产品库 `messages` 中 `type='tool_result'` 行数为 **0**，而 `tool_call` 有 998 条 → `AssistantMessage` 内的 `ToolResultBlock` 在产品历史中从未出现 |
| A3 | transcript 中 `tool_use.name`：`Agent`=18、`Task`=0 | **成立（证据升级）** | 产品库 `tool_call` 的 `tool` 分布：`Agent`=**11**、`Task`=**0**；两者互相印证 |
| A4 | `tests/test_agent.py` 仅 4 个测试，均不涉及 `stream()` | **成立** | `test_agent_init_accepts_config`、`test_memory_dir_not_writable_raises`、`test_agent_init_creates_memory_dir_if_missing`、`test_context_usage_delegates_to_client`；无 `.stream` 符号 |
| A5 | 用户消息 `save_message` 在 busy 守卫之前；busy 后 `continue` | **成立** | `ws_chat` 的 `if msg_type == "prompt"` 分支：`save_message(..., "user", "text", prompt_text)` 先于 `if new_session_id in _streaming_sessions:`；busy 分支 `send_json({"type": "busy", ...})` 后 `continue` |
| A6 | 被拒 Q2 未进入 `Agent.stream` 输入 | **成立，理由需修正** | `continue` 在 `_run_stream` 派发之前；但"`Agent.stream` 仅被调用一次"不准确——`_stream_and_forward` 有 Phase 1 与 Phase 3（`[QUESTIONS]` 续接）两个 `_drain_stream` 调用点，单回合最多进入 `agent.stream` 两次 |
| A7 | busy 分支只有 `console.debug` + `showToast` + `return`，无回滚/删除/排队 | **成立** | `handleIncomingMessage` 的 `if msg.type === 'busy'` 分支；乐观回显在 `handleSubmit` 中先行追加，busy 到达后不移除 |
| A8 | 发送按钮 `disabled={!value.trim()}` 与 streaming 无关；附件/图片/语音受 streaming 限制；`handleSubmit` 无 streaming 拒发分支 | **成立** | 发送按钮 `disabled={!value.trim()}`；附件/图片 `disabled={streaming \|\| uploading}`；语音 `disabled={streaming}`；`handleSubmit` 只有"空内容"与"连接未就绪"两处 return；注释明写 "the backend queues prompts per session" |
| A9 | `StreamMessage` 无 `turn_id`；`messages` 表无 `turn_id`；`addMessageToSession` 纯追加 | **成立** | `StreamMessage` 字段集；`PRAGMA table_info(messages)` = `id/session_id/seq/role/type/content/meta/created_at`；`addMessageToSession` 为 `[...sessionMsgs, msg]` |
| A10 | `_prompt_queues` 仅声明零使用；`_streaming_sessions` 是连接级局部变量 | **成立** | `git grep _prompt_queues` 仅命中 `ws_chat` 内声明（`session_runtime.py` 的模块 docstring 为说明文字，非代码）；`_streaming_sessions` 在 `ws_chat` 函数体内声明 |
| A11 | thinking 723 行 / 1,260,042 字符 / 50.6% / 单行最大 45,138；每块一次 `save_message` + `commit` | **成立（数字复算一致）** | 重跑 `analyze_sessions_db.py` 得到完全相同数字；`_drain_stream` 对每个 `ui_msg` 调一次 `save_message`；`save_message` 末尾 `await db.commit()` |
| A12 | 无 `React.memo`；`scrollIntoView` 依赖 `[messages]` 且无粘底判断；`InputArea` 订阅全数组；字符串累加 O(n²) | **成立** | `desktop/src` 下 `React.memo` / `memo(` 零命中；`MessageList` 的 `useEffect(..., [messages])` + `scrollIntoView({behavior:'smooth'})`；`InputArea` 的 `useChatStore((s) => s.messages)` + `messages.filter(...)`；`mergeThinking` / `mergeThinkingToSession` 的 `(last.text \|\| '') + text` |

**小结**：12 条全部成立。唯一需要改写的是 A6 的证据句——结论（被拒 Q2 未入模型）不受影响，
但"仅被调用一次"与代码事实不符；这条修正对整改有实际意义（见 §5.3 的附加发现）。

---

## 3. N1–N4 与 D1 的独立裁决

### 3.1 N1（实质偏差）——成立，且证据基座已从"外部样本"升级为"产品原生"

**审计原证据**：编排方 transcript 中 `Agent`=18、`Task`=0。
**问题**：该 transcript 是 Claude Code CLI 的会话，不是产品自身遥测；审计在 §2.1 已标注边界，
但 N1 的结论直接建立在它上面。

**本次补齐**（只读聚合，未输出任何消息正文）：

| 数据源 | `Agent` | `Task` | `run_in_background` | `type='tool_result'` |
|---|---:|---:|---|---:|
| 产品库 `.your_agent/sessions.db`（998 条 `tool_call`） | **11** | **0** | `true`=8；字段缺失=3；`false`=0 | **0** |
| 审计所用 transcript | 18 | 0 | 未统计 | 1395（user 消息内） |

**裁决**：N1 成立。`pending_subagents` 在产品的真实负载中恒为 0；
`Agent.stream()` 在第一个 `ResultMessage.success` 即返回。
这不只是"文档没检验前提"，而是"产品确实走在过早返回这一侧"。

### 3.2 N2（文档体量不完整）——成立

`SessionManager.save_message` 的写路径是：

1. `INSERT INTO messages ... SELECT COALESCE(MAX(seq), 0) + 1 ...`
2. `UPDATE sessions SET updated_at = ... WHERE id = ?`
3. `await db.commit()`

即每块 **2 条 SQL + 1 次 commit**。02 已按 N2 更正为"1,446 条 SQL"。
A11 的"依据"列仍只写 `INSERT + COMMIT`，建议在 A11 的复算说明里直接引用 N2，
避免同一份报告内两处口径不一致。

### 3.3 N3（字段存在但未用于身份）——主体成立，括号归因不成立

**主体成立**：`StreamMessage.tool_use_id` 确实存在；`Agent.stream` 与 `_drain_stream`
都不用它判定完成或回合；03 的"无回合身份"核心结论成立。

**括号不成立**：审计写"（用于 ask_user 路由，见 P3 修复）"。复核结果：

- `desktop/src` 下 `toolUseId` / `tool_use_id` 的全部出现点是
  `types.ts` 的字段声明、`InputArea` 的消息构造、`chatSlice` 的历史解析；
  **没有任何组件或 store 逻辑读取它**。
- `ask_user` 实际按 `session_id` 路由：`handleIncomingMessage` 的 `ask_user` 分支比较
  `msg.session_id` 与当前会话；`handleAskUserAnswer` 发送
  `{ type: 'ask_user_response', selected, session_id }`；`AskUserModal` 以
  `question` / 选项 `label` 关联，payload 不含 `tool_use_id`。
- 进一步地，`pendingToolCalls: Map<string, ToolCall>` 只被声明与重置，**从未 `set`/`get`**；
  "用 `tool_use_id` 匹配 tool_call 与 tool_result"的基础设施同样不存在。

**影响**：这不是"字段被用在了别处"，而是"字段**完全没有消费者**"——反而**更强地**支持
"身份键已备而不用"的论点。但它必须以正确的事实陈述出现。03 §3.3 已按本复核改正。

### 3.4 N4（超时只由模型卡死触发）——部分成立，需加条件

审计原句："`StreamIdleTimeoutError` 在真实负载下只会在模型/传输卡死时触发，
不会因子智能体还在跑触发（那会先因第一个 ResultMessage 而 return）。"

**成立的部分**：产品库中 8/11 的 `Agent` 调用显式 `run_in_background=True`，0 条为 false；
后台子智能体的父回合会在子智能体完成前收到结果帧并返回，因此不会等到 300 s。

**不成立的部分**：该推论依赖"结果帧先于子智能体完成到达"。
若子智能体是**前台/同步**调用（或 CLI 在运行期间不吐任何帧），
父回合的第一个 `ResultMessage` 只能在子智能体完成后到达；
超过 300 s 时，`_asyncio.wait_for` 会先超时——此时触发原因正是"子智能体还没完成"。

**裁决**：N4 应改写为"**在后台子智能体负载下**，超时不由子智能体未完成触发；
前台/无进度帧的同步子智能体仍可能触发"。当前产品负载下审计的结论方向可用，
但不能写成无条件断言。

### 3.5 D1（03 §3.3 写错）——成立

03 初版写"`StreamMessage` … 没有 `turn_id` / `tool_use_id`"，后半句确实错误。
本次复核确认 `StreamMessage.tool_use_id` 存在、`turn_id` 不存在。
但 03 的更正句沿用了 N3 的"用于 ask_user 路由"，已按 §3.3 一并改正。

---

## 4. 对 §2 三处薄弱点证伪结论的复核

| 薄弱点 | 审计结论 | 复核裁决 | 理由 |
|---|---|---|---|
| A2 静态推理无运行时打点 | 不能推翻（中-高） | **维持，证据强度上调为高** | 产品库 998 次工具调用、0 条 `tool_result` 行，是产品原生的"减法分支未触发"证据；不再只依赖外部 transcript |
| M-A / M-B 未排除 | 不能推翻；文档诚实 | **维持** | M-A（重连守卫失效）与 M-B（整改前打断）均与已复现机制可区分；文档未用它们当挡箭牌 |
| 问题二无真机测量 | 不能推翻；定级合理 | **维持** | 六项触发均为代码必然性；"体感严重度"仍属未测，文档已如实标注 |

**结论**：审计对三处薄弱点的处理是恰当的；没有出现"用未验证项支撑已证实结论"的情况。

---

## 5. 对 §6 总结论与排序建议的复核

### 5.1 "可作为整改依据"——维持

A1–A12 复算一致、三条复算命令可重放、核心数字无造假。
审计对"已证实 / 推断 / 未验证"三态的区分是诚实的。

### 5.2 "最应当先修 03 P0"——修正

审计的理由是：03 的 C2/C3 是唯一已自动化复现（4/4）且直接对应真实用户症状的缺陷。
这个理由本身成立，但它**只覆盖了机制 A**。

在 N1 成立的前提下，还存在**机制 B**：过早返回 → 后台子智能体完成时 CLI 生成的
**续接回合**无人消费 → 积压在 SDK 的共享缓冲区 → 用户下一次提问时新读取器先取出
续接回合、并在其过期结果帧上结束 → 本次回答留到再下一次。
这是"每次请求都在回答上一次"的**确定性**成因，且对每个带后台子智能体的回合都成立。

因此正确的排序是：

1. **01-P0 与 03-机制 B 合并为一个变更单元**：单一长驻读取器 + 按 `tool_use_id` 登记
   + 以任务生命周期判定回合边界；
2. **03-机制 A**：拒绝可见化 + 回合归属（`turn_id` 契约）；
3. 02 的分层与性能治理。

理由：机制 B 的止血点不在 `ws.py` 的 busy 提示，而在 `Agent.stream()` 的回合边界判定；
它与 01-P0 是**同一处改动**。先做 03 的 `turn_id` 而不动 `stream()`，症状不会消失。

### 5.3 机制 B 的独立复核（审计未覆盖，但由 N1 直接引发）

**SDK 侧证据（标识符锚点）**：

- `Query.__init__`：`anyio.create_memory_object_stream[dict[str, Any]](max_buffer_size=100)`
  ——一条**跨回合保留**的共享缓冲区。
- `Query._read_messages`：长驻读取任务，对每条非控制消息 `await self._message_send.send(message)`。
- `Query.receive_messages()`：实现只是 `async for message in self._message_receive`；
  每次调用生成新生成器，生成器结束**既不排空也不关闭**底层流。
- `Query` 的注释：`"A result frame only ends one turn, not the run: background tasks keep
  running past it"`；`"Each task completion wakes the parent for a follow-up turn, so a later
  result frame arrives with no tasks in flight"`；`_track_task_lifecycle` 的 docstring：
  `"the completion may still wake the parent for a continuation turn"`。
- `DEFERRING_TASK_TYPES = frozenset({"local_agent", "local_workflow"})` ——
  明确把"完成后会唤醒续接回合"的任务类型单列。

**产品侧证据**：

- `Agent.stream()`：`pending_subagents` 恒 0（`Task`=0），第一个 `ResultMessage.success` 即 `return`。
- `ws.py` 的 `agents: dict[str, Agent]`：正常回合保留同一 `Agent`，只在 stop / budget / error
  时销毁 → 缓冲区与后台任务跨回合存在。
- `_drain_stream`：每次 `async for sdk_msg in agent.stream(prompt)` 新开读取器。

**结论**：机制 B 是**确定性顺序**，不是概率性竞态；它由问题一的过早返回直接引发。
**但**仍未在产品进程内打点——闭合方法不变：在 `_run_stream` 收尾打印 `done` 时刻，
在处理 `queued_command` / `task_notification` 时打印子智能体完成时刻，
若存在 `done_time < completion_time` 即命中。

### 5.4 附加发现（复核过程中发现，审计未覆盖）

**P-F1｜同一回合内的"第二读取器"变体**

`_stream_and_forward` 在检测到 `[QUESTIONS]` 后，会用 `continuation_prompt`
**再次**调用 `_drain_stream` → 再次进入 `agent.stream()`。
如果后台子智能体在"提问—回答"窗口内完成，它的续接帧会先被第二个读取器取走，
第二个读取器在残留结果帧处结束，**本轮 continuation 的回答**留到下一次。
这是机制 B 的**单回合变体**，触发面比跨回合更窄，但修复方向相同：
**一个会话只允许一个长驻读取器，回合边界由任务生命周期而非"读到结果帧"决定。**

**P-F2｜`tool_result` 通道在产品中实际是死的**

产品库 998 条 `tool_call`、0 条 `tool_result`；前端 `ToolCallBlock` 支持 `output` 字段，
但 `format_sdk_message` 对 `UserMessage` 返回 `None`，而 `tool_result` 在协议上走
`UserMessage`。因此工具输出既不入库、也不展示。
这可能是**有意的裁剪**（避免把大段工具输出推给界面），也可能是缺口——需要产品意图确认，
本报告不把它定性为缺陷。

---

## 6. 对"三问题是否同源"的复核

| 关系 | 复核裁决 | 依据 |
|---|---|---|
| 问题一 → 问题三（机制 B） | **因果（代码级）** | §5.3；产品库 `Agent`=11/Task=0；SDK 续接回合语义 |
| 问题三（机制 A） | **独立机制** | `test_turn_desync.py` 4/4，单回合、无子智能体 |
| 问题二 → 问题三 | **放大，非因果** | 高频帧提高撞上 busy 窗口的概率；长回合并发增加缓冲积压 |
| 问题一 vs 问题二 | **不同轴** | 生命周期 / 分层 |
| 三者共同设计根因 | **同一族（设计判断，非事实断言）** | 三处都用"计数 / 顺序 / 存在性"代替显式身份与生命周期；缺的是同一个一等对象：Turn 与其运行时 |

**结论**：审计没有对"同源"下判断（它只审了三份文档）；本复核维持作者此前的判定——
**"同源"在架构层面成立（同一族设计缺陷），"同一个缺陷"不成立**。
逐条修三处 bug 会漏掉共性；只做一个抽象大重构会超出一次整改的可验证范围。
正确形态是：**共享回合模型为骨架 + 三条可独立验收的切口**。

---

## 7. 对审计本身的新发现（R1–R7）

| ID | 严重度 | 发现 | 证据（标识符锚点） | confidence |
|---|---|---|---|---|
| R1 | **medium** | N3 括号"用于 ask_user 路由"不成立；03 的更正句沿用该错误 | `desktop/src` 的 `toolUseId` 仅写入/解析、无消费者；`ask_user` 按 `session_id` 路由；`pendingToolCalls` 从未 set/get | high |
| R2 | low | A6 "`Agent.stream` 仅被调用一次"不准确 | `_stream_and_forward` 的 Phase 1 与 Phase 3 各调用一次 `_drain_stream`；单回合最多两次 `agent.stream` | high |
| R3 | **medium** | N4 "超时只在模型卡死时触发"过宽 | `Agent.stream` 的 `wait_for(msg_iter.__anext__())` 对"前台子智能体长时间无帧"同样会超时 | medium-high |
| R4 | **medium** | N1/A3 的证据基座是外部 transcript，未查产品自身库 | 产品库只读聚合：`Agent`=11、`Task`=0（本次已补齐，结论不变） | high |
| R5 | low | A2 的证据基座同样是外部 transcript | 产品库 `type='tool_result'`=0、`tool_call`=998（本次已补齐，结论不变） | high |
| R6 | **medium** | §6 "最应当先修 03 P0"未计入机制 B | §5.3 的 SDK 语义链；01-P0 与 03-B 是同一处改动 | medium-high |
| R7 | low | 审计全部用行号锚点（如 `agent.py:180`、`schemas.py:23`） | 与本项目"锚点用标识符/条款号"的纪律冲突；跨 commit 会漂移 | high |

**处置建议**：

- R1：已改 03 §3.3（字段无消费者、`ask_user` 按 `session_id` 路由）。
- R2/R6：并入整改设计——**先合并 01-P0 与 03-B**，并明确"单回合只允许一个读取器"。
- R3：已在 01 §2.2 补入限定——"前台/同步子智能体在无进度帧时仍可能触发 300 s 超时"，
  避免把 N4 读成无条件结论。
- R4/R5：已在 03 §5.1 补入产品库证据；README 的证据强度描述可同步上调。
- R7：后续文档与任务包统一改用标识符锚点；本报告已遵守。

---

## 8. 逐条处置状态（对 RESPONSE-MA1 的检查）

| 处置项 | 状态 | 复核说明 |
|---|---|---|
| A1–A12 accept | **正确** | 12 条均成立 |
| N1 accept（S5/S6 拆分） | **正确** | 01 已拆分，且方向被产品库锁定 |
| N2 accept（02 写入量） | **正确** | 02 已改为 `INSERT + UPDATE + COMMIT` |
| N3 accept（并升级） | **主体正确，归因需改** | "未用于身份"正确；"用于 ask_user 路由"错误，已改 03 |
| N4 accept | **已加条件** | 01 §2.2 已补"前台/同步子智能体仍可能触发"的限定 |
| D1 accept | **正确** | 03 已更正，但沿用的错误归因也已改正 |
| 排序调整（01-P0 与 03-B 合并） | **正确，且有新证据支持** | §5.3 的 SDK 证据链 |

---

## 9. 未决项（不得当作结论）

| 项 | 状态 | 闭合方式 |
|---|---|---|
| 机制 B 是否在真实会话中发生 | **未取证** | `_run_stream` 的 `done` 时刻 vs 子智能体完成时刻对照 |
| 前台/同步子智能体是否会被 300 s 超时打断 | **未取证** | 构造一个 >300 s 的前台 `Agent` 调用；或查 CLI 是否发 `task_progress` |
| 机制 A 与 B 在用户现场各占多少 | **不可判定** | 用户症状未提 busy toast → 倾向 B，仅为线索 |
| 问题二真机帧率/输入延迟 | **未测** | Chrome Performance trace |
| `session_runtime.py` 是否可复用 | **未读、未评审** | 整改设计前单独评审 |
| `tool_result` 通道是否有意关闭 | **待产品意图确认** | 见 P-F2 |

---

## 10. 复算命令（全部只读）

```bash
# 1) 问题三复现：临时库 + 桩 Agent + 产品原码路由
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/test_turn_desync.py

# 2) 产品库体量（只读，自证原库未改动）
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/analyze_sessions_db.py

# 3) 产品库工具名与后台标记（只读聚合，不输出正文）
.venv/Scripts/python.exe - <<'PY'
import sqlite3, json, collections
con = sqlite3.connect("file:.your_agent/sessions.db?mode=ro", uri=True)
cur = con.cursor()
print("types:", cur.execute("SELECT type, COUNT(*) FROM messages GROUP BY type").fetchall())
names, bg = collections.Counter(), collections.Counter()
for (content,) in cur.execute("SELECT content FROM messages WHERE type='tool_call'"):
    d = json.loads(content); names[d.get("tool")] += 1
    if d.get("tool") == "Agent":
        bg[repr((d.get("input") or {}).get("run_in_background"))] += 1
print("tools:", names.most_common(12)); print("agent background:", dict(bg))
print("tool_result rows:", cur.execute("SELECT COUNT(*) FROM messages WHERE type='tool_result'").fetchone()[0])
con.close()
PY

# 4) 完成判定与调用点
git grep -n "pending_subagents" -- your_agent
git grep -n "agent.stream(" -- your_agent
git grep -n "_drain_stream\|_stream_and_forward" -- your_agent

# 5) 前端身份字段与 busy 分支
git grep -n "toolUseId\|tool_use_id" -- desktop/src
git grep -n "busy" -- desktop/src/components/InputArea.tsx
git grep -n "React.memo\|memo(" -- desktop/src

# 6) SDK 共享缓冲区与续接回合语义
.venv/Scripts/python.exe -c "import inspect,claude_agent_sdk._internal.query as q; print(inspect.getsourcefile(q))"
```

---

## 11. 索引

| 文件 | 作用 |
|---|---|
| [`AUDIT-MA1.md`](AUDIT-MA1.md) | 被复核的独立审计报告 |
| [`RESPONSE-MA1.md`](RESPONSE-MA1.md) | 作者对审计的处置记录 |
| **本文件** | 对审计结论的第三层复核 |
| [`../01-subagent-lifecycle.md`](../01-subagent-lifecycle.md) | 问题一 |
| [`../02-thinking-flood-ui.md`](../02-thinking-flood-ui.md) | 问题二 |
| [`../03-message-turn-desync.md`](../03-message-turn-desync.md) | 问题三（含机制 A/B） |
| [`../README.md`](../README.md) | 交付说明与总表 |