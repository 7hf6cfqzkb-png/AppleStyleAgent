# 统一回合运行时（Turn Runtime）设计规格

> 状态：**已批准的设计规格**
> 日期：2026-10-28 · 基线：`remediation/2026-10-25` @ `1b4a918`
> 来源设计：会话计划 `parallel-yawning-hearth.md` ·
> 证据链：[运行时复盘](../review/2026-10-28-runtime-postmortem/README.md)
> 本文只定义**设计与契约**；逐任务实现步骤由 `writing-plans` 生成。

---

## 1. 背景

三个独立复盘的结论指向同一族设计缺陷：

| 问题 | 现象 | 直接根因 |
|---|---|---|
| P1 子智能体生命周期 | 子智能体运行期无输出；完成后报告一次性灌入；回合提前"完成" | `Agent.stream()` 用 `pending_subagents` **计数**猜完成；只认工具名 `Task`，真实负载是 `Agent` |
| P2 thinking 洪水 | 翻历史被拽回底部；输入卡顿；长会话越用越卡 | 推理与对话共用通道/数组/表/滚动区；每块一次 `INSERT + UPDATE + commit`；前端无粘底/memo/分片 |
| P3 回复错位 | 每次请求都在回答上一次；刷新后仍错位 | 机制 A：busy 先落库后拒绝 + 乐观回显不回滚 + 无回合归属；机制 B：P1 过早返回 → 续接回合积压 → 永久落后一回合 |

共同设计根因：**用计数、到达顺序、存在性代替显式的身份与生命周期**。
缺的一等对象是 **Turn（回合）及其运行时**。

---

## 2. 目标与非目标

### 目标

1. 子智能体完成判定基于 `tool_use_id` 身份，不再依赖工具名、计数或超时兜底。
2. 每个用户提问对应一个显式回合；回答、工具调用、推理都归属到该回合。
3. 流式期间的追问要么被**可见地拒绝**，要么进入明确队列；绝不出现"库里有、模型没收到、界面显示已发送"。
4. 推理与对话在传输、持久化、渲染三层分离；GUI 交互不被推理体量拖垮。
5. 三条切口可**独立验收、独立回滚**。

### 非目标

- 不重写 Agent/SDK 封装层之外的模型调用逻辑。
- 不做多用户/多租户；仍是本机单用户。
- 不在本规格内实现"提问排队"（只预留契约；首版选择拒绝）。
- 不读取、不依赖、不复用工作树中的 `your_agent/service/session_runtime.py`。
- 不删除、不改写任何既有会话或消息。

---

## 3. 架构

```
Agent（每 session 一个；拥有 SDK 连接）
   ├─ 单一长驻泵：client.receive_messages() → asyncio.Queue
   └─ 只在 Agent 关闭时取消；不在第一个结果帧返回
   │
   ▼
TurnRuntimeRegistry（应用级，按 session_id 索引）
   └─ TurnRuntime（每 session 一份，跨连接共享）
        ├─ 状态机：IDLE → STARTING → STREAMING → DRAINING → FINALIZING → IDLE
        ├─ turn_id 分配与 busy 判定（session 级）
        ├─ 子智能体登记表 subagents: dict[tool_use_id, SubagentState]
        ├─ 帧路由：每帧打 turn_id；订阅者广播
        └─ 回合边界：ResultMessage.success 且登记表为空
   │
   ├─► WS 帧：{type, session_id, turn_id, ...}
   └─► SessionManager：单条用户消息 + 回合末聚合写
```

**职责边界**

- `Agent`：连接、发送 prompt、单一长驻泵、空闲超时。**不判断回合结束**。
- `TurnRuntime`：回合身份、busy、登记表、帧标注、结束判定、订阅广播。
- `ws.py`：把运行时帧翻译成协议帧并持久化；不自行推断回合边界。
- `SessionManager`：带 `turn_id` 的写入与按回合排序的回读。

**关键约束**：运行时由应用持有，**不是** `ws_chat` 的局部变量。
连接只是订阅者；重连/第二窗口不能绕过 busy 守卫。

