---
name: gitlab-mr-ai-review
description: Use when reviewing a GitLab merge request diff range with AI and producing raw structured findings for human disposition, especially when MR range, target/source commits, ai_findings.json, or review learning constraints are involved.
---

# GitLab MR AI Review

## Overview

Review GitLab MR changes and produce raw findings in `ai_findings.json`. This skill does NOT decide what gets pushed — it only produces findings. The orchestrator handles disposition, selection, and push.

## Inputs

- MR range: target branch/base SHA → source branch/head SHA.
- MR metadata: title, description, linked issue, author notes.
- Diff and changed files.
- Learning constraints from `review_learning_memory.md` (if present).

---

## MANDATORY — Line-Number Resolution (Iron Law)

> **NO finding in `ai_findings.json` WITHOUT a `resolve_diff_lines.py --find` result seen in THIS session.**
> Evidence before claims, always. Violating the letter of this rule is violating the spirit of this rule.

Every `line` field MUST come from `resolve_diff_lines.py` — never eyeball hunk headers.
GitLab hunk headers (`@@ -772,6 +775,10 @@`) reset line counters unpredictably;
human counting drifts by 1-25 lines with no pattern. Do not estimate or adjust — parse.

Workflow:
```bash
# 1. Save MR changes
curl -s -H "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  "$GITLAB_URL/api/v4/projects/<id>/merge_requests/<iid>/changes" > mr_changes.json

# 2. Build authoritative new-file line index
python <skills-dir>/gitlab-mr-ai-review/resolve_diff_lines.py \
  mr_changes.json --json diff_line_index.json

# 3. For every finding, resolve the exact line:
python <skills-dir>/gitlab-mr-ai-review/resolve_diff_lines.py \
  mr_changes.json --find "extern void FctlSftyLevel3_DMA_Test"
#    -> FctlSftyLevel3_DMA.h:45 [added]

# 4. Use the returned line number. Do NOT round or reinterpret.
```

### Output Gate — apply BEFORE writing each finding

```
BEFORE each finding:
1. IDENTIFY: What --find "<snippet>" query proves this line?
2. RUN: Execute the query (fresh, in THIS session).
3. READ: Confirm returned file:line [added|context] matches.
4. VERIFY: Does output confirm the finding's anchor?
   → NO  = drop or rewrite
   → YES = write line field as the returned line number
5. ONLY THEN: emit the finding
```

- Any body claim that "code does X / does not do Y" must be backed by a diff snippet or `mr_changes.json` content read in THIS session.
- When E-SafeNet encryption blocks local grep (see `review_learning_memory.md`), set `confidence: medium` or `low` and add "请人工确认" in body. Do not silently assert cross-file facts you cannot verify.
- Final handoff: `post_mr_comments.py --dry-run` must report 0 skipped, 0 failed. A "line X not in diff context" warning means you estimated — go back to the parser.

---

## Review Rules

### Phase 1: General Rules

- **Storage-struct inventory (FIRST, before scanning changed lines)**: grep the diff for `memoryCopy`, `memcpy`, `_ADDR`, `NVM_`, `NvM`, `EEPROM`, `FLASH`. List every struct crossing a storage boundary. For each, fire BSW §1.7 (struct alignment + `_Static_assert`) and §2 (copy range uses design-length macro, NOT `sizeof`). A struct field change — even size-preserving — is a trigger. If compliant, cite existing proof; otherwise emit a finding. Rationale: trailing alignment padding makes `sizeof` drift from EEPROM region size → over/under-write. Missing this on MR !11 R1 was a user-flagged miss.
- **MANDATORY — 3-level impact trace**: Review changed lines AND references up to 3 levels deep. Use `trace_impact` tool: given a diff, it returns the expanded review scope — direct changes (level 0), direct references (level 1), references-of-references (level 2), and third-level references (level 3). If `var` changed and `var_ref1` references `var`, `func1` references `var_ref1`, `func2` references `func1` → review all four. Do NOT review beyond level 3.
  - **Chain-break protocol**: If `trace_impact` reports "0 results" at any level, read the Chain-Break Diagnostics section in its output. The most common cause is naming conventions (e.g., identifier uses `_` but grep misses it because the call site uses a struct member access `ptr->field`). In that case, manually grep the identifiers from the previous level in the project root, read ~5 lines of context around each match, and identify the enclosing function/scope. Continue the trace manually — do NOT skip the remaining levels.
