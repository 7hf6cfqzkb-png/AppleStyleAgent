# 统一回合运行时 · 逐任务实现计划

> 规格：[2026-10-28-unified-turn-runtime-design.md](../specs/2026-10-28-unified-turn-runtime-design.md)
> 基线：`remediation/2026-10-25` @ `b4119e1`
> 约束：不读/不依赖 `your_agent/service/session_runtime.py`；不删改用户数据；不执行 `build_all.py`。

---

## Phase 1：生命周期（P1 + P3-B）

### T1.1 新增 `your_agent/core/turn_runtime.py`

- `SubagentState`：`key`、`name`、`started_at`、`tool_use_id`、`task_id`、`parent_tool_use_id`、`status`。
- `TurnState`：
  - `turn_id`、`prompt`、`client_msg_id`、`started_at`；
  - `subagents: dict[str, SubagentState]`、`task_index: dict[str, str]`；
  - `result_seen`、`error_seen`；
  - `begin_segment()`、`observe(msg)`、`running`、`is_finished()`、`describe_running()`、`abandon_running()`。
- `observe`：
  - `AssistantMessage` 的 `ToolUseBlock`（`name in {"Agent","Task"}`）→ 按 `block.id` 登记，并 `result_seen=False`；
  - `UserMessage` 的 `ToolResultBlock` → 按 `tool_use_id` 注销；
  - `TaskStartedMessage` / `TaskNotificationMessage` / `TaskUpdatedMessage` → 按 `tool_use_id`，缺省用 `task_id`，并维护 `task_index`；
  - `ResultMessage`：`result_seen = not running`；`is_error` → `error_seen=True`。
- `is_finished()`：`result_seen and not running`。**注意**：`result_seen` 表示"无在途任务时收到的结果帧"，不是"曾经收到过结果帧"。
- `TurnRuntimeRegistry`：同步的 `try_begin/end/is_busy/peek`；`try_begin` 发现 `task.done()` 时自动清空；模块级 `turn_runtimes`。
- 只用事件循环线程；临界区无 `await`，靠 asyncio 单线程保证原子性。

### T1.2 改造 `your_agent/core/agent.py`

- 增加 `self._queue`、`self._pump_task`、`_ensure_pump()`：
  - 懒启动（`stream()` 首次调用时），`async for msg in client.receive_messages()` → `queue.put`；
  - 正常结束/异常各放一个哨兵；`__aexit__` 取消并 join。
- `stream(prompt, state=None)`：
  - `state.begin_segment()`；清空队列残留；`await client.query(prompt)`；
  - 循环 `wait_for(queue.get(), idle_secs)` → `state.observe(msg)` → `yield msg` → `state.is_finished()` 返回；
  - 删除 `pending_subagents` 与 `== "Task"` 判断；
  - 超时异常携带 `state.describe_running()`。
- `run()` 改为基于 `stream()`，避免第二个读取器。
- `StreamIdleTimeoutError` 增加可选 `running` 描述参数，保留原 `timeout_secs` 属性。

### T1.3 改造 `your_agent/service/ws.py`

- 删除 `_streaming_sessions`、`_prompt_queues`；busy 判定改用 `turn_runtimes.try_begin(session_id, ...)`。
- `_run_stream` 接收 `state`，在开头 `turn_runtimes.bind_task(session_id, asyncio.current_task())`；`finally` 调 `turn_runtimes.end(session_id, state)`。
- `_stream_and_forward` / `_drain_stream` 增加 `state` 参数，传给 `agent.stream(prompt, state)`。
- WS 断开的 `finally` 对所有本连接持有的 session 调 `turn_runtimes.end(...)`。
- busy 分支发 `prompt_rejected`（Phase 1 先沿用 `busy` 帧，Phase 2 切换）。

### T1.4 测试

- 新增 `tests/test_turn_runtime.py`：假 SDK 客户端 + 脚本化消息。
  - 结果帧早到不结束；`task_notification` 后的续接结果才结束；
  - 连续两段 `stream()` 不串帧；
  - 超时文案含 `tool_use_id`。
