# 问题一：同一会话内多个长耗时子智能体 —— 会不会出问题

> 状态：**已取证，结论有实测支撑；整改方案未实施**
> 取证日期：2026-10-28 · 代码基线：`1b4a918`（`remediation/2026-10-25`）
> 本文与 `02-thinking-flood-ui.md`、`03-message-turn-desync.md` 同批交付，供独立审核。

---

## 0. 一句话结论

**会出问题，而且问题的根源不在"子智能体太慢"，而在"完成"这件事是猜出来的。**

产品用三个猜测拼出一个"完成"信号：数 `Task` 工具块的数量、等 300 秒空闲、
看有没有 ResultMessage。它从不使用协议里本来就有的身份键
（`tool_use_id` / `parent_tool_use_id`）。计数一旦失衡，父会话就无法区分
"子智能体还在跑"和"子智能体永远回不来了"，只能等到超时。

---

## 1. 现象清单（可观察）

| # | 现象 | 触发条件 |
|---|---|---|
| S1 | 子智能体还在跑时，界面长时间没有任何新内容 | 子智能体执行期间 SDK 不吐帧 |
| S2 | 子智能体完成后，父会话收到一整份报告，上下文突然逼近上限 | 报告以 tool_result / 通知形式一次性进入 |
| S3 | 上下文被压缩后，早期子智能体的结论"消失"，父会话按压缩摘要继续 | 压缩发生在子智能体之间 |
| S4 | 多个子智能体同时改同一棵代码树，出现并发修改警告 | 并行子任务共享工作目录 |
| S5 | **回合"提前结束"**：界面显示完成，子智能体仍在跑；它的产出要等到用户下一次提问才显示 | 真实负载里工具名是 `Agent` 而非 `Task` → `pending_subagents` 恒为 0 → 第一个结果帧即返回 |
| S6 | 反方向（旧 CLI / 旧版本）时：流在最后一个子智能体之后仍不结束，直到空闲超时才报错 | 计数器只增不减（减法分支不可达） |

S5 与 S6 是同一缺陷的两个方向。**审计 N1 用实测锁定了方向**：本机 transcript 中
`tool_use.name` 为 `Agent`=18、`Task`=0，因此当前版本走的是 **S5（过早返回）**，
而不是 S6（等超时）。两者都是**代码级可判定**的，见 §2.2。

---

## 2. 证据

### 2.1 工作负载实测（一次真实的多子智能体会话）

数据源：本机 Claude Code transcript
`399e7f60-fb3c-4fd4-a800-11a1ec2604da.jsonl`，
**19,387,139 B / 6,221 行 / 无坏行**（快照时刻 2026-10-28T02:39:41）。
复算命令见 `repro/analyze_transcript.py`，完整输出见 `evidence/transcript-analysis.txt`。
**注意**：该 transcript 是 append-only 的，本文件是与上述数字同一时刻保存的快照；
之后任何人重跑都会得到更大的文件与行数（子智能体/压缩次数在本快照内已稳定）。

| 指标 | 实测值 |
|---|---|
| 子智能体启动次数 | 18 |
| 正常返回 | 18 / 18 |
| 单次时长 | 最短 272 s · **中位 650 s** · 最长 2,204 s（≈36.7 分钟） |
| 单次 prompt 体积 | 510 – 6,099 字符 |
| 完成通知体积合计 | 38,688 字符 |
| 上下文压缩次数 | 16 |
| 压缩累计丢弃 | 2,590,711 tokens |
| 压缩前规模 | `preTokens` 167,206 – 282,838（几乎每次都顶到上限；原始值见证据文件） |
| 单条 > 8,000 字符的消息 | 63 条，合计 896,138 字符 |
| 并发修改警告 | 21 次（行级出现次数） |

