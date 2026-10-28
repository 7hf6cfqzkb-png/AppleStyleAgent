# 问题二：thinking 洪水对 GUI 与前端的交互影响

> 状态：**已取证，结论有实测支撑；整改方案未实施**
> 取证日期：2026-10-28 · 代码基线：`1b4a918`
> 本文与 `01-subagent-lifecycle.md`、`03-message-turn-desync.md` 同批交付，供独立审核。

---

## 0. 一句话结论

**推理过程（thinking）和对话内容被送进了同一条通道、同一个数组、同一张表，
前端又用"每来一块就全量重绘 + 强制滚到底"的方式呈现。**

结果不是"有点卡"，而是三个叠加的交互失效：
用户读不了历史（被拽回底部）、输入框在打字时被持续重绘、长会话的单次操作成本随消息数线性增长。

体量数据：产品自己的库里，**thinking 占全部消息字符的 50.6%**；
最重的会话 728 条消息里 **62.3%** 是 thinking；单条 thinking 最大 **45,138 字符**。

---

## 1. 现象清单（用户可感知）

| # | 现象 | 直接机制 |
|---|---|---|
| S1 | 想往上翻看刚才的内容，被瞬间拽回底部 | 每条消息变化都 `scrollIntoView` |
| S2 | 输入框打字有延迟/卡顿 | 输入组件订阅整个消息数组并每次重算 |
| S3 | 长会话整体变卡，越长越卡 | 无虚拟化 + 无 memo，每次全量重绘 |
| S4 | 一轮对话里越到后面越卡 | 字符串累加是 O(n²) |
| S5 | 磁盘写入抖动，停顿时有 | 每个 thinking 块一次 `INSERT` + 一次 `UPDATE sessions` + 一次 `COMMIT` |
| S6 | thinking 以"大块"突然出现，不是逐字 | `StreamEvent` 被丢弃，只按整块下发 |

---

## 2. 证据

### 2.1 产品库实测（权威，来自产品自己的持久化）

数据源：`.your_agent/sessions.db`，3,076,096 B，**175 个会话 / 2,504 条消息**。
只读打开（`mode=ro`），运行前后文件 size + mtime 一致（脚本自证"原库未改动: 是"）。
复算：`repro/analyze_sessions_db.py`，完整输出 `evidence/sessions-db-analysis.txt`。

| 类型 | 行数 | 字符数 | 占全部消息字符 |
|---|---:|---:|---:|
| tool_call | 998 | 949,328 | 38.2% |
| text | 783 | 278,535 | 11.2% |
| **thinking** | **723** | **1,260,042** | **50.6%** |

- thinking 单行**最大 45,138 字符**，平均 1,743 字符；
- 全部消息字符合计 2,487,905；thinking 一项就超过一半；
- 最重的 5 个会话：

| 会话 | 消息行 | 字符数 | thinking 占比 |
|---|---:|---:|---:|
| sess_msia5who | 728 | 1,014,833 | **62.3%** |
| sess_msiv94la | 325 | 512,158 | 40.6% |
| sess_mshnfm05 | 84 | 162,872 | 27.0% |
| sess_msml0m2o | 153 | 138,647 | 27.1% |
| sess_msk41jql | 74 | 120,141 | 69.2% |

**读法**：界面上每 10 个字符里有 5 个是推理过程，而这些内容默认是折叠的
（`ThinkingBlock` 的 `useState(false)`）——**渲染了、存了、同步了，但用户看不见**。
这是纯粹的浪费，而且是占比最大的一项。

### 2.2 传输侧：整块下发，不做增量，不做限速

- `your_agent/tools/registry.py` 设置了 `include_partial_messages=True`，
  但 `your_agent/service/ws.py` 的 `format_sdk_message` 对 `StreamEvent` **返回 `None`**
  （注释明写"not surfaced to UI"）。于是即使上游给的是 token 增量，前端拿到的仍是整块。
- 每块 thinking 都会走：`send_json` → `save_message` → `INSERT ... SELECT MAX(seq)+1`
  → **`UPDATE sessions SET updated_at = …`** → `commit()`。
  723 条 thinking = **723 次独立事务、1,446 条 SQL**（审计 N2 更正：初版只算了 INSERT，
  漏掉 `session_manager.py` 中紧随其后的 `UPDATE sessions`）。
  这条写入路径在 `your_agent/service/ws.py` 的 `_drain_stream` 内，
  与 `01-subagent-lifecycle.md` §2.4 引用的是同一处。

### 2.3 前端侧：五个可逐条核对的缺陷

1. **强制滚动到底（P0）** — `desktop/src/components/MessageList.tsx`：

   ```tsx
   useEffect(() => {
     bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
   }, [messages])
   ```

   依赖是 `messages` 数组本身；而后端**每来一块就产生一个新数组**，
   所以每个 thinking 块都会触发一次平滑滚动。没有"用户是否已向上滚动"的判断。
   用户向上翻阅等于和每帧一次的滚动指令抢控制权 —— S1。

2. **输入框跟着消息流重绘（P1）** — `desktop/src/components/InputArea.tsx`：

   ```tsx
   const messages = useChatStore((s) => s.messages)
   const userMessages = messages.filter((m) => m.role === 'user' && m.text)
   ```

   两行都在组件渲染路径上，前者让输入框订阅整个消息数组，后者每次渲染重新 `filter`。
   流式期间用户在输入框打字，每一次按键都要先重算一遍全量消息 —— S2。

