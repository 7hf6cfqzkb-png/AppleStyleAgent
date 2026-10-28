# 独立复审报告 · MA1 · 2026-10-28

## 0. 环境自证

- 基线提交（git rev-parse --short HEAD）：`1b4a918`；分支 `remediation/2026-10-25`
- 被审目录：`docs/superpowers/review/2026-10-28-runtime-postmortem/`（3 份文档 + 4 份 evidence + 3 份 repro）
- 三条复算命令退出码与关键输出行：

### ① test_turn_desync.py → exit=0
```
  C1 Q2 收到 busy 帧            : PASS  (busy @ t=0.154s)
  C2 Q2 仍写入数据库            : PASS  (user 行=2 条)
  C3 模型从未收到 Q2            : PASS  (Agent 实收 prompt=1 条)
  C4 A1 正文晚于 busy 到达      : PASS  (A1 @ t=1.359s > busy @ t=0.154s)
  结论：四条判据全部成立 —— 缺陷可复现。
```
复现时间线：busy@0.154s，A1 正文@1.359s（晚于 busy）。DB 回读顺序 seq1=Q1/user、seq2=thinking、seq3=Q2/user、seq4=A1/text —— **Q2 已持久化但在 A1 之前**。

### ② analyze_sessions_db.py → exit=0，结尾 "原库未改动: 是"
```
size 3,076,096 B / mtime 1792881669 / 会话 175 / 消息 2504
tool_call 998 行 949,328 字符 38.2%
text      783 行 278,535 字符 11.2%
thinking  723 行 1,260,042 字符 50.6%
thinking 单行最大 45,138 / 平均 1,743
最重会话 sess_msia5who 728 行 1,014,833 字符 thinking 占 62.3%
```

### ③ analyze_transcript.py → exit=0
```
size 19,559,514 B / mtime 2026-10-28T02:47:17 / lines 6282 / bad_json=0
span 2026-10-12T06:20:34Z → 2026-10-27T18:47:17Z (372.45h)
子智能体启动 18 次（最短272s/中位650s/最长2204s，已返回18/18，回报合计38688字符）
上下文压缩 16 次
thinking 块 1034 合计 2,203,926 字符 平均 2,131 最大 28,549 / >8000 的 32 / 最大五块 [28549,22582,17440,14012,13672]
并发修改警告 21
```

### evidence/transcript-analysis.txt 头部 vs 我的复算
| 量 | evidence（生成时） | 我的复算（现在） | 差异判定 |
|---|---|---|---|
| size | 19,387,139 B | 19,559,514 B | +172,375 B = 文件增长 |
| lines | 6,221 | 6,282 | +61 行 = 文件增长 |
| mtime | 02:39:41 | 02:47:17 | 晚 ~8 分钟 |
| 子智能体 | 18 | 18 | 一致 |
| 上下文压缩 | 16 | 16 | 一致 |
| thinking 最大块 | 28,549 | 28,549 | 一致 |
| thinking >8000 块 | 32 | 32 | 一致 |
| 最大五块 | [28549,22582,17440,14012,13672] | 同 | 一致 |
| thinking 块数 | 1,022 | 1,034 | +12 = 文件增长 |

**判定**：差异全部由 transcript append-only 增长（新增 61 行，assistant+29/user+15 等）引起；核心数字（18 子智能体、16 压缩、thinking 最大/五块/>8000）完全一致，analyze_transcript 是确定性聚合，数字可信。

- 是否触发过 E-SafeNet 密文陷阱：**是**（首次误用 Bash 被拒，改用 PowerShell；后续全部走 `.venv\Scripts\python.exe` + `git grep` + `git show` + Read，未再触碰密文）。

---

## 1. 断言裁决表

