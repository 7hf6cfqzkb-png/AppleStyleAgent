# 问题三：长任务期间追问，回复落在错误的问题下面

> 状态：**已复现（自动化测试 4 条判据全 PASS）；另有两条候选机制未排除，见 §6**
> 取证日期：2026-10-28 · 代码基线：`1b4a918`
> 本文与 `01-subagent-lifecycle.md`、`02-thinking-flood-ui.md` 同批交付，供独立审核。

---

## 0. 用户原话拆成三个可判定的事实

> "执行一个耗时比较长的任务时……我等一会感觉子智能体应该执行完成了后，发个消息问进度，
> 窗口才会滚动显示消息，而且不是我当前请求的回复，而是它本该在子智能体完成之后自动发的消息。
> 而后的每次请求，也都是对上一次短回复。"

| # | 陈述 | 性质 |
|---|---|---|
| F1 | 等待期间窗口几乎不动 | 符合预期（子智能体执行时上游不吐帧），**不是缺陷** |
| F2 | 发消息后，新出现的内容是"回合 1 的后半段"，不是对新问题的回答 | **缺陷，已复现** |
| F3 | 此后每次请求都像在回答上一个问题 | **缺陷，F2 的持续化**，见 §4、§5 |

关键点在于：F2 不是"渲染延迟"。**那条回答对应的提问根本不是用户刚发的那条。**
它之所以出现在新问题下面，是因为界面里没有任何东西能区分"这是第几回合的帧"。

---

## 1. 结论（一句话）

**整条链路没有"回合身份（turn_id）"这个概念。** 由此产生**两条互相独立的错位机制**：

**机制 A —— 同一回合内的拒绝（§2 已自动化复现）**

- 后端：新提问在流式期间到达 → **拒绝**（发 `busy`），但**在拒绝之前已经把它写进了数据库**；
- 模型：**从未收到**这条被拒绝的提问；
- 前端：往回推的帧一律**追加到数组末尾**，而用户的提问刚刚被追加在末尾 → 上一回合的尾巴自然落在新问题下面；
- 数据库：`seq` 也是按到达顺序递增，所以**刷新页面后错位依然存在**。

**机制 B —— 跨回合的缓冲积压（§5.1 代码级可判定；由问题一直接引发）**

- 带后台子智能体的回合，会在**启动回执**处就被判定结束（`pending_subagents` 恒为 0）；
- 子智能体真正完成时，SDK 产生一个**续接回合**，但没有任何消费者在读，它连同后续帧一起积压在
  客户端共享缓冲区里；
- 用户下一次提问才打开新读取器 → **先把上一次的续接回合当作本次的回答显示出来**，
  并在这个**过期的**结果帧上结束本回合；本次提问的真正回答留到再下一次。
- 结果是**永久落后一回合**，与用户"而后的每次请求，也都是对上一次短回复"逐字吻合。

两条机制的**共同点**：回合边界都没有被显式表达 —— 一条靠"流是否还在跑"猜，
另一条靠"第一个结果帧"猜。

---

## 2. 复现（真实产品代码，仅在 SDK 边界打桩）

### 2.1 方法

`repro/test_turn_desync.py`：

- 用**产品真实代码**起服务：`your_agent.service.ws.create_ws_router(真实 SessionManager)`
  + 真实 SQLite 表结构 + 真实 `_stream_and_forward` / `_drain_stream` / `format_sdk_message`；
- 只在 SDK 边界替换 `Agent` 类，模拟一次"慢子智能体"回合：
  先出 thinking 块 → 睡 1.2 秒 → 出最终正文 → `ResultMessage`；
- 测试在收到**第一个 thinking 帧**后立刻发送 Q2（模拟"等了一会儿去问进度"）；
- 不联网、不碰 `.your_agent/`，数据库落在系统临时目录，退出即删。

### 2.2 实测输出（`evidence/turn-desync-repro.txt`，逐字照录）

> 略去首两行第三方库弃用警告与分隔线；每次运行的绝对时间戳与随机 session_id 会不同，
> 但四条判据的结论不变。