---

## 4. 核心数据结构

```python
Status = Literal["running", "done", "abandoned"]

class SubagentState(TypedDict):
    tool_use_id: str
    name: str                     # "Agent" / "Task" / 未来别名
    started_at: float
    parent_tool_use_id: str | None
    status: Status

class TurnState(TypedDict):
    turn_id: int                  # 用户消息行 id（全局唯一、单调）
    prompt: str
    client_msg_id: str | None     # 前端幂等/对账用
    started_at: float
    subagents: dict[str, SubagentState]
    result_seen: bool
    error_seen: bool
    reasoning_chars: int

class TurnRuntime:
    session_id: str
    state: Literal["idle", "starting", "streaming", "draining", "finalizing"]
    active: TurnState | None
    events: asyncio.Queue         # Agent 泵填充
    subscribers: set[asyncio.Queue]
    lock: asyncio.Lock            # start/stop 串行化
```

---

## 5. 契约

### 5.1 回合定义

**一个产品回合 = 一次被接受的用户提问**，从 `prompt_accepted` 到 `done`。
SDK 的一次 `ResultMessage` 只是回合内的一个片段；后台子智能体完成触发的**续接片段**
属于同一产品回合，共享同一 `turn_id`。

### 5.2 WS 入站

```jsonc
{ "type": "prompt", "session_id": "...", "content": "...",
  "client_msg_id": "uuid", "include_reasoning": false }
```

`client_msg_id` 由前端生成；用于对账 `prompt_accepted` / `prompt_rejected`。
`include_reasoning` 默认 `false`：只下发推理预览；`true` 时下发全文。

### 5.3 WS 出站

```jsonc
{ "type": "prompt_accepted", "session_id": "...", "turn_id": 42,
  "client_msg_id": "uuid" }

{ "type": "prompt_rejected", "session_id": "...", "turn_id": null,
  "client_msg_id": "uuid", "reason": "busy" | "stopped", "prompt_text": "..." }

{ "type": "text" | "tool_call" | "tool_result" | "thinking",
  "session_id": "...", "turn_id": 42, ... }

{ "type": "reasoning_delta", "session_id": "...", "turn_id": 42,
  "chars": 1234, "preview": "…", "text": "…" }   // text 仅 include_reasoning=true

{ "type": "done", "session_id": "...", "turn_id": 42 }
```

- 除 `prompt_rejected` 外，所有出站帧必须带 `turn_id`。
- `prompt_rejected` **不落库**；前端把 `prompt_text` 放回输入框并提示。
- 旧的 `{"type":"busy"}` 帧由 `prompt_rejected(reason="busy")` 取代，不再发出。
- 兼容：旧客户端忽略未知字段；旧 `thinking` 帧仍可渲染。

### 5.4 DB

```sql
-- 幂等迁移（PRAGMA table_info(messages) 缺列时执行）
ALTER TABLE messages ADD COLUMN turn_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_messages_session_turn
    ON messages(session_id, turn_id, seq);
```

- `turn_id` 可空；旧行为 `NULL`，不回填、不改动。
- 回读顺序：`ORDER BY turn_id IS NOT NULL, turn_id, seq`（旧行在前，新回合按 id 递增）。
- 用户消息在 busy 判定通过后写入；其 `id` 即 `turn_id`。
- 回合内其余消息写入时携带该 `turn_id`。

### 5.5 前端类型

```ts
type TurnId = number | null;
interface Message { id: string; turnId: TurnId; seq: number; /* ... */ }
interface WSMessage { type: string; session_id: string; turn_id: TurnId; /* ... */ }
```

`desktop/src/types.ts` 与 `your_agent/service/schemas.py` 的 `Literal` 必须同步修改
（项目既有规则：前端枚举变更必须同步后端 Pydantic 类型）。

---

## 6. 切口 1：生命周期（P1 + P3-B）

### 6.1 登记与注销