- 运行 `pytest tests/test_agent.py tests/test_turn_runtime.py -q`。
- 运行 `repro/test_turn_desync.py`（4/4）。
- `git grep pending_subagents -- your_agent` 为空。

---

## Phase 2：回合契约（P3-A）

### T2.1 持久化

- `SessionManager._ensure_db`：`PRAGMA table_info(messages)` 缺 `turn_id` 时 `ALTER TABLE messages ADD COLUMN turn_id INTEGER`；`CREATE INDEX IF NOT EXISTS idx_messages_session_turn`。
- `save_message(..., turn_id=None, commit=True)` → 返回新行 `id`（`cursor.lastrowid`；`seq` 不需要回传，调用方从不使用，读回按 `(turn_id, seq)` 排序）。
- 新增 `save_user_message(session_id, content)`：用户行的 `id` 就是 `turn_id`，插入时不知道 id，因此 `INSERT(commit=False)` → `UPDATE messages SET turn_id = id` → `commit()`，三步同一事务。
- `get_session` 查询带 `turn_id`，`ORDER BY turn_id IS NOT NULL, turn_id, seq`。
- `MessageResponse.turn_id: int | None`。

### T2.2 协议

- `schemas.py`：`StreamMessage.type` 增加 `prompt_accepted`、`prompt_rejected`、`reasoning_delta`；增加 `turn_id: int | None`、`client_msg_id`、`reason`。
- `PromptRequest` 增加 `client_msg_id`、`include_reasoning`。

### T2.3 后端流程

- 严格顺序：校验 → `try_begin` → 持久化用户消息 → `prompt_accepted` → 启动流。
- busy：`prompt_rejected`，不写库。
- 所有出站帧带 `turn_id`；`save_message` 带 `turn_id`。
- `done` 帧带 `turn_id`；`error` 帧带 `turn_id`。

### T2.4 前端

- `types.ts`：`Message.turnId/seq/chunks`；`StreamPayload.turn_id/client_msg_id/reason/prompt_text`。
- `chatSlice.ts`：
  - `addMessageToSession` 按 `turnId` 归组插入（`insertByTurn`），晚到的旧回合帧不会落到新问题下面；
  - 新增 `pendingPrompts`（按 session）、`acceptPrompt`（校验 `client_msg_id`，用 pending 的草稿插入用户行）、`rejectPrompt`（**不插气泡**，写入 `rejectedPrompt` 供输入框消费）、`clearRejectedPrompt`；
  - `mergeThinking*` 改为 `chunks: string[]`，按 `(turnId, 回合尾部)` 归并；不再字符串线性累加；
  - `openSession` 映射 `turn_id`/`seq`。
- `InputArea.tsx`：
  - 发送时不再立即插入用户气泡；登记 `pendingPrompt {clientMsgId, text, sentText, attachments}`；等 `prompt_accepted` 插入，`prompt_rejected` 恢复草稿 + 附件 + toast；
  - 发送帧带 `client_msg_id`；旧 `busy` 帧归一化为 `prompt_rejected`；
  - 历史导航改为订阅回调写 `ref`（发送时读取），不再订阅整个 `messages` 数组。
- `MessageList.tsx`：`orderMessages` 先按 `turnId` 稳定分组（legacy `null` 在前、保持到达顺序），再对**全为回读行**的回合按 `seq` 排序；thinking 预览只取前 60 字符，不再 join 全文。

### T2.5 验收

- 改造 `repro/test_turn_desync.py`：busy 时无 Q2 行、收到 `prompt_rejected`（**R1–R6 全 PASS**）。
- 新增 `tests/test_turn_contract.py`：
  - `test_second_connection_is_rejected_while_session_busy` — 两个 WS 连接同一 session，第二个收到 `prompt_rejected{busy}`，且 DB 中 user 行只有 Q1；
  - `test_history_orders_legacy_rows_before_turns` — 临时库 + 无 `turn_id` 的旧行，回读顺序 = legacy → legacy → 回合内按 seq。