```
出站帧时间线（t = 相对 Q1 发出的秒数）
  t= 0.069s  status       running=True
  t= 0.069s  thinking     T1 正在等待子智能体……
  t= 0.094s  busy         {"type": "busy", "session_id": "sess_desync_29549154"}
  t= 1.309s  assistant    [A1] 子智能体完成后的自动汇报
  t= 1.317s  status       running=False
  t= 1.317s  done         {"type": "done", "session_id": "sess_desync_29549154", "multi_select": false}

  ★ Q2 发出于 t=0.069s

数据库回读（刷新页面时前端拿到的顺序）
  seq=1   user      text      Q1：启动一个很长的子智能体任务
  seq=2   assistant thinking  T1 正在等待子智能体……
  seq=3   user      text      Q2：子智能体跑完了吗？进度如何？
  seq=4   assistant text      [A1] 子智能体完成后的自动汇报

判据
  C1 Q2 收到 busy 帧            : PASS  (busy @ t=0.094s)
  C2 Q2 仍写入数据库            : PASS  (user 行=2 条)
  C3 模型从未收到 Q2            : PASS  (Agent 实收 prompt=1 条)
  C4 A1 正文晚于 busy 到达      : PASS  (A1 @ t=1.309s > busy @ t=0.094s)

  结论：四条判据全部成立 —— 缺陷可复现。
```

### 2.3 判据逐条解释

| 判据 | 含义 | 代码位置 |
|---|---|---|
| C1 | 流式期间的新提问被**拒绝**，不排队、不打断 | `ws.py` · `ws_chat` 内的 `if new_session_id in _streaming_sessions: … send busy; continue` |
| C2 | 拒绝发生在**持久化之后**，所以提问"看起来发出去了" | 同一分支：`save_message(new_session_id, "user", "text", prompt_text)` 在其上方 |
| C3 | 模型侧**永远不知道**这条提问存在 | `Agent.stream(prompt)` 只被调用一次 |
| C4 | 上一回合的正文在**新提问之后**才到达 | 帧顺序即渲染顺序（见 §3） |

**C2 是最要命的一条**：它让"发送失败"对用户不可见 —— 消息出现在对话里，
只有一瞬的 toast，之后再也没有任何痕迹表明它没被处理。

### 2.4 界面上的因果链（把 C4 翻译成用户看到的东西）

1. 用户按回车 → `InputArea` 立刻**乐观回显** Q2（见 §3.1）；
2. 后端回 `busy` → 前端只弹一个 toast，**不删除回显**；
3. 1.2 秒后 `[A1]` 到达 → 前端把它**追加到数组末尾**（Q2 之后）；
4. 于是 A1 渲染在 Q2 下面，读起来就是"对 Q2 的回答"——但它是回合 1 的尾巴。

---

## 3. 前端代码路径（逐条可核对）

### 3.1 发送：流式期间按钮**没有被禁用**

`desktop/src/components/InputArea.tsx`：

```tsx
<button
  onClick={handleSubmit}
  disabled={!value.trim()}      // ← 只按"内容为空"禁用，与 streaming 无关
```

`handleSubmit` 本身也没有 `if (streaming) return` 的分支；
回车键走 `TextInput`（`disabled={false}`）同样直达 `handleSubmit`。
紧接着先乐观回显、再发 WS：

```tsx
addMessage(sid, { id: Date.now()...., type: 'assistant', text: sentText, role: 'user', ... })
...
send({ type: 'prompt', text: sentText, session_id: sid, ... })
```

**对比**：同一文件里附件/图片/语音按钮都是 `disabled={streaming || uploading}`，
只有"发送"没有。这不是有意设计，更像漏改。

### 3.2 前端对 `busy` 的处理：只弹 toast

```tsx
if (msg.type === 'busy') {
  console.debug('[WS] busy session=%s — prompt refused while streaming', msg.session_id)
  showToast('当前正在生成，请稍候或点停止', 'info')
  return
}
```

没有：回滚乐观回显、把消息标记为"未发送"、或进入"排队"状态。
用户的输入看起来被接受了，实际上被丢弃了（除了数据库里那一行）。

### 3.3 接收：一律追加到末尾，没有回合归属

```tsx
const newMsg = { id: ..., type: msg.type, text: msg.text || '', /* ... */ }
if (msgSessionId) state.addMessageToSession(msgSessionId, newMsg)
else state.addMessage(newMsg)
```

store 侧：

```ts
addMessageToSession: (sessionId, msg) => {
  const updated = [...sessionMsgs, msg]     // 纯追加
  ...
}
```

