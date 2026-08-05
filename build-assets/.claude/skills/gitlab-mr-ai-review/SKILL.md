---
name: gitlab-mr-ai-review
description: Use when reviewing a GitLab merge request diff range with AI and producing raw structured findings for human disposition, especially when MR range, target/source commits, ai_findings.json, or review learning constraints are involved.
---

# GitLab MR AI Review

## Overview

Review GitLab MR changes and produce raw findings only. This skill does not decide what gets pushed to GitLab.

## Inputs

- MR range: target branch/base SHA to source branch/head SHA.
- MR metadata: title, description, linked issue, author notes.
- Diff and changed files.
- Optional learning constraints from `review_learning_memory.md`.

## MANDATORY — Line-Number Resolution

> **Iron Law (borrowed from `verification-before-completion`): NO finding in `ai_findings.json` WITHOUT a `resolve_diff_lines.py --find` result seen in THIS session.**
>
> Evidence before claims, always. Violating the letter of this rule is violating the spirit of this rule.

**行号 MUST 来自 diff 解析器，禁止目测估算。**

Every `line` field in `ai_findings.json` MUST come from `resolve_diff_lines.py`
(shipped with this skill), never from eyeballing the diff hunk. GitLab hunk
headers like `@@ -772,6 +775,10 @@` reset the line counter unpredictably;
human counting drifts randomly by 1-25 lines and there is **no pattern** to
the drift. Do not try to "adjust" or "estimate" — parse the diff.

Workflow:

```bash
# 1. Save MR changes
curl -s -H "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  "$GITLAB_URL/api/v4/projects/<id>/merge_requests/<iid>/changes" > mr_changes.json

# 2. Build authoritative new-file line index
python <skills-dir>/gitlab-mr-ai-review/resolve_diff_lines.py \
  mr_changes.json --json diff_line_index.json

# 3. For every finding, look up the exact new-file line by matching the
#    code snippet BEFORE writing ai_findings.json:
python <skills-dir>/gitlab-mr-ai-review/resolve_diff_lines.py \
  mr_changes.json --find "extern void FctlSftyLevel3_DMA_Test"
#    -> FctlSftyLevel3_DMA.h:45 [added]

# 4. Use that exact line in the finding. Do NOT round or reinterpret.
```

If a finding cannot be anchored to a specific `added` or `context` line via
snippet match, either:
- rewrite the finding so it anchors to a real changed line, or
- flag it explicitly in the finding body as "diff-context-adjacent" and expect
  the poster to fall back to `old_line=new_line` mode.

### Output Gate (apply `verification-before-completion` before writing `ai_findings.json`)

Before claiming any finding is real, run the Gate Function on each:

```
BEFORE writing each finding into ai_findings.json:
1. IDENTIFY: What `--find "<snippet>"` query proves this line?
2. RUN: Execute the query (fresh, in THIS session).
3. READ: Confirm the returned `file:line [added|context]` matches.
4. VERIFY: Does the output confirm the finding's anchor?
   - NO → drop or rewrite the finding
   - YES → write the line field as the returned line number
5. ONLY THEN: emit the finding
```

Additional evidence rules:
- Any `body` claim that "code does X / does not do Y" must be backed by a diff
  snippet or `mr_changes.json` content read in this session.
- When E-SafeNet encryption blocks local grep (see `review_learning_memory.md`),
  set `confidence: medium` or `low` and put an explicit "请人工确认" note in
  the body. Do not silently assert cross-file facts you cannot verify.
- Final handoff gate: `post_mr_comments.py --dry-run` must report 0 skipped,
  0 failed before the orchestrator pushes. A "line X not in diff context"
  warning means you estimated — go back to the parser.

## Review Rules

### Phase 1: General Rules