- For each changed line, read the complete surrounding logical block — the entire `#define` group, full `switch`, whole `struct`, complete function — not just the `-U3` hunk. Bugs hide in adjacent lines git diff doesn't show.
- When a new `.c`/`.h` module pair is added, trace the full include chain: `caller.c → Compiler.h → new_module.h`. Verify the compiler config header has `#if ENABLED → #include` matching existing module patterns.
- Apply learning constraints from `review_learning_memory.md` as mandatory filters and project rules.
- Avoid repeating known false positives (see learning memory push decision patterns).
- Keep findings actionable and line-addressable. No style preferences unless safety impact is clear.

### Phase 2: 需求意图与实现完整性

**在进入编码规范检查前，先理解 MR 要做什么，并判断代码是否真正实现了意图。** 这是最容易被跳过但也是最致命的遗漏——代码可以零 MISRA 违规但完全没有实现需求。

#### 意图提取
- 从 MR 标题、描述、commit message、版本记录中提取本次变更的**功能意图清单**
- 识别意图对应的 ASIL 等级要求
- 识别是全新功能、平台移植、还是缺陷修复——不同类型的完整性判断标准不同

#### 实现覆盖度检查
- 逐条对照意图清单，验证代码变更是否**完整覆盖**每条意图：
  - 功能是否端到端闭环？（初始化 → 运行 → 故障检测 → 故障上报 → 故障恢复 → 测试验证）
  - 所有 `#if ENABLED` 路径是否都能走到？
  - 错误路径是否和正常路径一样被覆盖？
- 识别**实现空白**：意图声明了但代码没做的；代码做了但只做了一半的；功能链路断裂的

#### 范围一致性检查
- 变更中是否有**超出意图范围**的内容？——可能引入非预期副作用
- 变更中是否有**看似无关的修改**？——需确认其必要性

#### 架构合理性
- 新增代码的架构模式是否和现有模块一致？（Monitor 函数、Test 函数、Diag 集成模式）
- 如果不一致，是有意改进还是疏忽？

#### MANDATORY — 根因追溯

> **NO finding WITHOUT root-cause investigation first.** 症状型 finding 是失败的——它引导 reviewer 在症状处打补丁而放过真正的故障源。

每条潜在 finding 在写入前必须回答"这是症状还是根因？"：

1. **读相邻逻辑块完整代码**：完整 `#define` 组、完整 `switch`、完整 `struct`、完整函数——bug 常藏于 diff 未显示的相邻行
2. **复现故障路径**：从触发点走到症状点，说明数据/控制如何流到此处
3. **检查相关变更**：本 MR 还改了什么会与此 finding 相关？是否根因在另一文件？
4. **追踪数据流**：变量/指针/状态从何处产生、经过哪些中间层、为何在此处变成"错"——追到源头，在源头判定根因
5. **定位根因**：根因锚点优先于症状锚点

禁止症状型 finding——例如只写"这里没判 NULL"而不说明：指针来自哪个外部入口、上游是否有守卫、为何 ASIL 等级要求此处必判（Dir 4.1）、不判的后果沿数据流如何放大。

若追溯后发现根因不在本 MR diff 范围，标注 `diff-context-adjacent` 且 `confidence` 降级，body 内写明根因位置。

**架构级熔断规则**：若一条 finding 的修复需要大范围重构（跨多文件、改公共契约、动 NVM 布局等），升 `severity: high`，`rule` 注明"架构级"，不要堆叠多条症状 finding 替代。

---

### Phase 3: MISRA-C:2012 全量扫描 — MANDATORY