服务端帧里**没有任何可以判断"这是哪一回合"的字段**：`StreamMessage` **有** `tool_use_id`
（`StreamMessage.tool_use_id`），但该字段在前端**只被写入和解析、没有任何消费者**
（`toolUseId` 仅出现在 `types.ts` 的字段声明、`InputArea` 的消息构造、`chatSlice` 的历史解析；
`ask_user` 实际按 `session_id` 路由）。同时它**没有 `turn_id`**。前端即使想归属也无从归属。

> 更正（审计 D1）：本文初版写"没有 `tool_use_id`"，不准确。字段存在、且未被用于回合归属——
> 这反而更说明问题：身份键已经躺在协议里了，却没有用来回答"这是谁的第几回合"。
>
> 再更正（复核 R1）：审计 N3 的括号写作"用于 ask_user 路由"，经复核**不成立**——
> 该字段在前端无消费者，`ask_user` 按 `session_id` 路由。本句初版沿用了审计的表述，现已改正。

### 3.4 重新加载也救不回来

C2 的 `seq=3` 说明被拒绝的提问已经进入持久化消息流，且排在回合 1 的 thinking（seq=2）
与正文（seq=4）之间。刷新后按 `seq` 渲染，错位一模一样。

---

## 4. 为什么"此后每次都是回答上一个"

F3 有**两条独立成因**，分别对应机制 A 与机制 B。

### 4.1 机制 A 下的两个叠加因素（单回合内）

1. **上下文断层**：被拒绝的提问只存在于数据库，不在模型上下文里。
   下一轮模型看到的是 `Q1 → A1 → Q3`，**中间少了 Q2**。
   它会把 Q3 当成对 A1 的跟进，于是回答"上一个话题"。
2. **视觉错位**：上一回合的尾巴总在新问题之后到达（C4），
   用户看到的最后一条回答永远是"上一回合"的。

### 4.2 机制 B 下的确定性落后（跨回合，见 §5.1）

这不是"模型理解错了"，而是**帧的消费顺序错了一格**：

- 每个 `Agent.stream()` 调用都是对**同一条共享缓冲区**新开的读取器；
- 每个读取器都在"读到的第一个 `ResultMessage.success`"处结束；
- 上一次残留的结果帧总是排在下一次输出之前。

于是 `turn N` 的读取器永远消费 `turn N-1` 的尾巴并在此结束，`turn N` 自己的输出留给
`turn N+1` —— **系统性的、可预测的、永久的一回合延迟**，与模型能力无关。

两者都指向同一个缺失：**没有回合身份，就没有"这条回答属于哪一问"的判定依据。**

---

## 5. 根因（架构视角）

| # | 根因 | 证据 |
|---|---|---|
| R1 | **协议里没有 turn_id** | `StreamMessage` 有 `tool_use_id` 但无 `turn_id`；DB `messages` 表无 `turn_id` 列 |
| R2 | **"拒绝"与"已接受"对用户不可区分** | 先 `save_message`，后 `busy`（C2） |
| R3 | **会话状态机只有两态**（streaming / idle），而真实需要三态：idle / 我的回合在跑 / 别的回合在跑且我插了话 | `_streaming_sessions` 是 `set[str]`，只记"在跑" |
| R4 | **串行化守卫的作用域错了**：`_streaming_sessions` 与 `_prompt_queues` 都是 `ws_chat` 的**局部变量**，即**连接级**，而它要保护的是**会话级**资源 | 见下 |
| R5 | **回合边界靠"第一个结果帧"猜**：`Agent.stream()` 在第一个 `ResultMessage.success` 即返回，而 SDK 明确支持"结果帧到达时后台任务仍在跑"，且完成时会唤醒一个**续接回合** | §5.1 |
| R6 | **每个提示新开一个读取器**：`Agent.stream()` 每次调用都新建 `receive_messages()` 生成器，读取同一条**跨回合保留**的共享缓冲区；关闭生成器不排空缓冲区 | §5.1 |

R4 值得单列：`_streaming_sessions` 在 `ws_chat` 函数体内声明（紧随其后的下一行是 `_prompt_queues`），
**每个 WebSocket 连接一份**。重连或开第二个窗口后，新连接看到的是空集合，
同一会话可以被并发提交两次。而 `_prompt_queues`（与 `_streaming_sessions` 相邻声明）**声明后从未被使用**
（`git grep _prompt_queues` 只有这一处）——它是"本来打算做队列"的遗迹。
前端注释至今还写着 "the backend queues prompts per session"，与后端实际行为相反：