- **Storage-struct inventory (FIRST step, before scanning changed lines)**: grep the diff for `memoryCopy`, `memcpy`, `_ADDR`, `NVM_`, `NvM`, `EEPROM`, `FLASH`. List every struct that crosses a storage boundary. For each, fire BSW CheckList §1.7 (`_Static_assert(sizeof(Struct) == DESIGN_LEN_MACRO, ...)`) and §2 (copy range uses the design-length macro, NOT `sizeof(Struct)` and NOT an element-length sum). A struct field change — even size-preserving (e.g. `reserved[249]→[248]` + new field) — is a trigger. If the code already complies, cite the existing `_Static_assert` + macro; otherwise emit a finding. Rationale: trailing alignment padding (e.g. `uint32 crc`) makes `sizeof` drift from the EEPROM region size → over/under-write. Missing this on MR !11 R1 was a user-flagged miss.
- Review only changed lines and directly related context.
  - **CRITICAL**: For each changed line, read the complete surrounding logical block — the entire `#define` group, the full `switch` statement, the whole `struct` definition, the complete function — not just the `-U3` diff hunk. Bugs often hide in adjacent lines that git diff doesn't show.
  - When a new `.c`/`.h` module pair is added, trace the full include chain: `caller.c → Compiler.h → new_module.h` and verify no broken link. Check that the compiler configuration header has the corresponding `#if ENABLED → #include` entry matching the pattern of existing modules.
- Apply learning constraints as filters and project rules.
- Apply learning constraints as filters and project rules.
- Avoid repeating known false positives.
- Keep findings actionable and line-addressable.
- Do not include style preferences unless the project rule or safety impact is clear.

### Phase 2: 需求意图与实现完整性

**在进入编码规范检查前，先理解 MR 要做什么，并判断代码是否真正实现了意图。** 这是最容易被跳过但也是最致命的遗漏——代码可以零 MISRA 违规但完全没有实现需求。

#### 意图提取
- 从 MR 标题、描述、commit message、版本记录中提取本次变更的**功能意图清单**（如"新增DMA监控机制"、"适配TC367平台"）
- 识别意图对应的 ASIL 等级要求
- 识别是全新功能、平台移植、还是缺陷修复——不同类型的完整性判断标准不同

#### 实现覆盖度检查
- 逐条对照意图清单，验证代码变更是否**完整覆盖**了每条意图：
  - 功能是否端到端闭环？（初始化 → 运行 → 故障检测 → 故障上报 → 故障恢复 → 测试验证）
  - 所有 `#if ENABLED` 路径是否都能走到？（宏开关是否正确配了对？）
  - 错误路径是否和正常路径一样被覆盖？
- 识别**实现空白**：
  - 意图声明了但代码没做的（如"横展367平台"但缺少367特定的寄存器定义）
  - 代码做了但只做了一半的（如故障注入只支持2个通道，而非所有DMA通道）
  - 功能链路断裂的（如故障检测到了但没有通路能清除）

#### 范围一致性检查
- 变更中是否有**超出意图范围**的内容？——可能引入非预期的副作用
- 变更中是否有**看似无关的修改**？——如 `uint8 index` → `uint32 index`，需确认其必要性

#### 架构合理性
- 新增代码的架构模式是否和现有模块一致？（如 Monitor 函数、Test 函数、Diag 集成模式）
- 如果不一致，是有意改进还是疏忽？不一致是否引入新的风险？

#### 根因追溯（borrowed from `systematic-debugging` Phase 1）

> **Iron Law: NO finding WITHOUT root-cause investigation first.** 症状型 finding
> 是失败——它会引导 reviewer 在症状处打补丁而放过真正的故障源。

每条潜在 finding 在写入前必须先回答"这是症状还是根因？"按 systematic-debugging
Phase 1 推进：

1. **读相邻逻辑块完整代码**：不止看 `-U3` hunk，读完整 `#define` 组、完整 `switch`、
   完整 `struct`、完整函数——bug 常藏于 git diff 未显示的相邻行。
2. **复现故障路径**：从触发点（如 10ms 任务、NMI trap、test 入口）走到症状点，
   说明数据/控制如何流到此处。
