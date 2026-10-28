# 04 · 安装版发消息无回复（2026-10-28）

> 触发：用户按整改后代码重新构建并安装，打开软件发送一条消息后**没有任何回复**。
> 基线：`remediation/2026-10-25` @ `1b4a918`。
> 结论：模型实际在 62 秒后给出了完整回答，后端在那之前 4 秒就结束了回合并释放了会话。

---

## 一、证据链（只读）

安装目录：`C:\Users\user001\AgentGrap`。

### 1. 后端日志 `logs/agent.log`

```text
14:52:04  WS prompt received: model=deepseek-v4.1-flash-1017 ... session_id=sess_mvrjlavr
14:52:04  auto mode picked model=deepseek-v4.1-flash-1017 (session-cached=False)
14:52:04  agent resume session=sess_mvrjlavr uuid=2033a42b-381b-4579-9a24-d9f2b0c2e1e9
14:52:06  agent create session=sess_mvrjlavr model=deepseek-v4.1-flash-1017
14:52:08  WARNING No model_usage on ResultMessage (session sess_mvrjlavr)
14:52:08  No [QUESTIONS] block in response ... model worked directly
14:52:08  WS sent done session=sess_mvrjlavr
14:52:08  stream done session=sess_mvrjlavr success=True
14:52:16  PreToolUse: tool=Bash tool_use_id=toolu_a416...
14:52:37  PreToolUse: tool=Bash tool_use_id=toolu_52f0...
14:52:44  PreToolUse: tool=Bash tool_use_id=toolu_e18b...
14:52:51  PreToolUse: tool=Bash tool_use_id=toolu_0d6f...
```

`done` 发出后 CLI 仍在执行工具 —— 回合被提前判死。

### 2. 会话库 `.your_agent/sessions.db`（只读查询）

- `sess_mvrjlavr` 用户行：`id=11988, seq=227, turn_id=11988, created_at=2026-10-28 06:52:06`（UTC）。
- 该行之后**没有任何** `assistant` / `tool_call` / `thinking` 行。
- 同轮 `token_usage` 行 `id=275`（`06:52:08`）：`input/output/cache_*` 全 0，`model=''`。

### 3. CLI 自己的会话记录

`C:\Users\user001\AgentGrap\.claude\projects\C--Users-user001-AgentGrap\2033a42b-381b-4579-9a24-d9f2b0c2e1e9.jsonl`：

```text
06:52:08.569  user（本次提问，14 字符）
06:52:15      assistant  thinking[2335]  stop=tool_use
06:52:16      assistant  tool_use:Bash      → 06:52:19 tool_result(is_error)
06:52:24      assistant  tool_use:Bash      → 06:52:25 tool_result
06:52:37      assistant  tool_use:Bash      → 06:52:38 tool_result
06:52:44      assistant  tool_use:Bash      → 06:52:44 tool_result
06:52:51      assistant  tool_use:Bash      → 06:52:51 tool_result
06:53:05      assistant  thinking[6414] stop=end_turn
06:53:10      assistant  text[1723]     stop=end_turn
```

提问在 `06:52:08` 就已经进入 CLI；模型在 `06:52:15` 开始工作，`06:53:10` 给出 1,723 字最终回答。

---

## 二、判定

`query()` 提交的瞬间（`14:52:08`），CLI 先回了一个**不属于本次提问**的 `ResultMessage`：
无内容帧、四项 token 全 0（`token_usage id=275`）。从形态看是 resume 握手 / 上一轮悬尾的最后一次结果帧。

当时的判定链：

1. `TurnState._observe_result()` 只看“是否还有子智能体在跑”；本段尚未产生任何内容，`not self.running`
   成立 → `result_seen = True`；
2. `Agent.stream()` 见 `is_finished()` → 立即返回；
3. `_drain_stream` 把该结果帧转成 `done`，`_run_stream` 发 `done` 并释放会话；
4. 长驻泵继续把真实回合的帧放进队列，但已经没有消费者。

这与问题三的机制 B（子智能体续接回合）是**同一族缺陷**：完成判定依据“存在结果帧”，
而不是“本回合已经产生内容”。触发者不同：这次是 resume 握手帧，不是子智能体续接。

### 次生缺陷（同一启动窗口）

`errors.log`：

```text
14:51:27 ERROR uvicorn.error | Exception in ASGI application
  ... your_agent\service\session_manager.py", line 156, in _ensure_db
  sqlite3.OperationalError: duplicate column name: turn_id
```

`GET /workspaces` 因此 500。`_ensure_db()` 是 check-then-act：`if self._db is None` 之后还有多个
`await`，两个并发首访各自建连并迁移。用 8 个并发连接在临时库上复现：**7/8 抛
`duplicate column name: turn_id`**。

---

## 三、修复

| 文件 | 改动 |
|---|---|
| `your_agent/core/turn_runtime.py` | `TurnState` 新增 `activity_seen`（`begin_segment()` 重置）；`AssistantMessage`（非空 content）与 `StreamEvent`（`message_*` / `content_block_*`）标记活动；`_observe_result()` 在**非 error 且本段无活动**时不置 `result_seen`，返回“不属于本段”；`observe()` 返回 `bool` |
| `your_agent/core/agent.py` | `Agent.stream()` 只在 `observe()` 返回 `True` 时 `yield`；陈旧结果帧不再外发（避免提前 `done`）、不再写零用量 token 行 |
| `your_agent/service/session_manager.py` | `_ensure_db()` 增加 `asyncio.Lock` 单飞 + 双重检查；迁移成功后才赋 `self._db`；失败关闭半开连接；`turn_id` 的 `ALTER` 容忍 `duplicate column name` |

**失败模式取舍**：若 CLI 真的不产出任何内容，空闲超时仍会抛 `StreamIdleTimeoutError`，
前端收到可见的 `error` 帧，而不是静默 `done`。

---

## 四、回归与验收

```text
tests/test_turn_runtime.py
  test_result_before_any_content_does_not_finish      ← 结果帧先到不得结束
  test_stream_ignores_resume_handshake_result         ← 脚本 [result, text, result] 只下发 2 帧
  test_stream_event_counts_as_activity
  test_new_subagent_resets_completion_signal          ← 适配新规则，原意不变

tests/test_session_manager.py
  TestEnsureDbMigration::test_concurrent_first_use_migrates_once  ← 8 并发首访只迁移一次
```

现场验收（重建侧车/安装包后）：重启 → 对既有会话发消息 → 日志出现
`ignoring result before any content in this segment (...)` 告警 → 随后 assistant / tool 帧正常
落库并下发 → 最后仅一个真正的 `done`。