| ID | 裁决 | 我的依据（命令/符号） | 与文档的差异 |
|---|---|---|---|
| A1 | **PASS** | `.venv` python 直读 `your_agent/core/agent.py` stream() 全文（129-192 行）：`pending_subagents` 仅由 `block.name=="Task"`（180）+1、`ToolResultBlock`（183）-1；完成条件 `ResultMessage.subtype=="success" and pending_subagents==0`（191）；空闲超时 `_asyncio.wait_for(timeout=idle_secs)`（157-159）300s 默认（agent.py:27）。**全文无任何 `tool_use_id` 用于完成判定** | 无 |
| A2 | **PASS（实践不可达，同协议实证）** | ① SDK `claude_agent_sdk/_internal/message_parser.py`：`case "user"` 的 `tool_result`（108-115）→ `UserMessage`；`case "assistant"` 也写 `tool_result`（168-175）→ `AssistantMessage`。② 真实 transcript（6282 行）实证：assistant 消息 content block 类型分布 `{thinking:1034, text:515, tool_use:1395}` **无 tool_result**；user 消息 `{text:18, tool_result:1395}`；**assistant 内 tool_result=0，user 内=1395** → CLI 实际把 tool_result 全放 user 消息，assistant 分支从未触发 → agent.py 减法（依赖 AssistantMessage 含 ToolResultBlock）运行时未执行 | 文档称 168 为"协议上不可达的防御代码"——我确认实践上不可达，但**代码层面该分支存在且能产出组合**，属"代码可达/实际不触发"，非"代码不存在"。文档描述准确但措辞可更精确 |
| A3 | **PASS** | 独立统计 transcript 全部 `tool_use` 块的 `name`：`{Bash:717, Read:180, Edit:314, Write:82, TodoWrite:38, Agent:18, SendMessage:14, AskUserQuestion:12, Glob:5, Grep:13, TaskStop:1, Skill:1}` → **Agent=18，Task=0** | 无（与文档"18 次调用 name 是 Agent"一致） |
| A4 | **PASS** | 直读 `tests/test_agent.py`（2400 B）：仅 4 个测试 `test_agent_init_accepts_config` / `test_memory_dir_not_writable_raises` / `test_agent_init_creates_memory_dir_if_missing` / `test_context_usage_delegates_to_client`，**均不调用 stream()，无 pending_subagents/超时/子智能体完成语义** | 无 |
| A5 | **PASS** | `git grep -B22 -A8 "rejecting with busy" -- ws.py`：`save_message(new_session_id, "user", ...)`（810-812）在 `if new_session_id in _streaming_sessions:`（847）**之前**；busy 帧 852-854，`continue` 855 | 无 |
| A6 | **PASS** | 复算① C3 PASS（"Agent 实收 prompt=1 条"）；`Agent.stream(prompt)` 仅被调用一次（ws.py `_run_stream`），被拒 Q2 未入 stream 输入 | 无 |
| A7 | **PASS** | `git grep -A8 "msg.type === 'busy'" -- InputArea.tsx`（63-67）：`console.debug` + `showToast('当前正在生成，请稍候或点停止','info')` + `return`，**无回滚乐观回显/无删除消息/无排队标记** | 无 |
| A8 | **PASS** | InputArea.tsx：发送按钮 769 `disabled={!value.trim()}`（与 streaming 无关）；附件 737 / 图片 745 / 语音 753 均为 `disabled={streaming||uploading}` 或 `{streaming}`；`handleSubmit`（392-414）**无 `if (streaming) return` 分支**，仅内容为空（398）、连接未就绪（403）两处返回；408-411 只清 stale 状态不拒发 | 无 |
| A9 | **PASS** | `schemas.py:17-30` `StreamMessage` 字段 `type/text/tool/input/output/tool_use_id/session_id/message/cost_usd/question/options/multi_select` **无 turn_id**；`session_manager.py:39-48` messages 表列 `id/session_id/seq/role/type/content/meta/created_at` **无 turn_id 列**；`chatSlice.ts:95-98` `addMessageToSession` 为 `[...sessionMsgs, msg]` 纯追加 | **见 §3/§4**：StreamMessage **有** `tool_use_id` 字段（23 行），文档说"没有 tool_use_id"不准确 |
| A10 | **PASS** | `git grep -n "_prompt_queues" -- your_agent/` 仅命中 ws.py:335（+ 镜像 .txt），**全仓仅声明、零使用**=死代码；`ws.py:320 @router.websocket("/ws/chat") async def ws_chat`，`_streaming_sessions`（334）/`_prompt_queues`（335）均为 ws_chat 内 8 空格缩进的**连接级局部变量** | 无 |
| A11 | **PASS** | 复算②：thinking 723 行 / 1,260,042 字符 / **50.6%** / 单行最大 45,138；`git grep save_message -- ws.py`：508 行 `_drain_stream` 对每个 ui_msg（含 thinking）调用一次；`session_manager.py:299-334` `save_message` 末尾 `await db.commit()`（334）→ 每 thinking 块 = INSERT + COMMIT 独立事务 | 见 §3 新发现2：每块还 UPDATE sessions.updated_at（328-333），文档只算 INSERT |
| A12 | **PASS** | ① `git grep "React.memo\|memo(" -- desktop/src/components/` **无命中**；② `MessageList.tsx:33-35` `useEffect(...,[messages])` + `scrollIntoView({behavior:'smooth'})`，**无 scrollHeight/scrollTop 粘底判断**；③ `InputArea.tsx:182` `const messages = useChatStore((s)=>s.messages)`（渲染路径订阅全数组）；④ `chatSlice.ts:110` `{...last, text:(last.text||'')+text}` **字符串累加 O(n²)** | 无 |