- 新增 `desktop/src/__tests__/turnStore.test.ts`（8 例）：ack 才插气泡、拒绝不落消息并回填草稿、`client_msg_id` 不匹配忽略、晚到帧回到本回合、thinking 按回合分块合并、`orderMessages` 排序。
- `cd desktop && npm run build` 通过；`npx vitest run` 30/30。

---

## Phase 3：推理分层与前端性能（P2）

### T3.1 后端

- `_drain_stream` 不再逐块 `save_message` thinking；累积到 `state.thinking_chunks`。
- `reasoning_delta` 100 ms 合并；`include_reasoning` 控制全文；否则 `chars + preview`。
- 回合结束写一行聚合 thinking（上限 64k，截断首尾 + 字符数）。
- `save_message` 增加 `commit` 控制；`UPDATE sessions` 每回合最多一次（批量写）。

**实现注记（实际落地）**

- 聚合行在 `_run_stream` 的 `finally` 写入，stop / error 回合同样保留（token 已花费）；
  `_thinking_row_content` 超过 `THINKING_ROW_LIMIT` 时保留 head 2k + tail，`chars` 记真实长度。
- `reasoning_delta` 只在 flush 时发送；首个块立即发（`last_flush = 0`），其余按 100 ms 合并，
  段末 / stop 强制 flush。发送失败只记 debug，不中断回合（聚合行仍会写）。
- **取舍**：assistant / tool 消息行仍逐行事务。逐行落库保留崩溃可恢复性，而生产噪声源
  是 723 块 thinking（1,446 事务）；把 thinking 收敛为「每回合一行、单事务」即消除 99% 的
  写放大。验收因此以「300 块 thinking → thinking 行 = 1」为准，而非全表事务计数。

### T3.2 前端

- `MessageList`：粘底判断（80px）+ "新消息"按钮；`React.memo` 消息组件。
- `chatSlice`：thinking 用 `chunks: string[]` + `join('')`；稳定 key（`turnId:kind:n`）。
- `InputArea`：不订阅 `messages`（T2.4 已完成）。

**实现注记（实际落地）**

- `applyReasoningDelta`：meta-only 帧只更新回合尾部 thinking 的 `chars` / `preview`，
  不复制文本；`include_reasoning` 帧才追加 `chunks`。**晚到的旧回合 delta** 走
  `appendToTurn`（与 `insertByTurn` 同策略），不会落到新问题下面。
- `ThinkingBlock`：折叠态显示 `thinking… · N 字符` + 尾部 60 字符；展开才 `join('')`。
- `MessageList`：`scrollHeight - scrollTop - clientHeight < 80` 才跟随；离开底部时
  只显示「↓ 新消息」，绝不回拽视口。
- `UserMessage` / `AssistantMessage` 使用 `React.memo`（store 每次只替换被更新的那一条）。

### T3.3 验收

- 300 块 thinking → thinking 写入事务 ≤2。
- 上滚 >80px 不被拽回。
- `npm run build`。

**验收记录（2026-10-28）**

- `tests/test_reasoning_budget.py`：300 块 thinking → **1 行聚合**、切片帧 ≤3、
  `include_reasoning` 两态（无 `text` / 全文可拼回）、超长行截断且 `chars` 为真实值。
- `repro/test_turn_desync.py` 适配 `reasoning_delta` 后 **R1–R6 全 PASS**。
- `npx vitest run` **33/33**；`npx tsc --noEmit` 通过；`npm run build` 通过。
- 全量 pytest：**215 passed** / 13 既有环境性失败（配置/.env、chmod、真实用户库、
  `/sessions/{id}/stop` 405、标题截断），与基线同类，非本次引入。

---

## 提交边界

| 提交 | 内容 |
|---|---|
| C1 | `core/turn_runtime.py` + `agent.py` + `ws.py` 生命周期 + 测试 |
| C2 | DB/协议/前端 turn_id + 拒绝可见化 + 测试 |
| C3 | thinking 聚合 + 前端性能 + 构建 |

每个提交前：只 `git add` 白名单文件；凭据扫描；不提交用户数据/安装器/无关文件。