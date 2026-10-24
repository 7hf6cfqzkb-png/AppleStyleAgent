# AgentGrap 缺陷整改 · 多智能体编排设计

> 生成：2026-10-25 03:1x | 依据：`docs/agentgrap_fix_plan.md`（20 项缺陷）+ `docs/root_defect_review_final_verdict.md`（定案表）
> **交付约束**：2026-10-25 10:00 前交付「整改后的工程 + 安装包」
> **授权**：用户全权授权编排方决策，不再逐项确认
> 状态：设计已定稿，执行中（见 `docs/superpowers/orchestration/00-plan.md`）

---

## 0. 目标与四角色独立性

**目标**：把 20 项已定案缺陷拆成可独立执行的任务包，交由子智能体并行/串行实施，产出**可验证**的整改工程与安装包。

**四角色独立**（用户强制要求）：

| 角色 | 承担者 | 独立性保障 |
|---|---|---|
| **需求** | 编排方（主会话） | 验收标准在**任何实现发生之前**写死在任务包中；开发者无权修改 |
| **开发** | Developer 子智能体 | 只能改任务包白名单内的文件；只能让验收标准通过 |
| **测试** | Test-Author 子智能体 | 只依据**任务包（需求）**编写可执行测试，**不看实现代码** |
| **验证** | Verifier 子智能体 | 独立重启服务、独立重跑、贴原始回显；禁改被测代码与测试 |

**核心机制：需求活在文件里，不在对话里。** 派发时只传路径，不转述需求 —— 这是对"上下文压缩"的正面解法。

---

## 1. 架构与波次计划

### 1.1 三层结构

```
┌─ 主会话（Orchestrator / 需求方）─────────────────────┐
│  只做五件事：读 state.json → 读报告首行 → 判三态       │
│              → 写 state.json → 派下一包               │
│  不读源码、不改代码、不转述需求                        │
└──────────────────┬──────────────────────────────────┘
                   │  派发时只给路径（一个字符串）
                   ▼
        docs/superpowers/orchestration/tasks/T4-*.md   ← 唯一真源
                   │
       ┌───────────┴───────────┬──────────────┐
       ▼                       ▼              ▼
  Developer              Test-Author      Verifier
  读包→改码→交报告        读包→写测试      独立复现→三态结论
       └──────► reports/*.md ◄──────────────┘
```

### 1.2 落盘布局（全部纳入 git）

```
docs/superpowers/orchestration/
├── 00-plan.md                      # 总编排计划：波次、依赖、当前状态
├── state.json                      # 机器可读：波次进度 + file_locks + service_lock + 各包三态
├── manual-acceptance.md            # 人工验收清单（不可自动化项）
├── tasks/T*-*.md                   # 任务包（需求契约）
└── reports/T*-*.{dev,test,verify}.md   # 三份独立报告，互不覆盖
```

选 `docs/superpowers/orchestration/` 而非 `.workbuddy/`：后者未被 git 跟踪，仓库未跟踪文件多，契约可能被 `git clean` 扫掉。

### 1.3 波次（每波是硬门禁）

| 波次 | 内容 | 并行度 | 出波条件 |
|---|---|---|---|
| **W1** | T1 基线核对 → 提交基线 commit | 单跑 | 6 文件增量逐项核对完毕，基线 commit 落地 |
| **W2** | T2 安全族 ∥ T3 状态归属族 | 2 并行 | 均 PASS；SEC-1/SEC-2 有 curl 实测原始回显 |
| **W3** | `ws.py` 链 T4→T5→T6→T7 串行 ∥ T8 token ∥ T9 并发写 | ≤3 路 | 全部 PASS；pytest 无回归 |
| **W4** | T10 部署族（重打包）—— **人工批准后**单跑 | 单跑 | 安装版 4 条人工验收通过 |

**T11 SessionRuntime 收官族不在本轮** —— 大规模 `ws.py` 重写，与 W3 全部包互斥，属下一周期。

### 1.4 缺陷族包清单

| 包 | 收录 | 文件面 | 依赖 |
|---|---|---|---|
| T1 | 基线核对 + 提交 | 无改动 | 全前置 |
| T2 | SEC-1 + SEC-2 | `app.py`、`models_router.py` | T1 |
| T3 | F-3 + F-4 + S-5 | `models_router.py`、`ws.py` | T1 |
| T4 | F-1（澄清族） | `ws.py`、`InputArea.tsx` | T3 |
| T5 | F-2 止血（busy 帧） | `ws.py`、`InputArea.tsx` | T4 |
| T6 | S-3 + S-4 + S-6（stop 语义） | `models_router.py`、`ws.py`、`InputArea.tsx` | T3 |
| T7 | S-7 + S-8（超时/广播） | `core/agent.py`、`models_router.py`、前端 | T3 |
| T8 | F-5 + F-6（token） | `ws.py`、`session_manager.py`、`ContextIndicator.tsx` | T1 |
| T9 | S-2 + S-9（并发写） | `session_manager.py`、`sessionSlice.ts` | T1 |
| T10 | F-7 重打包 + 流程加固 | 构建脚本 | W2/W3 全 PASS |