```tsx
// If the agent is still streaming from a previous message, allow
// sending — the backend queues prompts per session.
```

**前后端契约在这里是反的**：前端以为排队，后端实际拒绝。

### 5.1 机制 B：问题一如何直接制造"永久落后一回合"

> 证据类别：**代码级可判定**（确定性顺序），与 `01` 的 A1/A2 同级；
> **未**在产品进程内打点（禁止运行产品的红线）。最后一步的判别方法见本节末。

**证据链（每一环都可单独复核）**

1. **计数器是惰性的。** `your_agent/core/agent.py` 的 `Agent.stream()` 只在
   `ToolUseBlock.name == "Task"` 时 `pending_subagents += 1`。审计 A3 统计真实 transcript：
   `tool_use.name` 中 `Agent`=18、`Task`=0。复核又以**产品自身库** `.your_agent/sessions.db`
   （只读）交叉验证：998 条 `tool_call` 中 `Agent`=11、`Task`=0，其中 8 条显式
   `run_in_background=True`、0 条为 false。该计数**从不增加**，于是完成条件
   `ResultMessage.subtype == "success" and pending_subagents == 0` 在**第一个**结果帧就成立
   → `stream()` 返回。
2. **SDK 明确允许"回合结束时后台任务仍在跑"。** `claude_agent_sdk._internal.query.Query`
   维护 `_inflight_tasks`，由 `system` 帧的 `task_started` / `task_notification` /
   `task_updated` 驱动；源码注释写明 "A result frame only ends one turn, not the run:
   background tasks keep running past it" 以及 "Each task completion wakes the parent for a
   follow-up turn, so a later result frame arrives with no tasks in flight"。
   **即：子智能体完成时，CLI 会自己产生一个续接回合。**
3. **所有帧走同一条跨回合保留的缓冲区。** `Query.__init__` 中
   `self._message_send, self._message_receive = anyio.create_memory_object_stream(max_buffer_size=100)`；
   `_read_messages` 是长驻读取任务，持续 `send` 进这条流；
   `Query.receive_messages()` 的实现只是 `async for message in self._message_receive`。
   **每次 `Agent.stream()` 都新开一个生成器读同一条流；生成器结束既不排空、也不关闭这条流。**
4. **产品跨回合复用同一个 Agent。** `ws.py` 的 `agents: dict[str, Agent]` 只在
   stop / budget / error 时销毁（`_run_stream` 的 `invalidate_agent` 分支）；
   正常结束的回合保留客户端 → 缓冲区与后台任务都继续存在。
5. **产品每回合新开读取器。** `_drain_stream` 每次执行 `async for sdk_msg in agent.stream(prompt)`。

**确定性序列**

```
turn1  prompt ─► 后台 Agent 启动回执 ─► ResultMessage#1 ─► stream() 返回 ─► done（UI 空闲）
                                        └─ 后台子智能体仍在跑，缓冲区无人消费
（等待期：界面无帧、不滚动）

后台完成 ─► CLI 生成续接回合：UserMessage(queued_command 通知) + assistant 正文 + ResultMessage#2
            └─ 全部堆在 _message_receive（产品对 UserMessage 返回 None，通知本身不可见）

turn2  用户发 Q2（守卫不触发，**无 busy toast**）
       ─► 新读取器先取到续接正文 ─► 渲染在 Q2 下面
       ─► 读到 ResultMessage#2 ─► stream() 返回 ─► done
       └─ Q2 自己的回答仍留在缓冲区

turn3  取到 Q2 的回答 ─► …… 永久落后一回合
```

**与用户原话逐句对应**

| 用户原话 | 机制 B 的解释 |
|---|---|
| "窗口才会滚动显示消息" | 回合早已结束，没有消费者；直到下一次 `query()` 打开新读取器，积压帧才被取出 |
| "不是我当前请求的回复" | 取出的正是后台子智能体完成时生成的续接回合 |
| "而是它本该在子智能体完成之后自动发的消息" | 逐字正确 —— 它**就是**那条自动消息，只是被延迟到下一次提问才显示 |
| "而后的每次请求，也都是对上一次短回复" | 每个回合都在"上一条残留 ResultMessage"处结束，自己的输出留给下一次 |

**与机制 A 的判别**

