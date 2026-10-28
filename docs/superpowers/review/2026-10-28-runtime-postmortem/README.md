# 运行时复盘（2026-10-28）· 交付说明与审核指引

本目录是**给独立审核方**的交付物。三份文档分别回答三个问题，
每份都按"结论 → 证据 → 根因 → 方案 → 验收判据 → 已知边界 → 复算清单"组织。

| 文档 | 回答的问题 | 证据强度 |
|---|---|---|
| [`01-subagent-lifecycle.md`](01-subagent-lifecycle.md) | 同一会话内多个长耗时子智能体会不会出问题 | 代码可判定 + 外部负载实测 |
| [`02-thinking-flood-ui.md`](02-thinking-flood-ui.md) | thinking 洪水对 GUI/前端交互的影响 | 产品库实测（体量）+ 代码必然性 |
| [`03-message-turn-desync.md`](03-message-turn-desync.md) | 长任务期间追问导致回复错位 | 机制 A：**已自动化复现（4/4 判据）**；机制 B：**代码级可判定**（§5.1） |

**代码基线**：`remediation/2026-10-25` @ `1b4a918`。
本目录**只包含分析与复现工具**，未修改任何产品代码。

---

## 1. 一分钟复核（按顺序跑）

```bash
# ① 问题三：一键复现（临时数据库，不触碰任何真实会话）
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/test_turn_desync.py
#   期望：C1–C4 全 PASS，最后一行"四条判据全部成立"

# ② 问题二：产品库体量（只读打开，脚本自证原库未改动）
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/analyze_sessions_db.py

# ③ 问题一：工作负载（读取本机 transcript，只打印聚合量）
.venv/Scripts/python.exe docs/superpowers/review/2026-10-28-runtime-postmortem/repro/analyze_transcript.py
```

三条命令均**不联网、不写仓库、不写 `.your_agent/`**。
②③ 的数字会随会话增长而变化，所以报告中的数字一律连同
"文件字节数 / 行数 / 输出文件名"一起给出，见各文档的证据表。

---

## 2. 证据文件

| 文件 | 内容 | 生成方式 |
|---|---|---|
| `evidence/turn-desync-repro.txt` | 问题三复现的完整 stdout | ① 重定向 |
| `evidence/sessions-db-analysis.txt` | 产品库类型分布、thinking 体量、最重会话 | ② 重定向 |
| `evidence/transcript-analysis.txt` | 18 个子智能体的时长、16 次压缩、thinking 块统计 | ③ 重定向 |
| `evidence/production-log-summary.txt` | 现网日志：186 次提问 / 0 次 busy / 0 次空闲超时 | 见文件内命令 |

### 2.1 审计链（三层）

| 文件 | 角色 |
|---|---|
| [`audit/AUDIT-MA1.md`](audit/AUDIT-MA1.md) | 独立复审（第二层）：A1–A12、N1–N4、D1 |
| [`audit/RESPONSE-MA1.md`](audit/RESPONSE-MA1.md) | 作者对审计的逐条处置（accept/reject/defer） |
| [`audit/REVIEW-OF-AUDIT-MA1.md`](audit/REVIEW-OF-AUDIT-MA1.md) | 对审计结论的第三层复核：成立/修正/未决 + R1–R7 |

第三层复核的结论：审计核心结论成立；N3 的"用于 ask_user 路由"归因错误（已改 03），
N4 需加"后台子智能体"限定（已改 01），§6 的排序建议应按机制 B 调整为
"01-P0 与 03-B 合并优先"。

## 3. 复现工具

| 文件 | 作用 | 是否触碰真实数据 |
|---|---|---|
| `repro/test_turn_desync.py` | 真实 router + 真实 SessionManager + 桩 Agent，复现拒绝/持久化/错位 | 否（临时目录 SQLite） |
| `repro/analyze_sessions_db.py` | 只读聚合产品库 | 只读（不写） |
| `repro/analyze_transcript.py` | 只读聚合 transcript | 只读（不写） |

`test_turn_desync.py` 的桩**只打在 `Agent` 类**（SDK 边界），
`create_ws_router`、`SessionManager`、`_stream_and_forward`、`_drain_stream`、
`format_sdk_message`、`save_message` 全部是产品原码。因此它验证的是**产品行为**，
不是对产品行为的模拟。