**A2 附带结论（供 §2 证伪用）**：由于 transcript 中 `Task` 出现 **0 次**，agent.py 的 +1 分支（`name=="Task"`）在真实负载中永不触发 → `pending_subagents` 恒为 0 → `stream()` 在**第一个** `ResultMessage.success` 即 return。实证数据实际锁定为文档 §2.2 点 3 的"计数偏低（过早返回）"一侧，而非"偏高（等超时）"一侧。文档列出了两种方向但未用 Task=0 实证锁定具体一侧——见 §3 新发现。

---

## 2. 我对三处薄弱点的证伪结论

### 薄弱点 1：A2（"减法分支不可达"是静态推理，无运行时打点）
**不能推翻（依据强度：中-高）**。
文档是静态推理，我补上了"同协议实证"：真实 transcript（6282 行）中，assistant 消息 content block 类型分布 `{thinking:1034, text:515, tool_use:1395}` **无 tool_result**，user 消息 `{text:18, tool_result:1395}`；**assistant 内 tool_result=0，user 内=1395**。SDK 用同一 `parse_message` 服务产品与 CLI，产品运行时 CLI 同样把 tool_result 全放 user 消息 → 减法分支（依赖 AssistantMessage 含 ToolResultBlock）不触发。
强度说明：transcript 是 Claude Code CLI 的协议实证，非产品进程运行时打点（红线 4 禁止运行产品，无法打点）。但"同一 SDK 解析器 + 同一 CLI 协议"使该结论在产品侧成立。
附注：SDK 代码层面 `case "assistant"`（message_parser.py:168-175）**确实**能产出 `AssistantMessage(ToolResultBlock)`，故它是"代码可达/实际不触发"，文档称"防御性代码"描述准确但可更精确为"代码存在、协议上不被触发"。

### 薄弱点 2：问题三 M-A（重连守卫失效）与 M-B（整改前打断）列为"未排除"
**不能推翻；文档未拿它们当挡箭牌，反而处理诚实**。
- 文档已复现的核心机制（C1-C4：拒绝+持久化+模型未收到+错位）是**确定性、一键可复现**的，不依赖 M-A/M-B 解释。
- §6 明确区分"已复现机制"（§2）与"未排除候选"（M-A/M-B），并各自给出判别方法；§8 如实标注"不可判定：需要用户提供发生时间"。
- 一个补充观察：M-B 与已复现机制是**互斥**的（整改前"打断丢上一回合" vs 整改后"拒绝丢新提问"），文档已正确区分；现有 `production-log-summary.txt`（old_interrupt=0 次）只能说明该日志窗口无旧打断实例，既不能证实也不能证伪用户症状归属哪条——文档正是这么说的。
- 判定：诚实、未用作挡箭牌。唯一能归因的是发生时间，文档已如实要求用户提供。

### 薄弱点 3：问题二所有性能结论无真机测量
**不能推翻；文档把"代码必然性"（已证实）与"真机体感"（未验证）正确分离，定级合理**。
- 每一项的触发都是**确定性**的（非概率性）：S1 强制滚动依赖 `[messages]`（MessageList:33-35）；S2 输入框订阅全数组+每次 filter（InputArea:182）；S3 无 memo+全量渲染；S4 字符串累加 O(n²)（chatSlice:110）；S5 每块 commit（session_manager:334）；S6 `format_sdk_message` 对 StreamEvent 返回 None（ws.py:231-232）。这些都可由代码直接判定，不需要测量。
- "实际卡顿/FPS/用户感知"的量化确实缺真机 trace——文档 §5 已诚实标注"未做真机 trace"，未把推断写成已证实。
- 定级与代码确定性匹配（S1=P0 合理，S2/S5=P1 合理，S3/S4=P2 合理）。
- 判定：代码必然性足以支撑"机制存在"与方向性定级；"严重度体感"应保留为待测（文档已如此处理）。

---

## 3. 我新发现的问题