**三处硬耦合**：T3↔T6 共用 `models_router.py` stop 函数族；T4/T5/T6/T8 都改 `ws.py`；T11 与所有 `ws.py` 包互斥。

---

## 2. 两份契约

### 2.1 任务包 `tasks/T<id>-<slug>.md`（需求契约，开发者输入）

必填字段：
1. **头部**：包 ID / 波次 / 前置依赖 / **允许修改的文件白名单**（越界即 FAIL）/ 禁令
2. **背景**：自包含，无需再查文档（现象 + 已定案证据 + 关键代码片段与行号）
3. **范围**：逐条列出改动点（文件:函数）
4. **验收标准**：每条 = 一条可执行命令 + 单一期望输出（编号 A1、A2…）
5. **已知风险**：来自 fix_plan 的修复风险
6. **交付物**：代码改动（git diff 可见，不许 commit）+ dev 报告路径

### 2.2 验证报告 `reports/T<id>.verify.md`（验证契约）

**第一行必须机器可读**，供编排方 `grep -m1` 一行取结论：

```markdown
## 结论: PASS        ← 只允许 PASS / FAIL / BLOCKED
```

必填节：逐条对照（命令 | 原始回显 | 判定）· 回归对比 · 未覆盖/需人工 · 发现的新问题 · FAIL 时最小复现步骤。

### 2.3 三条铁律

1. **原始回显，不许转述** —— "我确认已修复"不算证据，"读代码推断已修"不算证据（这是定案表里反复出现的失败模式）。
2. **偏离必须显式声明** —— dev 报告的"未做/偏离"节**必须存在**，空着也要写"无"。
3. **三份报告三个文件** —— Verifier 不许编辑 dev/test 报告。

---

## 3. 调度、时序与返工回路

### 3.1 `state.json` —— 编排方的外置大脑

```json
{
  "baseline_commit": "…", "pytest_baseline": "N passed", "current_wave": "W3",
  "file_locks": { "your_agent/service/ws.py": "T4" },
  "service_lock": "T8",
  "tasks": { "T2": { "wave":"W2","status":"PASS","round":1,"agent_id":"…" } }
}
```

`agent_id` 用于返工时 `SendMessage` 回到**原开发者**的上下文。

### 3.2 一个包的完整生命周期

1. 编排方：取下一包 → 查 `file_locks` → 登记占用
2. 编排方派 Developer，prompt **只有路径**：`读 <任务包路径>，按包执行`
3. Developer：读包 → 白名单内改码 → 自检 → 写 `reports/T*.dev.md`
4. 编排方派 Test-Author（仅需新测试的包）：读**任务包**（不看实现）→ 写测试
5. 编排方派 Verifier：给两个路径（任务包 + dev 报告）
6. Verifier：抢 `service_lock` → 重启 uvicorn → 照跑验收命令 → 贴 raw → 写 `reports/T*.verify.md`
7. 编排方 `grep` 首行 → 更新 `state.json` → PASS 释放占用 / FAIL 返工 / BLOCKED 升级

### 3.3 两个必须显式设计的串行点

**① 验证阶段串行（W3 并行的真冲突）**：两个 Verifier 同时重启 8000 端口的 uvicorn 会互相杀掉对方的服务，验证结果全部失真 → **开发可并行，验证串行**，靠 `service_lock` 排他。与项目既有纪律一致（端口占用先查进程、同服务复用/杀旧，不盲目重试）。

**② 单文件单写者**：`file_locks` 保证同一文件同一时刻只有一个包在改。W3 的 `ws.py` 链（T4→T5→T6→T7）因此必然串行 —— 刻意为之：四包在改**同一批帧协议**，语义耦合比文件冲突更危险。

### 3.4 返工回路

```
Developer ──dev报告──► Test-Author ──测试──► Verifier ──verify报告──► 编排方
    ▲                                                              │
    └──── SendMessage 回原上下文（FAIL，round+1）◄───────────────────┘
          PASS → 释放占用派下一包    BLOCKED → 释放占用、升级
```

返工优先回到原 Developer（"我当初为何这么改"是返工最需要的信息）；该 agent 不可用时新起 —— 此时两份报告就是它的全部记忆，这正是契约必须自包含的原因。

**五类升级条件**（编排方必须停下问用户，不得自行决定）：
1. `round > 2` —— 设计判断问题，非执行问题
2. `BLOCKED` —— 环境不足
3. **Developer 声明要改白名单外的文件** —— 最危险：验收标准可能定错，或范围切错
4. **W4 打包 / 覆盖安装** —— 唯一不可逆对外动作
5. Verifier 发现的新问题超出本包影响面

> 本次执行情境：用户已入睡并授权全权决策。升级条件触发时，编排方改为**记录到 `00-plan.md` 的「升级事项」并选择最保守路径**，待用户醒后复核，不擅自扩大改动面。

---

## 4. 不可逆动作、人工环节、测试策略与边界

### 4.1 反作弊属性（贯穿全局）

**验收标准在派发前写死在任务包里，由编排方预定义；Developer 无权修改。** 这堵死"开发自证"：Developer 能做的是**让它通过**，不能做的是**把标准改松**。Verifier 拿到同一份写死的标准独立照跑。