3. **检查相关变更**：本 MR 还改了什么会与此 finding 相关？是否本文件只是症状、
   根因在另一文件？
4. **追踪数据流**：变量/指针/状态从何处产生、经过哪些中间层、在此处为何变成
   "错"——一直追到源头，在源头判定根因。
5. **定位根因**：根因锚点优先于症状锚点。

禁止"症状型 finding"——例如只写"这里没判 NULL"而不说明：
- 该指针来自哪个外部入口、上游是否有守卫；
- 为何 ASIL 等级要求此处必判（Dir 4.1）；
- 不判的后果沿数据流如何放大。

若追溯后发现根因不在本 MR diff 范围，标注 `diff-context-adjacent` 且
`confidence` 降级，body 内写明根因所在位置。

**架构级熔断规则**（对应 systematic-debugging "3+ fixes failed → 质疑架构"）：
若一条 finding 的修复需要大范围重构（跨多文件、改公共契约、动 NVM 布局等），
升 `severity: high`，`rule` 注明"架构级"，不要堆叠多条症状 finding 替代——
让 reviewer 一次看到架构问题，而非被多条小 finding 淹没。

### Phase 3: 强制编码规范检查

**原则：对变更代码执行 MISRA-C:2012 全量规则扫描（143 条 Rule + 16 条 Directive），不要被列举清单限制范围。** 以下为嵌入式安全项目中高频违规类别，作为扫描重点参考而非完整列表：

#### 运行时错误预防 (Dir 4.1)
- 除零、移位超限、数组越界
- **空指针解引用**：接受指针参数的函数（尤其 `uint8 *pBuf` 这类外部传入的缓冲区指针），首次解引用前必须检查 NULL。ASIL 级代码不允许假设调用者永传非空。若项目内已有 NULL 守卫模式（如 RTE 层 `pBuf != NULL`），新代码必须遵循。

#### 函数声明与链接 (Rule 8.2, 8.7, 8.13, 8.14)
- Rule 8.2：所有函数调用前原型必须可见。**新增模块时必须追踪完整 include 链**（caller.c → Compiler.h → module.h），确认编译器配置头文件中有对应的 `#if ENABLED → #include`。
- Rule 8.7：非外部使用的函数/对象加 `static`
- Rule 8.13：只读指针参数加 `const`
- Rule 8.14：内部链接使用 `static`

#### 类型安全 (Rule 10.1, 10.3, 11.3)
- 操作数不允许隐式类型转换
- 复合表达式中不允许隐式类型转换
- 指针类型转换必须显式/受限

#### 表达式与控制流 (Rule 12.1, 13.2, 14.3, 15.7, 16.3, 16.7, 17.2)
- 表达式括号不产生歧义
- 求值顺序不改变表达式值
- 控制表达式为布尔类型
- if-else if 链以 else 结尾
- switch 每个 case 以 break/return 结束，必须有 default
- 禁止递归

#### 指针与内存 (Rule 18.1, 21.12, 22.1)
- 指针算术仅用于数组
- 禁止动态内存分配（stdlib.h malloc/free 等）

#### 宏定义完整性
- 同一逻辑块内 `#define` 是否存在重复宏名（复制粘贴错误）？
- 版本号/Stage/ID 宏语义是否与宏名一致？
- 新增模块的 `_ENABLED` / `_DTC_SET` 等配置宏是否已定义？

#### 嵌入式 C 常见陷阱
- `volatile`：硬件寄存器、中断共享变量是否正确加 volatile？
- 位域操作：寄存器位操作是否使用掩码宏而非魔数？
- 字节序：多字节数据在 CAN/LIN/ETH 通信中字节序是否正确？
- 对齐：结构体是否存在对齐问题（packed 属性）？
- 指针别名：是否存在违反 strict aliasing 规则的转换？
- ISR 中是否调用了非中断安全函数（printf/malloc 等）？
- 编译器优化可能导致的 volatile 丢失

