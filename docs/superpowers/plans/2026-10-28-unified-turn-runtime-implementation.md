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
- `save_message(..., turn_id=None)` → 返回 `(id, seq)`（用 `cursor.lastrowid` + `SELECT`，或 `RETURNING`）。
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

- `types.ts`：`Message.turnId`、`seq`；`StreamPayload.turn_id/client_msg_id`。
- `chatSlice.ts`：
  - `addMessageToSession` 按 `turnId` 归组插入；
  - 新增 `acceptPrompt(sessionId, turnId, clientMsgId, text)` 与 `rejectPrompt(...)`；
  - `openSession` 映射 `turn_id`，按服务端顺序直接渲染。
- `InputArea.tsx`：
  - 发送时不再立即插入用户气泡；记录 `pendingPrompt`；等 `prompt_accepted` 插入，`prompt_rejected` 恢复文本 + toast；
  - 删除"backend queues"注释与 `busy` 分支，改 `prompt_rejected`；
  - 历史导航改为事件时 `useChatStore.getState()` 读取，不订阅 `messages`。
- `MessageList.tsx`：按 `turnId` 分组；legacy `null` 按 `seq`。

### T2.5 验收

- 改造 `repro/test_turn_desync.py`：busy 时无 Q2 行、收到 `prompt_rejected`。
- 新增 WS 双连接测试（TestClient/httpx 或直接调用 router 依赖）：第二个连接被拒。
- 构造 Q1/A1/Q2/A2 回读顺序断言。
- 旧库兼容：临时库 + 无 `turn_id` 的旧行。
- `cd desktop && npm run build`。

---

## Phase 3：推理分层与前端性能（P2）

### T3.1 后端

- `_drain_stream` 不再逐块 `save_message` thinking；累积到 `state.thinking_chunks`。
- `reasoning_delta` 100 ms 合并；`include_reasoning` 控制全文；否则 `chars + preview`。
- 回合结束写一行聚合 thinking（上限 64k，截断首尾 + 字符数）。
- `save_message` 增加 `commit` 控制；`UPDATE sessions` 每回合最多一次（批量写）。

### T3.2 前端

- `MessageList`：粘底判断（80px）+ "新消息"按钮；`React.memo` 消息组件。
- `chatSlice`：thinking 用 `chunks: string[]` + `join('')`；稳定 key（`turnId:kind:n`）。
- `InputArea`：不订阅 `messages`（T2.4 已完成）。

### T3.3 验收

- 300 块 thinking → thinking 写入事务 ≤2。
- 上滚 >80px 不被拽回。
- `npm run build`。

---

## 提交边界

| 提交 | 内容 |
|---|---|
| C1 | `core/turn_runtime.py` + `agent.py` + `ws.py` 生命周期 + 测试 |
| C2 | DB/协议/前端 turn_id + 拒绝可见化 + 测试 |
| C3 | thinking 聚合 + 前端性能 + 构建 |

每个提交前：只 `git add` 白名单文件；凭据扫描；不提交用户数据/安装器/无关文件。