**N1（实质偏差）01 §2.2 的 S5 前提被 transcript 实证否定**。文档把 S5（"pending_subagents 永不清零 → 等 300 s 超时才报错"）列为"代码级可判定"的主要现象。但 transcript 实证 `tool_use.name`：Task=0、Agent=18 → agent.py 的 +1 分支（`name=="Task"`，agent.py:180）**永不触发** → `pending_subagents` 恒 0 → 真实负载下 `stream()` 在**第一个** `ResultMessage.success` 就 return（文档 S3 的"过早返回"侧）。**S5 的前提（计数偏高）在真实负载下不成立**；真实主导风险是"过早返回把仍在跑的子智能体甩在身后"，而非"等超时"。文档正确列举了两方向，但未用 Task=0 实证检验 S5 前提。复现方式：`tool_use.name` 分布统计（已做，Agent=18/Task=0）。
**N2（文档体量不完整）02 §2.2 少算写入量**。文档说"每块 thinking 走 INSERT + commit"，实际 `save_message`（session_manager.py:319-334）是 INSERT messages **+ UPDATE sessions.updated_at**（328-333）+ commit——每块 2 条 SQL + 1 commit。不影响结论方向，但体量描述少算一条 UPDATE。
**N3（产品观察 + 文档表述错误）StreamMessage.tool_use_id 字段实际存在但未用于完成/回合判定**。schemas.py:23 `tool_use_id: str | None = None` 存在（用于 ask_user 路由，见 P3 修复），但 01 的完成判定与 03 的回合归属完全不用它。字段已备而未用于身份判定——印证文档"无回合身份"的核心论点，但 03 §3.3 说"没有 turn_id / tool_use_id"的后半句不准确（见 §4）。
**N4（推论）超时分支的真实触发场景是"模型卡死"而非"子智能体未完成"**。因 Task=0 → pending_subagents 恒 0，`StreamIdleTimeoutError`（agent.py:162-172）在真实负载下只在"模型无输出 >300 s（卡死/传输停）"时触发，不会因"子智能体还在跑"触发（那会先因第一个 ResultMessage 而 return）。01 把超时与"计数偏高"关联，真实触发路径不同。

---

## 4. 我判定"文档错了"的地方

**D1（03 §3.3）**：原文"服务端帧里没有任何可以判断'这是哪一回合'的字段（`StreamMessage` 只有 `type/text/session_id/…`，没有 `turn_id` / `tool_use_id`）"。
正确：`StreamMessage`（schemas.py:17-30）**没有 `turn_id`**（此点正确），但**有 `tool_use_id` 字段**（schemas.py:23 `tool_use_id: str | None = None`）。文档后半句"没有 tool_use_id"不准确。该字段不用于回合归属（用于 ask_user 路由），故文档"无回合身份"的核心结论仍成立——但字段存在这一事实应更正。
（其余引用的代码位置/符号、数值、复现输出经核查均与基线一致，无其他"文档错了"。）

---

## 5. 我无法验证的事项

1. **产品运行时打点**：红线 4 禁止运行产品，无法在真实进程内打点验证"减法分支运行时不可达"；我以同协议 transcript 实证替代（§2 薄弱点 1）。
2. **问题二真机 FPS/延迟**：未做 Performance trace，与文档一致，仅能确认代码级必然性。
3. **M-A/M-B 归属**：无用户发生时间，无法判定症状由哪条机制触发（文档已如实声明）。
4. **`format_sdk_message` 的 `StreamEvent` 分支是否会因 SDK 版本差异而改走整块路径**：当前 SDK 已确认返回 None；版本升级未测。

---

## 6. 总结论

- **是否可作为整改依据：可以。** A1-A12 全部 PASS，三条复算命令全部复现且与 evidence 一致（核心数字无造假；差异均可由 transcript append-only 增长解释）。文档的三处薄弱点均未能被推翻，且文档对"已证实/推断/未验证"三态区分诚实（production-log-summary 主动声明"不能证实也不能证伪"是范例级诚实）。
- **附带条件**：整改前先处理 §3 的 N1（S5 前提不成立，问题一整改的验收判据 2"只注入 ToolUseBlock 不注入结果→断言超时"在真实负载下是否可触发需重新审视——因 Task 名不匹配，注入的 ToolUseBlock("Task") 在真实负载不会出现）与 §4 的 D1（StreamMessage 字段清单更正）。
- **最应当先修的一条**：**问题三的 P0（03 · C2/C3）——流式期间被拒的提问写入数据库而模型从未收到，且界面无回合归属导致"回答落在错误问题下"。** 它是唯一已自动化复现（4/4 判据）且直接对应真实用户症状的缺陷；整改起点是 03 §7 P1 的 `turn_id`（拒绝可见化 + 回合可归属），同时修正前端"backend queues"注释与后端拒绝行为相反的契约矛盾（03 §5 R4）。