| 事件 | 动作 |
|---|---|
| `AssistantMessage` 内 `ToolUseBlock`，`name in {"Agent","Task"}` | 以 `block.id` 登记为 `running` |
| `task_started` 帧（`SystemMessage`） | 若带 `tool_use_id` 且未登记，补登记 |
| `task_notification` / 终态 `task_updated` | 按 `task_id` / `tool_use_id` 标 `done` |
| `UserMessage` 内 `ToolResultBlock` | 按 `tool_use_id` 标 `done`（兜底通道） |
| 用户停止 | 所有 `running` 标 `abandoned` |

**不接受**：用工具名计数、用 300 s 超时推断完成、只看有没有 `ResultMessage`。

### 6.2 回合边界

```
收到 ResultMessage（任何 subtype）:
    若 subagents 中存在 running:
        result_seen = False        # 这是片段边界，不是回合边界
        进入 DRAINING，继续消费（不返回）
    否则:
        result_seen = True
        进入 FINALIZING
收到 ResultMessage.is_error:
    error_seen = True
新登记一个子智能体:
    result_seen = False            # 新工作使先前的完成信号失效
```

**`result_seen` 的语义是「在没有在途任务时收到了结果帧」，不是「曾经收到过结果帧」。**
这一点必须写死：若把早到的结果帧记成 `True`，那么最后一个子智能体通过
`task_notification` 注销的瞬间，`result_seen and not running` 会立刻成立，
回合会在续接正文与续接结果帧到达之前收尾 —— 这正是要修的缺陷换了个位置复现。

**边界在每个事件后重新求值**：`result_seen and not any(running)`。
`task_notification` 本身**不**结束回合：它只注销登记；回合并未完成，
必须等到 CLI 为唤醒父回合而生成的续接结果帧。若续接帧始终不来，
由空闲超时兜底（报错文案带登记表），而不是把「通知已到」当成「回合已完」。

DRAINING 期间到达的续接片段（正文、工具、结果）继续标注同一 `turn_id`。

### 6.3 长驻泵

- `Agent` 启动后创建**一个**后台任务：`async for msg in client.receive_messages(): queue.put(msg)`。
- `stream()` 只是「发送 prompt + 从队列取到回合结束」，不再创建新的消息生成器。
- 泵的生命周期 = Agent 连接生命周期；关闭 Agent 时取消并 join。
- 队列无界或大容量（≥ 1024），不使用 SDK 的 100 槽缓冲区作为回合边界。

### 6.4 超时

保留空闲超时，但语义改为「本回合在 `idle_secs` 内没有任何帧」。
异常信息必须包含：`turn_id`、每个 running 子智能体的 `tool_use_id`、`name`、已运行秒数。
不再输出无信息的计数值。

### 6.5 单回合内的 `[QUESTIONS]` 续接

`_stream_and_forward` 现有 Phase 1 / Phase 3 两次 `_drain_stream` 必须共享同一个
`turn_id` 与同一个运行时；Phase 3 不再新开读取器。

### 6.6 验收判据

1. 假 SDK 流：`ToolUseBlock("Agent")` → `ResultMessage.success` → 断言**不返回** →
   `task_notification` → 续接正文 + 第二个 `ResultMessage.success` → 断言返回，
   且全部帧 `turn_id` 相同。
2. 连续两次 `stream()`：第二次不得读到第一次的任何残留帧。
3. `git grep pending_subagents` 为空；`Agent.stream()` 内无 `== "Task"` 名称判断。
4. 既有 `repro/test_turn_desync.py` 仍 4/4。
5. 前台/同步子智能体：无帧且超时 → 异常文案含登记表内容。

---

## 7. 切口 2：回合契约与拒绝可见化（P3-A）

### 7.1 接收流程（严格顺序）

```
1. 校验 session 存在
2. runtime.start(prompt) 拿锁
3. 若 runtime.state != idle → prompt_rejected(busy)，不写库，返回
4. 持久化用户消息（commit）→ turn_id = 新行 id
5. runtime 进入 streaming，回 prompt_accepted
6. 发送 prompt 给模型，开始转发
```

**被否决的顺序**：先 `save_message` 再判 busy（现行为，机制 A 的源头）。