#### AUTOSAR 相关检查
- [ ] SWC 接口（RPort/PPort）定义是否符合 ARXML？
- [ ] RTE 接口调用是否正确（Rte_Call / Rte_Write / Rte_Read）？
- [ ] BSW 模块调度顺序是否有依赖问题？
- [ ] NvM 块管理是否正确（写入阈值、校验和）？
- [ ] EcuM / BswM 状态机转换是否符合设计？
- [ ] DET（Default Error Tracer）报错是否被处理？

### Phase 4: TC3xx 平台专项检查

#### 编译依赖与 include 链（新增模块必检）
- [ ] **新增 .c/.h 模块时**：验证 `FctlSftyLevel3_Compiler.h` 中已添加对应的条件 include，模式匹配现有模块：`#if FCTLSFTYLEVEL3_<MODULE>_ENABLED` → `#include "FctlSftyLevel3_<Module>.h"`
- [ ] 验证所有调用新模块函数的位置（Test.c、Task.c 等）原型可见，无隐式声明风险
- [ ] 新增的 `_ENABLED` 宏是否已在编译器配置中定义（STD_ON 或 1U）
- [ ] 新增的 DTC/Dem Event ID 宏是否已分配
- [ ] NVM 结构体是否已添加新模块需要的字段

#### 寄存器与地址
- [ ] 寄存器地址是否正确匹配 TC3xx 数据手册？
- [ ] 访问 Safety Mechanism Register（如 SMU、SM）是否合规？
- [ ] Endinit 保护：关键寄存器写入前是否解锁（`IfxScuWdt_clearSafetyEndinit()`）？
- [ ] CPU 看门狗（Safety Watchdog / CPU Watchdog）操作是否正确？

#### 内存与MPU
- [ ] 代码是否在正确的内存段（PFlash / DFlash / LMU / SPRAM）？
- [ ] 是否配置了 MPU（Memory Protection Unit）保护关键区域？
- [ ] 是否存在 DSPR/PSPR/LMU 的数据一致性问题？
- [ ] 内存分区（如 TCM、SRAM）是否正确使用？
- [ ] Cache 操作（DCache/ICache）是否有 clean/invalidate？

#### 中断系统
- [ ] 中断优先级配置是否符合系统要求？
- [ ] 中断服务函数是否使用 `IFX_INTERRUPT` 宏正确声明？
- [ ] 是否有嵌套中断/中断优先级反转风险？
- [ ] 临界区保护是否使用 `IfxCpu_disableInterrupts()`/`restoreInterrupts()`？

#### DMA
- [ ] DMA 传输是否正确配置源/目的地址和传输大小？
- [ ] DMA 中断回调中是否存在竞态条件？
- [ ] DMA 与 CPU 之间数据一致性处理？

#### GTM / TIM / ATOM
- [ ] GTM 配置中 TIM/ATOM/TOM 的时基配置是否正确？
- [ ] ARU 连接是否匹配需求？
- [ ] PWM 信号占空比/频率配置是否在安全范围内？

#### ADC / EVADC
- [ ] ADC 转换队列优先级配置是否合理？
- [ ] 结果读取是否在转换完成后（同步/异步）？
- [ ] 结果寄存器数据类型是否正确（如 `IfxVadc_AdcResult`）？

#### CAN (MCMCAN)
- [ ] CAN 消息 ID（标准/扩展）是否与 DBC 一致？
- [ ] CAN 数据长度（DLC）配置是否正确？
- [ ] PDU 路由（CAN -> RAM -> 应用）是否正确？
- [ ] CAN 唤醒和网络管理报文处理是否遵循项目规范？

### Phase 5: 功能安全 (ISO 26262) 审查