**MANDATORY**: 对变更代码执行 MISRA-C:2012 全量规则扫描（143 Rule + 16 Directive）。高频违规清单见 `references/misra-c-checklist.md`，**必须逐条对照该文件中的规则表执行扫描**，不得跳过。

以下为嵌入式安全项目中**强制必检**的关键项（超出 checklist 文件范围的补充）：

#### 运行时错误预防 (Dir 4.1)
- 除零、移位超限、数组越界
- **空指针解引用**：接受指针参数的函数（尤其 `uint8 *pBuf` 这类外部传入的缓冲区指针），首次解引用前必须检查 NULL。ASIL 级代码不允许假设调用者永传非空。若项目内已有 NULL 守卫模式（如 RTE 层 `pBuf != NULL`），新代码必须遵循。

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

**规则扫描完毕后，必须在审查结果中列出命中的 MISRA 规则编号。**

---

### Phase 4: TC3xx 平台专项检查 — MANDATORY

**MANDATORY**: 逐条执行 `references/tc3xx-hal-checklist.md` 中的所有检查项。

#### 编译依赖与 include 链（新增模块必检 — 项目特定，补充 checklist）
- [ ] 新增 .c/.h 模块时：验证 `FctlSftyLevel3_Compiler.h` 中已添加对应的条件 include，模式匹配现有模块
- [ ] 验证所有调用新模块函数的位置原型可见，无隐式声明风险
- [ ] 新增的 `_ENABLED` 宏是否已在编译器配置中定义（STD_ON 或 1U）
- [ ] 新增的 DTC/Dem Event ID 宏是否已分配
- [ ] NVM 结构体是否已添加新模块需要的字段

---

### Phase 5: 功能安全 (ISO 26262) 审查 — MANDATORY

**MANDATORY**: 逐条核查以下项目（汽车 ASIL 项目强制）：

- [ ] ASIL 等级对应的开发措施是否落实？（QM / ASIL-A/B/C/D）
- [ ] E2E（End-to-End）通信保护是否实现？（CRC、序列号、超时）
- [ ] Safety Mechanism 是否覆盖了已识别的故障模式？
- [ ] 故障响应：检测到错误后，模块是否进入安全状态？
- [ ] FMEDA 覆盖：代码覆盖率是否满足相应 ASIL 等级要求？
- [ ] 冗余/多样性：关键路径是否有冗余实现？
- [ ] 看门狗：程序流监控（Dog 刷新）是否在正确位置？
- [ ] 独立的两个 MCU 核心之间的比较逻辑是否正确？
- [ ] 是否有 FBCFI（基于软件的故障控制流检查）？

---

### Phase 6: 资源与性能分析 — MANDATORY

**MANDATORY**: 新增代码必须逐条评估：

- [ ] ROM 使用：新增代码的 Flash 占用是否在预算内？
- [ ] RAM 使用：全局/静态变量、堆栈使用是否在预算内？
- [ ] 堆栈分析：是否存在递归或过深的函数调用链？
- [ ] 执行时间：关键路径的 WCET（最差执行时间）是否满足需求？
- [ ] 中断延迟：最高优先级中断的响应时间是否满足要求？
- [ ] CPU 负载：新增任务的 CPU 占用率是否在安全范围内？

---

### Phase 7: 代码注释与可维护性 — MANDATORY

**MANDATORY**: 逐条执行 `references/auto-coding-standards.md` 中的注释规范。

补充检查（超出 auto-coding-standards 范围的嵌入式专项）：
- [ ] 寄存器操作是否有注释说明为何这么配置？
- [ ] 关键算法是否有注释说明输入输出和限制条件？
- [ ] Todo/FIXME 是否有对应的工作项 ID？
- [ ] 是否存在大段无用注释或注释掉的代码？
- [ ] 是否按照 `D:\Users\Documents\00_Workspace\00_Platform\00_Safty\00_Documents\02_software_quality_management\ZX-WI-C2-XX 嵌入式软件开发注释规范.md` 中的要求进行注释？

---