### 7.2 前端

- 发送时**不再**先插入乐观气泡；收到 `prompt_accepted` 才插入（带 `turnId`）。
- 收到 `prompt_rejected`：清空 pending 状态、把 `prompt_text` 放回输入框、toast 提示。
- 输入框在等待 ack 期间保持内容（用户可继续编辑）；ack 后清空。
- `InputArea` 不再订阅整个 `messages` 数组；历史导航在按键事件里用
  `useChatStore.getState()` 读取。

### 7.3 渲染与回读

- 实时：`addMessageToSession` 按 `turnId` 归组；同一回合内追加到该组末尾。
- 回读：服务端按 `(turn_id, seq)` 排序；前端不再二次排序。
- 旧数据：`turnId === null` 的消息按 `seq` 顺序组成 legacy 组。

### 7.4 多连接

- `TurnRuntimeRegistry` 应用级持有运行时；同一 `session_id` 的第二个连接
  订阅同一运行时。
- 第二条连接在 streaming 期间提交 prompt → 同样 `prompt_rejected(busy)`。
- 断开连接只移除订阅者，不取消回合；重连后通过历史接口补齐已持久化内容。

### 7.5 验收判据

1. `test_turn_desync.py` 改造后：Q2 流式期间发送 → `prompt_rejected` →
   **DB 无 Q2 行** → 刷新后 Q2 不显示。
2. 两个 WS 连接对同一 session 并发提交：第二个被拒。
3. 回读构造 Q1/A1/Q2/A2：顺序正确，assistant 均挂在各自 `turn_id`。
4. 旧库 175 个会话（`turn_id` 全 NULL）顺序与改造前一致。
5. `npm run build` 通过；后端测试全绿。

---

## 8. 切口 3：推理分层与前端性能（P2）

### 8.1 后端

| 项 | 设计 |
|---|---|
| 传输 | thinking 不再逐块发全文；`reasoning_delta` 每 100 ms 合并一次，携带 `chars` + `preview`（≤200 字符）；`include_reasoning=true` 才带全文 |
| 持久化 | 回合内累积；回合结束写**一行**聚合 `thinking`（超过 64k 字符则截断，保留首尾 + 字符数）；thinking 相关事务 ≤2 |
| 事务 | 用户消息 1 次；工具/正文沿用现有写入但 `UPDATE sessions` 每回合最多 1 次；不因 thinking 触发提交 |
| 兼容 | 旧 `thinking` 帧仍渲染；聚合行沿用 `type='thinking'` |

### 8.2 前端

| 项 | 设计 |
|---|---|
| 粘底 | 仅当 `scrollHeight - scrollTop - clientHeight < 80` 时自动滚动；否则显示"新消息"按钮 |
| 分片 | `mergeThinking` 使用 `chunks: string[]` + `join('')`，禁止线性字符串累加 |
| 稳定 key | `${turnId}:${kind}:${n}`；禁止 `Date.now()+Math.random()` 参与 key |
| 渲染隔离 | 消息组件 `React.memo`；折叠态只渲染摘要（前 60 字符 + 块数/字符数） |
| 输入解耦 | `InputArea` 不订阅 `messages`；事件时读取 store |
| 虚拟化 | 后置项；先以 memo + 折叠达标，仍不达标再引入虚拟列表 |

### 8.3 验收判据

1. 一轮 300 块 thinking：thinking 写入事务 ≤2；落库字符数 ≤ 上限（64k）。
2. 向上滚动 >80px 后 3 秒内无自动滚动；回到底部恢复跟随。
3. 流式期间输入 100 字符，P95 输入延迟 <50 ms（Chrome Performance trace）。
4. `desktop/src` 消息组件均 `React.memo`；`mergeThinking` 无字符串累加。
5. `npm run build` 通过。

---

## 9. 错误处理与状态机