| | 机制 A | 机制 B |
|---|---|---|
| 回合状态 | 仍在流式 | 已结束（`done` 已发） |
| 发送瞬间 | 弹 toast「当前正在生成，请稍候或点停止」 | **无 toast** |
| 前端 `busy` 处理 | 触发 | 不触发 |
| 数据前提 | 用户在一次长流中途插话 | 回合在后台子智能体完成**之前**就已结束 |

用户描述中没有提到"当前正在生成"的提示 → 现场**更可能是 B**（这是判别线索，不是结论：
用户可能只是没提）。

**最后一步验证（不改产品、不运行产品）**

在 `_run_stream` 收尾日志里打印回合标识与 `done` 时刻，并在处理 `queued_command`
通知时打印子智能体完成时刻；若存在 `done_time < subagent_completion_time`，即命中机制 B。
当前 `_drain_stream` 对 `UserMessage` 返回 `None`，连通知时刻都没有记录 —— 这本身也是
一个可观测性缺口（见 `01` 的 P0 方案）。

---

## 6. 未排除的两条候选机制（必须与已复现机制区分）

> 说明：机制 B 已于 §5.1 由"候选"提升为"代码级可判定"，不再列在本节。

本节的目的是不让审核者误以为 §2 覆盖了全部成因。用户观察到的现象可能由下列机制之一
或组合造成，**目前无法从现有证据中判定是哪一条**。

### M-A 重连导致守卫失效（假设，未复现）

长任务期间浏览器/桌面端可能重连（休眠、网络切换、服务端断连）。
重连后新连接的 `_streaming_sessions` 为空 → 守卫不触发 → 同一会话两个 `_run_stream` 并发，
两回合的帧交错到达前端 → 按 §3.3 全部追加 → 错位。
**判别方法**：在 `_run_stream` 的每条日志里加 `connection_id`，复查真实会话日志中
是否出现"同一 session 在同一时刻有两份 stream start"。

### M-B 整改前的"打断"语义（历史版本，已改）

`ws.py` 的注释记录了旧行为：

> a prompt that lands while this session is already streaming is *refused*, never killed.
> Interrupting the previous stream threw away work the user had already paid for
> (prod log: "new prompt while streaming" x13).

即**整改前**收到新提问会打断上一回合。打断同样会造成"回答与提问对不上"，
只是机理相反（旧：丢掉上一回合，新：丢掉新提问）。
**判别方法**：用户症状发生在整改包（2026-10-25）之前还是之后。

### 现有日志能证明什么、不能证明什么

本机 `logs/agent.log`（1,110,343 B，窗口 20:37:46–06:41:09，**早于整改构建**）实测
（复算输出：`evidence/production-log-summary.txt`）：

| 指标 | 值 |
|---|---|
| `WS prompt received` | 186 次 / 133 个会话 |
| `rejecting with busy` | **0** 次 |
| `Agent stream idle timeout` | **0** 次 |

**这条日志既不能证实也不能证伪当前症状**：它覆盖的是没有 `busy` 守卫的旧构建。
把它当作"没发生过"的证据是错的，当作"发生过"的证据同样是错的。

---

## 7. 整改方案

### P0 —— 让"拒绝"变成用户可见、可恢复的事实（前端 + 1 个字段）

0. **回合不得在"第一个结果帧"处无条件结束（机制 B 的止血）**，三选一：
   - 优先：`Agent` 持有**唯一一个**长驻读取任务，把所有 `receive_messages()` 的帧
     推进一个会话级事件流；**回合边界由 `ResultMessage` + SDK 任务生命周期
     （`task_started` / `task_notification` / `task_updated`）共同判定**，
     而不是"第一个 success"；
   - 次选：至少用 `Query._inflight_tasks` 的等价信号（产品侧自行统计
     `task_started`/`task_notification`）判定，而不是数 `Task` 工具块；
   - 兜底：`query()` 之前先**排空**缓冲区里属于旧回合的帧，并明确标记它们属于上一回合。
   验收：`turn N` 的读取器**不得**消费 `turn N-1` 的 `ResultMessage`。
1. `busy` 到达时：**移除乐观回显**（或将其标记为 `undelivered`，保留文本到输入框），
   并明确提示"未发送"；不得静默丢弃。