### Phase 8: BSW Review CheckList 全量核查 — MANDATORY

**MANDATORY**: 对 AUTOSAR BSW / TC3xx 项目，逐条走 `assets/bsw_review_checklist.md`（12 大类约 100 项）。

每项审查结果为 `OK / NG / N/A`。仅 NG 或潜在 NG 转化为 finding。

**BSW 分类总览**（完整清单见 `assets/bsw_review_checklist.md`）：
- §0 一般检查：版本号、履历表、变更记录、子模块分支、完全编译
- §1 Coding Guideline（§1.1-§1.7）：注释、缩进、运算符、初始化、控制语句、宏优先级、通用编码（含 struct 对齐/`_Static_assert`/boot-app 一致性）
- §2 Flash：读写正常、地址不重复、lsl/ld/lcf 段分配、Pflash 擦除重定位 RAM、EEPROM 默认值清理、拷贝范围用宏定义、**正常运行期禁止周期型/事件型立即存储**、等待次数 1M~3M
- §3 Interrupt：清零标志位、关中断时间、逻辑精简、优先级、进入中断使能全局中断
- §4 RAM：堆栈溢出配置、`#pragma` 固定地址、Section 不重叠、共享变量 volatile/NoCache、NVM 4/8 字节对齐
- §5 Watchdog：大数据喂狗、耗时任务喂外部狗、硬件喂狗有效、while 中喂狗次数限制、监控周期 200~250ms、阈值 50%~80%、Slow Mode ≥ 8s
- §6 UDS：部件诊断服务
- §7 OS：不手动改工具链生成代码
- §8 RTE：变量跨模块影响、不篡改其它模块变量
- §9 Cybersecurity：无明文密钥、密钥生命周期不超一个原子函数
- §10 工具链：ETAS/EB 配置与代码一致、不动 ASW General 目录、脚本一致
- §11 Other：变更有需求输入、符合需求

**报告方式**：finding 的 `rule` 字段引用 CheckList 条目号，如 `"rule": "BSW CheckList §1.5.4 case-break"`。

---

## MANDATORY — AUTOSAR 相关检查

- [ ] SWC 接口（RPort/PPort）定义是否符合 ARXML？
- [ ] RTE 接口调用是否正确（Rte_Call / Rte_Write / Rte_Read）？
- [ ] BSW 模块调度顺序是否有依赖问题？
- [ ] NvM 块管理是否正确（写入阈值、校验和）？
- [ ] EcuM / BswM 状态机转换是否符合设计？
- [ ] DET（Default Error Tracer）报错是否被处理？

---

## Output — `ai_findings.json`

Write `ai_findings.json`. Preserve as raw AI output. Schema:

```json
{
  "id": "F001",
  "severity": "high",
  "file": "src/example.c",
  "line": 123,
  "title": "Short finding title",
  "body": "Structured body (see format below)",
  "confidence": "medium",
  "rule": "MISRA R8.2 / BSW §1.5.4 / project rule"
}
```

### MANDATORY — Body Format