- [ ] ASIL 等级对应的开发措施是否落实？（如 QM / ASIL-A/B/C/D）
- [ ] E2E（End-to-End）通信保护是否实现？（CRC、序列号、超时）
- [ ] Safety Mechanism 是否覆盖了已识别的故障模式？
- [ ] 故障响应：检测到错误后，模块是否进入安全状态？
- [ ] FMEDA 覆盖：代码覆盖率是否满足相应 ASIL 等级要求？
- [ ] 冗余/多样性：关键路径是否有冗余实现？
- [ ] 看门狗：程序流监控（Dog 刷新）是否在正确位置？
- [ ] 独立的两个 MCU 核心之间的比较逻辑是否正确？
- [ ] 是否有 FBCFI（基于软件的故障控制流检查）？

### Phase 6: 资源与性能分析
- [ ] ROM 使用：新增代码的 Flash 占用是否在预算内？
- [ ] RAM 使用：全局/静态变量、堆栈使用是否在预算内？
- [ ] 堆栈分析：是否存在递归或过深的函数调用链？
- [ ] 执行时间：关键路径的 WCET（最差执行时间）是否满足需求？
- [ ] 中断延迟：最高优先级中断的响应时间是否满足要求？
- [ ] CPU 负载：新增任务的 CPU 占用率是否在安全范围内？

### Phase 7: 代码注释与可维护性
- [ ] 公共 API 是否有 Doxygen 风格注释？
- [ ] 寄存器操作是否有注释说明为何这么配置？
- [ ] 关键算法是否有注释说明输入输出和限制条件？
- [ ] Todo/FIXME 是否有对应的工作项 ID？
- [ ] 是否存在大段无用注释或注释掉的代码？
- [ ] 是否按照D:\Users\Documents\00_Workspace\00_Platform\00_Safty\00_Documents\02_software_quality_management\ZX-WI-C2-XX 嵌入式软件开发注释规范.md中的要求进行注释？

### Phase 8: BSW Review CheckList 全量核查（源自 BSW Review Check List v1.00.002）

**触发条件**：任何 AUTOSAR BSW / TC3xx 项目的代码 review 都必须逐条走一遍此 CheckList。完整清单见 `assets/bsw_review_checklist.md`（12 大类约 100 项）。

以下为 CheckList 分类概览，每项审查结果为 `OK / NG / N/A`。仅 NG 或潜在 NG 才转化为 finding。

- **§0 一般检查**：版本号、履历表、变更记录、子模块分支、完全编译
- **§1 Coding Guideline**：
  - §1.1 注释规则（Rule 2.2.x）
  - §1.2 缩进与换行（Rule 2.3.x）
  - §1.3 运算符（Rule 2.4.x）
  - §1.4 初始化（Rule 2.5.x）
  - §1.5 控制语句（Rule 2.6.x，含 case break 分割）
  - §1.6 宏与优先级（Rule 3.1.x，宏必须括号明确优先级）
  - §1.7 通用编码：除零/下溢/显性转换/static/结构体对齐/`_Static_assert`/boot-app 结构体一致/for 循环规范/多 bit 标志值
- **§2 Flash**：读写正常、地址重复、lsl/ld/lcf 段分配、Pflash 擦除函数重定位 RAM、EEPROM 默认值清理、拷贝范围用宏定义、地址段合理、校验、堆栈冗余、擦写互斥、**正常运行期禁止周期型/事件型立即存储**、等待次数 1M~3M
- **§3 Interrupt**：清零标志位、关中断时间、逻辑复杂度、优先级、进入中断使能全局中断
- **§4 RAM**：堆栈溢出配置、`#pragma` 固定地址、Section 重叠、共享变量 volatile / NoCache、NVM 4/8 字节对齐（`memmap aw4`）
- **§5 Watchdog**：大数据读写喂狗、耗时任务喂外部狗、硬件喂狗有效、while 中喂狗次数限制、监控周期 200~250ms、阈值 50%~80%、Slow Mode ≥ 8s
- **§6 UDS**：部件相关诊断服务
- **§7 OS**：不手动改工具链生成代码
- **§8 RTE**：变量跨模块影响、不篡改其它模块变量
- **§9 Cybersecurity**：无明文密钥（缺省除外）、密钥生命周期不超一个原子函数
- **§10 工具链**：ETAS/EB 配置与代码一致（ECU→BSW→RTE→Os 完整流水）、不动 ASW General 目录、脚本一致
- **§11 Other**：变更有需求输入、符合需求