3. **无虚拟化、无 memo（P2）** — `MessageList` 用 `groupMessages` 全量分组后整列渲染；
   `desktop/src/components/` 下 `git grep "React.memo\|memo("` **无任何命中**。
   每条消息组件都会在每帧重渲染一次，728 条就是 728 次 —— S3。

4. **字符串累加 O(n²)（P3）** — `desktop/src/store/chatSlice.ts` 的 `mergeThinking`：

   ```ts
   msgs[msgs.length - 1] = { ...last, text: (last.text || '') + text }
   ```

   每合并一块就复制一次已累积的全文。单条 thinking 到 45k 字符量级时，
   一轮对话里的总复制量是块数的平方级 —— S4。`mergeThinkingToSession` 同样。

5. **thinking 与对话共用一张表、一条通道（P4）** — 见 §2.1 与 §2.2；
   二者的生命周期、保留期、可见性都不同，却没有任何区分。

---

## 3. 根因（架构视角）

| # | 根因 | 后果 |
|---|---|---|
| R1 | **推理遥测与对话内容没有分层** | 同一队列、同一数组、同一张表、同一滚动区域；无法单独降采样或单独保留 |
| R2 | **"显示"与"持久化"没有解耦** | 每块都必须先落库再下发，UI 的渲染成本被磁盘事务绑定 |
| R3 | **前端没有"流式增量"的概念** | store 只有"追加/合并到末尾"两种操作，没有按 turn 增量更新（与问题三同源） |
| R4 | **滚动、输入、渲染没有各自的节流边界** | 三个高频道（帧、按键、滚动）互相耦合在一个数组依赖上 |

R1 是结构性根因：只要 thinking 还走"消息"这条路，S1–S6 都会以某种形式复现。

---

## 4. 整改方案

### P0 —— 先止血（前端 3 处，不改契约）

1. **滚动改为"粘底"语义**：仅在用户距底部 < 80 px 时自动滚到底；
   用 `scrollHeight - scrollTop - clientHeight` 判定，并给"新消息提示"按钮。
2. **输入框不再订阅消息数组**：`userMessages` 改为 `useMemo` + 选择器只取
   "用户文本数组的引用"，或把历史导航下沉到独立 hook。
3. **thinking 合并改为分片数组**：`chunks: string[]` + `chunks.join('')` 渲染，
   把 O(n²) 降为 O(n)。

### P1 —— 分通道（后端契约变更）

- 新增 `type="reasoning_delta"`（或 `thinking_delta`），**默认不下发全文**，
  只下发 `{turn_id, chars, preview≤200}`；用户显式打开"显示推理"才下发全文。
- thinking **不再写入 messages 表**；改为 `turn_telemetry` 表（按 turn 聚合：
  块数、字符数、时长、首块/末块时间），正文按需写入单独文件并设上限。
- 帧合并：同一 tick（16–50 ms）内的 `reasoning_delta` 合并成一帧再 `send_json`；
  DB 写入改为每回合一次批量提交。

### P2 —— 规模（前端渲染架构）

- 列表虚拟化（`react-virtuoso` 或等价物），窗口外的消息不挂载；
- 消息组件 `React.memo` + 稳定 key（当前 key 用 `Date.now()+random`，每块都变，
  等于放弃复用 —— 这一点本身就值得修）；
- 折叠状态下 thinking 组只渲染摘要（首 60 字符 + "共 N 块 / M 字符"），
  展开时才加载正文。

**验收判据**

| # | 判据 | 方法 |
|---|---|---|
| V1 | 728 条消息、thinking 占 62% 的会话中，持续滚动不掉帧 | Chrome Performance：连续 10 s 滚动，主线程任务 > 50 ms 的次数 = 0 |
| V2 | 流式期间在输入框连续输入 100 字符，输入延迟 P95 < 50 ms | 同一 trace 的 input 事件到 paint |
| V3 | 用户向上滚动后 3 秒内无自动滚动 | 手动/Playwright |
| V4 | 一轮 300 块 thinking 的回合，DB 事务数 ≤ 2 | 打开 sqlite `PRAGMA data_version` 或加计数器 |
| V5 | 折叠状态下 DOM 节点数与会话长度无关（虚拟化生效） | `document.querySelectorAll('[data-message]').length` 上限固定 |

---

## 5. 已知边界（不要当成已验证）

| 项 | 状态 |
|---|---|
| "卡顿/掉帧"的实际严重度 | **未做真机 trace**。本文给出的是代码级必然性与体量数据，未测 FPS |
| S1 是否被用户明确抱怨过 | 用户反馈中有"窗口才会滚动显示消息"（见问题三），但**未确认为本机制** |
| thinking 占比 50.6% | 来自本机 175 个会话的库；不同模型/thinking_mode 下比例会变 |
| 后端"每块一次 commit"的实际耗时 | 未压测；结论基于代码路径（`_drain_stream` → `save_message` → `commit`） |

---

## 6. 审核者复算清单

```bash
# 1) 体量数字（只读，脚本会自证原库未改动）
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/analyze_sessions_db.py

# 2) 滚动 / 输入 / memo / 合并
git grep -n -A3 "scrollIntoView" -- desktop/src/components/MessageList.tsx
git grep -n "s.messages" -- desktop/src/components/InputArea.tsx
git grep -n "React.memo\|memo(" -- desktop/src/components/     # 期望：无输出
git grep -n -A4 "mergeThinking:" -- desktop/src/store/chatSlice.ts

# 3) 每块一次事务
git grep -n -B4 -A8 "db_type = \"text\" if ui_msg.type" -- your_agent/service/ws.py
```