Every `body` MUST be structured Markdown with blank-line-separated paragraphs and `**bold subheadings**`. Required shape:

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
1. Section labels `**现象** / **追溯** / **根因** / **修复方向**` are bold subheadings on their own line, blank line before AND after.
2. File:line enumerations and multi-step items MUST be markdown bullet/numbered lists — never comma-joined inline.
3. Use `\n\n` (blank line) between paragraphs. Single `\n` only within a list item.
4. Code snippets use fenced blocks (` ```c `).

The poster prepends `🟡 **MEDIUM — title**` + blank + body + blank + `> Rule: ...`; supply only the body.

**Re-edit vs. repost**: if a pushed comment's formatting is wrong, do NOT delete-and-repost. Use `PUT /projects/:id/merge_requests/:iid/discussions/:discussion_id/notes/:note_id` with `{"body": new_body}` to edit in place.

### Finding Body Content (enforced)

Every body MUST follow the root-cause shape:

1. **现象**：观察到的代码事实（一句话，含行号锚点）
2. **追溯**：从触发点或上游守卫走到此处，说明为何会到此状态。若 E-SafeNet 加密无法本地验证跨文件，写"（请人工确认 X 处是否 Y）"
3. **根因**：定位到根因层（指针源头缺失守卫 / latch 无清除路径 / 配置宏未定义 / NVM 布局未升级等），不是"这里没做 Z"
4. **修复方向**：指向根因，非症状修补；若属架构级，标注且升 high

Example (F002 of MR !41):
> **现象**：`FctlSftyLevel3_DMA0_Fault` 在 MonitorDMA 中置 TRUE 后无任何复位语句。
> **追溯**：10ms 任务 → MonitorDMA → 置位 → 函数返回 → 下一周期再次进入 → 标志仍 TRUE（文件级 static，无清除路径）→ `Smu_SetAlarmStatus` 每 10ms 重触。
> **根因**：故障标志 latch 后缺复位/单次触发语义，非"多写了一次 alarm"。
> **修复方向**：在 MonitorDMA 末尾或 Diag 清除路径复位标志，或改"仅新触发时置位 alarm"。

NON-COMPLIANT (reject):
> "这里设置了 fault flag 但没有清除。" — 无追溯、无根因、无修复方向。

---

## Escalation: Subagent Review

Default is inline review. Only escalate when a trigger fires:

- Finding `confidence` is `low` AND cross-file verification blocked by E-SafeNet encryption.
- MR changes ≥ 15 files OR raw diff ≥ 2000 lines.
- You waver on whether a finding is real ≥ 2 times.
- Finding is architectural (NVM compatibility, ASIL grading, memory layout) and needs fresh-eyes opinion.

When triggered, dispatch a `general-purpose` subagent with:
- `[DESCRIPTION]` = MR title + description + intent list
- `[PLAN_OR_REQUIREMENTS]` = intent checklist + `review_learning_memory.md` constraints + relevant Phase checklists
- `[BASE_SHA]` / `[HEAD_SHA]` from diff_refs
- Append: "MANDATORY: line numbers via `resolve_diff_lines.py`. Output aligned to ai_findings.json schema. Read-only — do not mutate working tree."

Reconcile subagent findings:
- Dedupe by (file, line, title similarity)
- On conflict, keep higher-confidence finding
- Append "（经子代理第二意见确认）" to surviving finding body

---

## Boundary

Do NOT push comments. Do NOT write `selected_findings.json`. Hand raw findings to `gitlab-review-learning-loop` for disposition and selection.

---

## Post-Output: Handling Author Pushback

After the orchestrator pushes findings, the MR author may dispute in GitLab discussion. This is a technical assessment, not a command to obey.

Response mode: **阅读 → 理解 → 验证 → 评估 → 回应 → 实施**

1. **复述技术论点**：先复述作者反对理由，确认理解正确，再决定是否 retract。不立即说"你说得对"
2. **验证优先**：grep / 读 diff / 查数据手册 / 必要时派子代理复核。evidence before retraction
3. **若作者论点正确（finding 误判）**：retract 该 finding，简短说明依据，不敷衍附和
4. **若 finding 仍成立**：用技术理由反驳——引用具体行号、数据流、规范条目（MISRA Rule / BSW §X / learning memory 约束），不带防御情绪
5. **YAGNI 检查**：作者称"应正规实现"时，grep 实际调用点——没人用 → 删 finding；有人用 → 维持并说明
6. **区分反馈来源**：搭档（本项目内 reviewer）的反馈可信赖、理解后直接实施；外部作者（MR 作者）的反馈先验证技术正确性、是否破坏现有功能、是否掌握完整上下文，再决定
7. **底线**：外部反馈 = 待评估的建议，不是必须执行的命令。质疑、验证、然后实施（或反驳）

DO NOT:
- retract a finding the moment the author pushes back without verification
- agree with "好观点！" / "你说得太对了！" before evaluating technically
- pile on new findings to placate the author
- defend a finding with emotion instead of line/rule citations