---

## 4. 结论汇总（按严重度）

| 严重度 | 发现 | 出处 |
|---|---|---|
| **P0** | 流式期间的提问：数据库里存在、模型从未收到、界面显示为已发送 | 03 · C2/C3 |
| **P0** | 界面无回合归属，上一回合的尾巴渲染在新问题下面，刷新后依旧 | 03 · C4 / §3.4 |
| **P0** | 子智能体完成判定用计数/超时/工具名猜测，`ToolResultBlock` 分支在协议上不可达 | 01 · §2.2 |
| **P0** | 回合在"第一个结果帧"处结束 → 后台子智能体的续接回合积压在共享缓冲区 → **每次请求都在回答上一次** | 03 · §5.1（机制 B，由问题一引发） |
| **P1** | `stream()` 完成语义零测试覆盖（`tests/test_agent.py` 仅 4 个测试，均不涉及 stream） | 01 · §2.3 |
| **P1** | thinking 占产品消息字符 50.6%，却默认折叠、全量传输、全量落库 | 02 · §2.1 |
| **P1** | 每个 thinking 块触发一次 `INSERT` + `COMMIT`，并与界面渲染耦合 | 02 · §2.2 |
| **P1** | 串行化守卫是**连接级**而非会话级；`_prompt_queues` 是死代码；前端注释与后端行为相反 | 03 · §5 R4 |
| **P2** | 列表无虚拟化、组件无 memo、滚动无粘底判断、thinking 合并 O(n²) | 02 · §2.3 |

---

## 5. 明确未验证的事项（请勿当作结论）

1. **问题二的实际帧率/卡顿**未在真机做 Performance trace。给出的都是代码必然性与体量数据。
2. **问题一 S6（空闲超时）是否在现网发生**：本机日志 `idle timeout` 命中 **0 次**，
   但该日志窗口早于整改构建，不能据此否定。按审计 N1/N4，在 `Task`=0 的真实负载下
   超时分支本就不该触发；实际行为是 **S5（过早返回）**。
3. **问题三的 M-A（重连导致守卫失效）与 M-B（整改前的打断语义）** 均未复现；
   §6 给出了判别方法。
4. **机制 B（缓冲区积压）** 已由代码与 SDK 语义判定为**确定性行为**，但**未在真实会话中取证**
   —— 需要 `done` 时刻与子智能体完成时刻的对照日志；判别方法见 03 §5.1 末。
   用户观察到的症状究竟由 A 还是 B 触发：**用户未提及 `busy` 提示 → 更可能是 B**，
   但这只是线索，不是结论。
4. **`your_agent/service/session_runtime.py`**（工作树未跟踪文件）未被阅读、未被使用；
   01 的 P1 方案提到的 `SessionRuntime` 是否应复用该文件，需另行评审。

---

## 6. 安全与数据边界

- 未读取、未输出、未修改 `.claude/settings.json`、`.env`、`sessions.db` 的任何内容；
  数据库仅以 `mode=ro` 只读聚合，脚本在结束时自证文件大小与 mtime 未变。
- 未删除/修改任何既有会话或消息。
- 未执行构建、未运行安装器、未调用任何写接口、未启动或停止服务进程。
- 本目录所有文档与脚本中**不含任何凭据字面量**。

---

## 7. 审核建议（六槽位）

| 槽位 | 本目录中的落点 |
|---|---|
| 结论 | 各文档 §0 + 本文 §4 |
| 决策与理由 | 各文档 §7（含被否决的选项，如"打断并发送"与"排队"二选一） |
| 契约 | 03 · §7 P1 的 `prompt_ack` / `turn_id` 变更；01 · §4 P1；02 · §4 P1 |
| 证据锚点 | 各文档 §2 + `evidence/` + `repro/`（锚点为函数名/仓库路径，不用行号） |
| 未决项 | 本文 §5 + 各文档"已知边界" |
| 索引 | 本文 |

**审核时优先质疑的三处**（作者自认最薄弱）：
1. 01 §2.2 的"减法分支不可达"是静态推理，未做运行时打点；
2. 03 的 M-A / M-B 只有判别方法，没有结论；
3. 02 的所有性能结论都没有真机测量。