| 事件 | 行为 |
|---|---|
| 模型/传输异常 | `error` 帧（带 `turn_id`）→ 写已累积内容 → `done` → IDLE |
| 空闲超时 | `error` 帧含登记表快照 → 标记 running 子智能体 `abandoned` → IDLE |
| 用户停止 | 取消当前回合 → 已收内容落库 → `done` → IDLE；子智能体标 `abandoned` |
| WS 断开 | 仅移除订阅者；回合继续；重连后回读历史 |
| 进程重启 | 无活动回合；历史完整；`turn_id` 为空的旧行正常渲染 |
| 持久化失败 | 回合继续，但发 `error` 帧；不静默吞掉 |

---

## 10. 决策记录

| # | 决策 | 理由 | 被否决项 |
|---|---|---|---|
| D1 | 完成判定用 `tool_use_id` 登记表 | 身份可查询、可诊断、可恢复 | 计数/工具名/超时猜测 |
| D2 | 每会话一个长驻泵 | 消除跨回合缓冲区残留 | 每次 `stream()` 新开生成器 |
| D3 | `turn_id` 一等契约 | 回合归属贯穿 WS/DB/前端 | 按到达顺序追加 |
| D4 | 拒绝不落库，文本回输入框 | 不制造"看起来发过"的历史 | 落库标 rejected |
| D5 | 前端等 `prompt_accepted` 再渲染用户气泡 | 消除乐观回显与数据库的分叉 | 乐观回显 + 回滚 |
| D6 | `turn_id` 用 `messages.id`（INTEGER） | 天然单调、免额外计数器；排序正确 | TEXT 形式的 UUID（排序与索引更差） |
| D7 | thinking 按回合聚合 | 事务数与传输量都降一个量级 | 仅前端节流 |
| D8 | `session_runtime.py` 不读不复用 | 归属不明，不在本次范围 | 直接复用/覆盖 |

---

## 11. 风险与边界

| 风险 | 处置 |
|---|---|
| SDK/CLI 不提供 `task_*` 帧 | 双通道登记：`ToolUseBlock` + `UserMessage(ToolResultBlock)`；pin SDK 版本并在测试中断言 |
| 前台子智能体长时间无帧 | 超时保留；文案含登记表；产品库 8/11 为后台，0 前台，边界写入文档 |
| 重连/多窗口 | 运行时应用级；连接只订阅 |
| 旧库迁移 | 仅 `ADD COLUMN` + `CREATE INDEX IF NOT EXISTS`；不回填不删改 |
| 用户数据 | 测试只用临时库；不删除既有会话/消息 |
| 构建红线 | 不执行 `build_all.py`；前端改动后只跑 `npm run build`；不运行安装器 |
| 真机性能未测 | 验收用 Chrome trace；真机 FPS 作为交付后现场观测项 |

---

## 12. 实施顺序

```
Phase 1  切口 1：TurnRuntime + 长驻泵 + 登记表        ← P1 + P3-B
Phase 2  切口 2：turn_id 全链路 + 拒绝可见化          ← P3-A
Phase 3  切口 3：推理分层 + 前端性能                  ← P2
```

- Phase 1 不改 DB/前端契约（仅内部 `turn_id` 占位）。
- Phase 2 依赖 Phase 1 的 `turn_id` 分配。
- Phase 3 依赖 Phase 1 的回合聚合点，不依赖 Phase 2 的 UI。
- 任一阶段失败可单独回滚。

---

## 13. 验证入口

```bash
.venv/Scripts/python.exe -m pytest tests/test_agent.py tests/test_turn_runtime.py -q
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/test_turn_desync.py
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/analyze_sessions_db.py
cd desktop && npm run build
git grep -n "pending_subagents" -- your_agent
git grep -n "turn_id" -- your_agent desktop/src
```

---

## 14. 未决项

1. **提问排队**：本规格首版选择拒绝；队列语义（上限、取消、重排）留待后续规格。
2. **思考全文的实时展开**：首版通过 `include_reasoning` 开关；回合结束后从历史行读取。
3. **真机 FPS / 子进程内续接回合打点**：需运行产品，不在本规格验收范围。
4. **`session_runtime.py` 的归属**：另案评审，不在本规格内。