**报告方式**：在 `ai_findings.json` 的 finding 中，`rule` 字段引用 CheckList 条目号，例如 `"rule": "BSW CheckList §1.5.4 case-break"`。这样 reviewer 可以直接对应到工程 CheckList 表格填 NG/OK。



## Output

Write `ai_findings.json`. Preserve it as raw AI output.

Each finding should include stable fields that downstream selection and line-comment scripts can use:

```json
{
  "id": "F001",
  "severity": "high",
  "file": "src/example.c",
  "line": 123,
  "title": "Short finding title",
  "body": "Why this is a real issue and what should change.",
  "confidence": "medium",
  "rule": "project/MISRA/safety rule when applicable"
}
```

### Body formatting — MANDATORY (GitLab Markdown renders single `\n` as a soft break, collapsing sections into one line)

Every `body` MUST be structured Markdown with **blank-line-separated paragraphs** and **`**小标题**` section headings**, never single-`\n` run-on text. Required shape:

```
现象 intro paragraph (with file:line anchors)

- `file.c:NN` — what is there
- `file.c:NN` — what is there

**追溯**

paragraph tracing trigger → data/control flow → symptom point

**根因**

paragraph (or numbered list) pinning the root-cause layer, not the symptom

**修复方向**

1. step one
2. step two
3. step three
```