**读法**：这不是"偶尔很慢"的极端样本。18 次里中位数就要 11 分钟，
最长一次 37 分钟；同时上下文被顶到上限 16 次。也就是说，
"用户等 10 分钟然后想插话"是**这个工作负载的常态**，不是边缘情况。
这正是问题三（`03-message-turn-desync.md`）的现实前提。

> ⚠️ 边界：这份 transcript 是**编排方自己**执行整改工作时的会话，
> 属于"同类工作负载样本"，**不是产品自身的遥测**。它证明"这种负载真实存在且规模如此"，
> 不证明"产品的每一次子智能体调用都长这样"。

### 2.2 产品代码：完成判定是启发式（可直接读代码判定）

`your_agent/core/agent.py` · `Agent.stream()`：

```python
pending_subagents = 0
...
if isinstance(msg, AssistantMessage) and isinstance(msg.content, list):
    for block in msg.content:
        if isinstance(block, ToolUseBlock) and block.name == "Task":
            pending_subagents += 1
        elif isinstance(block, ToolResultBlock):
            pending_subagents = max(0, pending_subagents - 1)
yield msg
if isinstance(msg, ResultMessage) and msg.subtype == "success" and pending_subagents == 0:
    return
```

三点可验证的缺陷：

1. **减法的分支在协议上不可达。** SDK 的解析器
   `claude_agent_sdk/_internal/message_parser.py`（`case "tool_result"`，用户消息分支）
   把 `tool_result` 解析成 **`UserMessage`**；`AssistantMessage` 分支虽然也写了
   `case "tool_result"`，但 Anthropic 协议里 assistant 消息不携带 tool_result，
   那条分支是防御性代码。于是 `elif isinstance(block, ToolResultBlock)` 只在
   外层 `isinstance(msg, AssistantMessage)` 成立时才可能执行 —— 实际上永远不执行。
   **`pending_subagents` 只增不减。**
2. **只认 `"Task"` 这个名字。** 一旦模型/CLI 版本把子智能体工具叫 `Agent`
   （本机 transcript 里 18 次调用的 `tool_use.name` **就是 `Agent`**），
   计数根本不会增加 —— 同一个缺陷的镜像面。
3. **两个方向都错，且都静默；真实负载走的是"过早返回"这一侧。**
   - 计数偏高 → 等 300 s 超时才报错（S6）；
   - 计数偏低 → 在**第一个** ResultMessage 就返回，把仍在跑的子智能体甩在身后（S5）。
   由第 2 点可知，在真实负载（transcript `Agent`=18；产品库 `Agent`=11 / `Task`=0）
   下 `pending_subagents` **恒为 0**，
   所以实际行为是**后者**：`stream()` 在第一个 `ResultMessage.success` 即返回。
   附带推论（审计 N4，复核 R3 加限定）：在**后台子智能体**负载下，
   `StreamIdleTimeoutError` **不会**因为"子智能体未完成"而触发，只会在
   **模型/传输卡死**（>300 s 无任何帧）时触发；但**前台/同步子智能体**若在运行期间
   不产生任何帧，第一个 `ResultMessage` 要等它完成才到，超过 300 s 时仍会因
   "子智能体未完成"而超时。产品库中 `Agent` 调用 8/11 显式后台、0 条前台，
   因此当前负载走前者，但该结论不能写成无条件。

结论：无论往哪个方向偏，产品都无法回答"我现在等的是谁、它还在不在"。
它没有一个可以查询的子智能体登记表。

**这个"过早返回"不是只影响问题一**：它让每个带后台子智能体的回合在启动回执处就结束，
子智能体完成时由 CLI 生成的**续接回合**无人消费，积压在 SDK 的共享缓冲区里，
直到用户下一次提问才被当作"本次回答"取出 —— 这就是
`03-message-turn-desync.md` §5.1 的**机制 B**，也就是"每次请求都在回答上一次"的直接成因。

### 2.3 测试覆盖：`stream()` 没有被测