2. `busy` 帧携带 `retry_after_ms` 或 `turn_id`，前端进入"等待回合结束→自动发送"状态。
3. 流式期间 `handleSubmit` 直接返回并给出提示（与附件按钮一致），
   或者显式提供"打断并发送"按钮 —— **二选一，不能像现在这样两者都不是**。

### P1 —— 引入回合身份（契约变更，前后端 + DB 同步）

```
prompt            → ack { type:"prompt_ack", session_id, turn_id, status:"accepted"|"queued"|"rejected" }
所有下行帧          → 增加 turn_id
messages 表        → 增加 turn_id 列（幂等迁移，旧行为 NULL）
前端 store          → 按 turn_id 归并，而不是 append 到末尾
```

**迁移约束（沿用本工程既有纪律）**：schema 变更必须幂等、非破坏；
不删除、不改写任何既有会话或消息。

### P2 —— 会话级串行化 + 队列

- `_streaming_sessions` / `_prompt_queues` 提升到**进程级、按 session_id 索引**，
  不再挂在单个连接上；连接只做订阅。
- 队列语义：接受但不立即执行，回 `status:"queued"`，UI 显示"排队中"，
  回合结束后自动执行 —— 这正是前端注释一直假设的行为，也是 `_prompt_queues` 的原始意图。
- 重连时把"在跑的回合"重新广播给新连接（与问题一的 `SessionRuntime` 共用一个对象）。

**验收判据**

| # | 判据 | 方法 |
|---|---|---|
| T1 | 流式期间发送 → 前端无乐观残留，明确显示"未发送/已排队" | 手工 + Playwright |
| T2 | 同一条提问在模型上下文中**要么出现、要么明确不出现**，不允许"库里有、模型没有" | 对 `test_turn_desync.py` 扩展断言：`DB user 行数 == Agent 实收 prompt 数` |
| T3 | 每个下行帧都带 `turn_id`，且前端渲染顺序与 `turn_id` 一致 | 契约测试 |
| T4 | 重连后同会话不能出现两个并发流 | 两个连接并发发 prompt，断言第二个得到 `queued` |
| T5 | 刷新页面后，任意用户可以指出"这条回答属于哪一问" | 手工回归 |

---

## 8. 已知边界

| 项 | 状态 |
|---|---|
| §2 复现（机制 A） | **已实测**，4/4 PASS，可一键复算 |
| §5.1 机制 B | **代码级可判定**（确定性顺序），未在产品进程内打点（禁止运行产品的红线） |
| M-A 重连 | **假设**，未复现，未在日志中观测到 |
| M-B 旧打断语义 | **注释有记载**，未在保留的日志中找到实例（该日志 0 次命中） |
| 用户的症状对应哪一条 | **A 与 B 均可产生"错位"**；用户未提及 `busy` 提示 → 更可能是 B。要坐实需按 §5.1 末的日志方法 |
| C2 的"数据库里有、模型没有" | **已复现**；是否在真实产品中高频发生，取决于用户是否在流式期间发送 |
| 机制 B 是否在真实会话中发生过 | **未取证**：需要 `done` 时刻与子智能体完成时刻的对照日志 |

---

## 9. 审核者复算清单

```bash
# 一键复现（临时库，不触碰真实数据）
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/test_turn_desync.py

# 拒绝与持久化的先后顺序
git grep -n -B18 -A10 "rejecting with busy" -- your_agent/service/ws.py

# 队列是死代码
git grep -n "_prompt_queues" -- your_agent/

# 前端契约与后端相反
git grep -n -A2 "backend queues prompts" -- desktop/src/components/InputArea.tsx

# 发送按钮未按 streaming 禁用
git grep -n "disabled={!value.trim()}" -- desktop/src/components/InputArea.tsx

# 机制 B：SDK 的共享缓冲区与"回合≠运行"语义
.venv/Scripts/python.exe -c "import inspect,claude_agent_sdk._internal.query as q; print(inspect.getsource(q.Query.__init__)); print(inspect.getsource(q.Query._track_task_lifecycle)); print(inspect.getsource(q.Query.receive_messages))"

# 机制 B：Agent 跨回合复用（同一会话只有一个 Agent）
git grep -n "agents: dict\[str, Agent\]\|agents\[new_session_id\]" -- your_agent/service/ws.py

# 机制 B：计数器的唯一 +1 条件是 "Task"
git grep -n "block.name == \"Task\"" -- your_agent/core/agent.py
```