Rules:
1. Section labels `现象 / 追溯 / 根因 / 修复方向` are `**bold subheadings**` on their own line, with a blank line before AND after.
2. File:line enumerations in 现象, multi-cause 根因, and multi-step 修复方向 MUST be markdown bullet/numbered lists, **one item per line** — never comma-joined inline.
3. Use `\n\n` (blank line) between paragraphs. Single `\n` only within a list item.
4. Code snippets use fenced blocks (` ```c `).

The poster (`post_mr_comments.py`) prepends `🟡 **MEDIUM — title**` + blank + body + blank + `> Rule: ...` blockquote; supply only the body in this shape.

**Re-edit vs. repost**: if a pushed comment's formatting is wrong, do NOT delete-and-repost (loses replies, creates duplicate thread). Use `PUT /projects/:id/merge_requests/:iid/discussions/:discussion_id/notes/:note_id` with `{"body": new_body}` to edit in place; match the existing note to the finding by `(new_path, new_line)` position.


### Finding body structure (enforced — see 根因追溯 above)

Every `body` MUST follow the root-cause shape, not a bare symptom note:

1. **现象**：观察到的代码事实（一句话，含行号锚点）。
2. **数据流/调用链追溯**：从触发点或上游守卫走到此处，说明为何会到此状态。
   若 E-SafeNet 加密无法本地验证跨文件，写"（请人工确认 X 处是否 Y）"。
3. **根因**：定位到根因层（指针源头缺失守卫 / latch 无清除路径 / 配置宏未定义
   / NVM 布局未升级等），不是"这里没做 Z"。
4. **修复方向**：指向根因，非症状修补；若属架构级，标注且升 high。

示例（F002 of MR !41）：
> 现象：`FctlSftyLevel3_DMA0_Fault` 在 MonitorDMA 中置 TRUE 后无任何复位语句。
> 追溯：10ms 任务 → MonitorDMA → 置位 → 函数返回 → 下一周期再次进入 → 标志仍 TRUE
> （文件级 static，无清除路径）→ `Smu_SetAlarmStatus` 每 10ms 重触。
> 根因：故障标志 latch 后缺复位/单次触发语义，非"多写了一次 alarm"。
> 修复方向：在 MonitorDMA 末尾或 Diag 清除路径复位标志，或改"仅新触发时置位 alarm"。

不合规的 body（拒绝输出）：
> "这里设置了 fault flag 但没有清除。" — 无追溯、无根因、无修复方向。

## Escalation: Code-Reviewer Subagent (borrowed from `requesting-code-review`)

Default path is inline review — do NOT dispatch a subagent for every MR. Only
escalate when at least one trigger fires:

- A finding's `confidence` is `low` AND cross-file verification is blocked by
  E-SafeNet encryption (local grep returns garbled).
- MR changes ≥ 15 files OR raw diff ≥ 2000 lines (main-context pressure).
- You waver on whether a finding is real ≥ 2 times (uncertainty signal).
- The finding is architectural (NVM compatibility, ASIL grading, memory layout)
  and benefits from a fresh-eyes second opinion.

When triggered, dispatch a `general-purpose` subagent using the template at
`requesting-code-review/code-reviewer.md` with these placeholders:

- `[DESCRIPTION]` = MR title + MR description (intent list).
- `[PLAN_OR_REQUIREMENTS]` = MR intent checklist + summary of
  `review_learning_memory.md` constraints + the relevant Phase checklist
  (e.g. Phase 4 for TC3xx include-chain, Phase 5 for ISO 26262).
- `[BASE_SHA]` = `diff_refs.base_sha`.
- `[HEAD_SHA]` = `diff_refs.head_sha`.
- Append to the prompt: "Line numbers MUST be resolved via
  `resolve_diff_lines.py` (do not eyeball hunk headers). Output JSON aligned
  to the ai_findings.json schema (id/severity/file/line/title/body/confidence/rule).
  Read-only review — do not mutate the working tree."

Reconcile subagent findings with your own:
- Dedupe by (file, line, title similarity).
- On conflict, keep the higher-`confidence` finding.
- Append "（经子代理第二意见确认）" to the surviving finding's `body`.

When not triggered: stay inline, no subagent round-trip cost.

## Boundary

Do not push comments. Do not write `selected_findings.json`. Hand raw findings to `gitlab-review-learning-loop` for user disposition and selection.

## Post-Output: Handling Author Pushback (borrowed from `receiving-code-review`)

After the orchestrator pushes selected findings, the MR author (e.g.
huangzehui) may reply in the GitLab discussion disputing a finding. This
section governs your response. Code review feedback is a technical
assessment, not a command to obey.

Response mode: **阅读 → 理解 → 验证 → 评估 → 回应 → 实施**.

1. **复述技术论点**：先用一句话复述作者的反对理由，确认你理解对了，再决定
   是否 retract。不立即说"你说得对"。
2. **验证优先**：grep / 读 diff / 查 TC3xx 数据手册 / 必要时派子代理复核
   （见 Escalation 段）。evidence before retraction.
3. **若作者论点正确（finding 误判）**：retract 该 finding，简短说明依据，
   不敷衍附和、不堆道歉。
4. **若 finding 仍成立**：用技术理由反驳——引用具体行号、数据流、规范条目
   （MISRA Rule / BSW CheckList §X / learning memory 约束），不带防御情绪。
5. **YAGNI 检查**：作者称"应正规实现"时，grep 实际调用点——没人用 → 删
   finding；有人用 → 维持并说明。
6. **区分反馈来源**：搭档（本项目内 reviewer）的反馈可信赖、理解后直接实施；
   外部作者（MR 作者）的反馈先验证技术正确性、是否破坏现有功能、是否掌握
   完整上下文，再决定。
7. **底线**：外部反馈 = 待评估的建议，不是必须执行的命令。质疑、验证、然后
   实施（或反驳）。

Red flags — do NOT:
- retract a finding the moment the author pushes back without verification;
- agree with "好观点！" / "你说得太对了！" before evaluating technically;
- pile on new findings to placate the author;
- defend a finding with emotion instead of line/rule citations.