`tests/test_agent.py` 全文 62 行，**4** 个测试函数
（机数：`git show HEAD:tests/test_agent.py | grep -cE "^\s+(async )?def test_"` = 4）：

```
TestAgentInit::test_agent_init_accepts_config
TestAgentInit::test_memory_dir_not_writable_raises
TestAgentInit::test_agent_init_creates_memory_dir_if_missing
TestAgentContextUsage::test_context_usage_delegates_to_client
```

**`stream()`、`pending_subagents`、空闲超时、子智能体完成语义：零测试。**
复算：`git grep -n "def test_" -- tests/test_agent.py`。

这解释了为什么同一段逻辑在过去 8 周里被反复"打补丁"（超时、计数、工具名），
却始终没有一个判据能判定它是否真的修好了。

### 2.4 相邻缺陷（与问题二共用，不重复取证）

`your_agent/service/ws.py` 的 `_drain_stream` 对**每一个**出站块都做一次
`save_message`，而 `save_message` 每条都 `commit()`。一个子智能体回一份长报告，
就会产生几十次独立事务。规模数据见 `02-thinking-flood-ui.md` §2.1。

---

## 3. 根因（架构视角）

按影响面从大到小：

| # | 根因 | 说明 |
|---|---|---|
| R1 | **用计数代替身份** | 完成态应由 `tool_use_id` 集合表达；用整数计数时，任何一次漏计/重计都无法被发现，也无法恢复 |
| R2 | **"完成"与"结束"混淆** | 协议里有两类终止：本条消息结束、整个回合结束。代码只有一个 `return`，两种语义被压进一个布尔值 |
| R3 | **子智能体不是一等对象** | 没有登记表、没有状态、没有租约；父会话对子智能体的唯一记忆是"上下文里那段文本" |
| R4 | **父上下文是唯一存储器** | 子智能体的产出直接灌进父上下文（实测单条最大 47,176 字符），压缩一发生就永久丢失 |
| R5 | **无资源租约/无背压** | 多个子智能体共享同一工作目录、同一进程，没有写锁（21 次并发修改警告）；也没有"最多同时跑 N 个"的约束 |

R1 是可判定的（§2.2），R3/R4/R5 由 §2.1 的数据与已知现象共同支持。

---

## 4. 整改方案

> 分三级，**P0 只改语义不改架构**，可在一个 PR 内完成并立即止血。
> 每一级都给出可判定的验收判据，便于独立验证方复核。

### P0 —— 把"猜"换成"记"（1 个文件，约 80 行）

在 `Agent` 实例上维护 `dict[str, SubagentState]`，键为 `tool_use_id`：

- 见到 `ToolUseBlock` 且 `name in {"Task", "Agent"}` → 登记 `{id, started_at, parent_tool_use_id}`；
- 见到 `ToolResultBlock`（**无论它出现在 `UserMessage` 还是 `AssistantMessage` 里**）→ 按 `tool_use_id` 注销；
- 后台子智能体的完成信号是 `attachment.type == "queued_command"` 中的
  `<task-notification><tool-use-id>…`，同样按 id 注销；
- 回合结束条件改为：`ResultMessage.success` **且** 登记表为空 **且** 无在途 tool_use；
- 空闲超时保留，但报错文案必须带出**登记表内容**（谁、跑了多久），而不是一个整数。

**验收判据**（审计 N1 修订：用例必须用真实工具名 `Agent`，用 `Task` 构造的用例在真实负载中
证明不了任何路径）

1. 单元测试：注入 `AssistantMessage(ToolUseBlock("Agent"))`，**然后**先注入
   `ResultMessage(subtype="success")`、**再**注入 `UserMessage(ToolResultBlock)`；
   断言：**结果帧到达时不得返回**（登记表非空），结果帧之后才返回。
   这条正是当前代码会失败的用例 —— 当前代码在结果帧处就返回了。