### 4.2 T10 部署族（唯一不可逆动作）

```
前置硬断言：git status --porcelain your_agent/ desktop/src/ 必须为空
        ▼
Step 1  build_tauri.bat   ← 不跑这步，Tauri 窗口会加载嵌入的旧前端（F-7 事故成因）
Step 2  build.py --clean
Step 3  package_green.py
        ▼
🛑 人工批准点：覆盖安装前停下
        ▼
人工验收 4 条：① presets 不被覆盖 ② 无 TypeError ③ 脉冲点可见 ④ 删会话清 jsonl
```

### 4.3 人工 E2E 清单（必须显式列出，否则会被误当成"验过了"）

桌面端启动看 UI · VSCode 扩展侧行为 · 跨窗口并发 · 覆盖安装后 4 条。Verifier 报告**强制**含"未覆盖/需人工"节。

### 4.4 测试策略

- **回归网**：现有 `tests/` pytest 套件，基线记入 `state.json.pytest_baseline`，每个 Verifier 必跑并对比，数量下降即 FAIL。
- **新增用例**：由 Test-Author 依**任务包**编写（不看实现），Developer 让其通过，Verifier 独立执行。Verifier 可**跑**不可**改**。
- **接口层实测是主力证据**：AgentGrap 缺陷多为"能启动但行为错"，静态审与单测抓不到 → curl 实测 + 日志/DB 查询才是主证据。

### 4.5 本轮明确不做

T11 SessionRuntime 体系化改造 · 丙类根治（SDK 生命周期/resume 成本/compact 计数，仅界定）· S-10 token 写放大重构（仅监控）· S-1 跨窗口并发守卫（需先定产品语义）· 任何无关重构（严格 YAGNI）。

---

## 5. 子智能体 Prompt 的对抗性设计

> 用户点名的六类大模型失效模式，逐条给出**结构性**对抗（不是叮嘱"要仔细"）。

| 失效模式 | 典型表现 | 结构性对抗设计 |
|---|---|---|
| **谄媚** | 验证方倾向判"通过"；开发者倾向报"完成" | ① 判定**默认倾向 FAIL**：「无法证明即 FAIL」写入契约；② 禁止"我确认/已修复"类表述，**只认原始回显**；③ dev 报告"未做/偏离"节必须存在，空着也要写"无"——不用沉默掩盖 |
| **偷懒** | 只改一处、跳过回归、不跑命令就下结论 | ① 验收标准逐条编号（A1、A2…），**每条必须一行记录，缺行即 FAIL**；② 必须贴命令的**完整原始回显**；③ Verifier 必跑全量 pytest 并对比基线数字 |
| **幻觉** | 编造未执行的命令输出、编造文件行号 | ① 回显必须含**不可预测的 nonce**：先执行 `echo AG-$(date +%s)-$$` 再跑验证命令，编造的输出无法含正确 nonce；② 报告中的行号必须附所引用的**实际代码文本**；③ 交叉验证——Verifier 独立重跑并与 dev 报告比对，不一致即 FAIL |
| **知识过期** | 用旧 API、旧行号、旧架构（如仍按"单 agent、切换即销毁"设计） | ① 任务包内**内联**当前文件的关键代码片段与行号，不让子智能体凭记忆；② 明确告知「工作区有未提交改动，先 `git diff` 看现状」；③ 硬性规定「以 Read 工具实读为准，禁止凭记忆改代码」 |
| **需求未对齐** | 做了但没做到点上；验收标准被改松 | ① 验收标准由需求方预定义、写死包内，**开发者无权修改**；② **非范围清单**显式列出"不许做什么"；③ 文件白名单越界即 FAIL |
| **上下文压缩** | 子智能体忘掉约束 | ① 任务包**自包含**（背景/范围/验收/禁令全在包内）；② 派发只传路径、不转述；③ `state.json` 外置调度状态；④ 契约设计成"**新会话从零可执行**" |

**额外对抗（开发者侧）**：
- 禁止"尽力而为"式交付：**做不完就报 BLOCKED，不许静默缩水**。
- 禁止扩大改动面：宁可 BLOCKED 也不动白名单外的文件。
- 禁止顺手重构：只改与验收标准相关的代码（YAGNI）。

---

## 6. 交付物与验收

| 交付物 | 位置 |
|---|---|
| 本设计 | `docs/superpowers/specs/2026-10-25-remediation-orchestration-design.md` |
| 总编排计划 | `docs/superpowers/orchestration/00-plan.md` |
| 任务包 | `docs/superpowers/orchestration/tasks/T*.md` |
| 三份报告 | `docs/superpowers/orchestration/reports/T*.{dev,test,verify}.md` |
| 人工验收清单 | `docs/superpowers/orchestration/manual-acceptance.md` |
| 整改后工程 | git 提交链（基线 commit + 各包改动） |
| 安装包 | 绿色包 + NSIS 安装器 |

**完成定义**：W1–W4 全部包 PASS（或 BLOCKED 已记录）+ pytest 无回归 + 安装包产出 + 人工验收清单交付。