2. 单元测试：只注入 `ToolUseBlock("Agent")`、不注入任何结果，断言超时异常信息里
   含该 `tool_use_id` 与已运行时长。
   ⚠️ 该用例**只对整改后的实现有意义**：用当前代码跑，它会立刻返回而不是超时
   （名字不匹配 → 计数恒 0），超时断言必然失败 —— 这也是缺陷本身的一部分，不要误读为
   "用例写错了"。
3. 生命周期用例：后台任务完成通知以 `attachment.type == "queued_command"` 到达时，
   登记表按 `<tool-use-id>` 注销；通知在 `UserMessage` 里而不是 `AssistantMessage` 里。
4. 回归：`pending_subagents` 这个变量从代码中消失（`git grep pending_subagents` 为空）。
5. 跨回合用例（与 `03` §5.1 共用）：同一个 `Agent` 上连续两次 `stream()`，
   第二次**不得**读到第一次残留的 `ResultMessage`。

### P1 —— 子智能体成为一等对象（引入 `SessionRuntime`）

工作树里已有 `your_agent/service/session_runtime.py`（**未纳入本次整改范围，未阅读、未使用**）。
若该文件即为该设计的起点，需先做代码评审再决定复用还是重写；本报告不对其内容作任何判断。

要求：
- 每个 session 一个 `SessionRuntime`，持有：当前回合、登记表、取消令牌、prompt 队列；
- 子智能体产出**先落文件**，父上下文只收"摘要 + 句柄"，完整内容按需读取；
- DB 行携带 `turn_id` / `tool_use_id` / `parent_tool_use_id`（见问题三的方案，两者共用同一契约）。

**验收判据**
1. 人为让一个子智能体永不返回，另一个正常返回：父回合必须在后者完成后**继续**，
   而不是整体卡死；前者在超时后被标记 `abandoned` 且**不影响**回合正常收尾。
2. 断开 WebSocket 后重连：`SessionRuntime` 能把"正在跑的子智能体"列出并继续接收结果。

### P2 —— 资源与规模治理

- 子智能体并发上限（建议 4），超出的排队而不是并行抢目录；
- 工作目录写租约（或 per-agent 子目录 + 合并步骤）；
- 父上下文注入体积上限（建议单条 8k 字符，超出转摘要 + 文件句柄）；
- 压缩事件（`compact_boundary` 的 `preTokens/postTokens/cumulativeDroppedTokens`）
  必须透传到前端，让用户知道"刚才丢了什么规模的历史"。

---

## 5. 已知边界（不要当成已验证）

| 项 | 状态 |
|---|---|
| §2.2 的"减法分支不可达" | **代码可判定**；未做运行时打点验证（需要真实 CLI 子进程）。审计以同协议 transcript 实证补充：assistant 消息内 `tool_result`=0、user 消息内=1395 |
| S6（等超时）是否在现网发生过 | **未证实**：本机 `logs/agent.log` 中 `idle timeout` 出现 **0 次**。按审计 N1/N4，在 `Task`=0 的真实负载下本就不应触发 |
| S5（过早返回）是否在现网发生过 | **代码级可判定，未在产品进程内打点**（禁止运行产品的红线）。判别方法：日志中 `done` 时刻早于子智能体完成时刻 |
| 子智能体时长 | 来自 transcript 的**外部样本**，非产品遥测（§2.1 边界） |
| 并发修改警告 21 次 | 行级出现次数，未逐条归因到具体子智能体 |

---

## 6. 审核者复算清单

```bash
# 1) 工作负载数字
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/analyze_transcript.py

# 2) 完成判定代码
git grep -n -A64 "async def stream" -- your_agent/core/agent.py

# 3) 解析器把 tool_result 归到哪一类消息
.venv/Scripts/python.exe -c "import inspect,claude_agent_sdk._internal.message_parser as m; print(inspect.getsourcefile(m))"

# 4) 测试覆盖
git grep -n "def test_" -- tests/test_agent.py
git grep -n "pending_subagents" -- your_agent tests
```