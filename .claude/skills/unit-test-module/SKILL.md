---
name: unit-test-module
description: "FUSA_SP 宿主机单元测试全流程自动化 skill。含自学习机制——每次运行前读取历史经验，运行后写入新经验教训。对当前打开的模块源文件自动完成整套单元测试：识别模块 → 建骨架 → gcc 报错循环补 stub/fake → 契约骨架 apigen → 填断言 → make check 跑绿 + 覆盖率基线 → make report 白话报告 → 输出发现清单。零人工，人只裁决。覆盖率强制≥90%。"
version: "1.5.0"
author: "FUSA_SP test framework"
created: "2026-08-06"
updated: "2026-08-06"
---

# FUSA_SP 单元测试全流程自动化

> **Goal**: 用户打开某个模块源文件（如 `FctlSftyLevel3_BIST.c`），输入 `/unit-test-module`，skill 自动完成该模块的整套单元测试——骨架、断言、覆盖率门禁、白话报告全自动，零人工，人只裁决发现清单。

## 触发

- 用户输入 `/unit-test-module`
- 用户要求"对当前文件做单元测试""给这个模块写测试""全程自动化""帮我测这个模块"
- 用户当前 VSCode 打开的是 `01_Src` 下的 `FctlSftyLevel3_*.c` / `*.h` 安全库模块文件

## 前提校验（先做，立即返回）

1. 确认当前工作目录在 FUSA_SP 仓库（含 `01_Src/unit_test/` 框架）。若不在 → 明确告知"此 skill 仅适用于含 unit_test/ 框架的 FUSA_SP 仓库"，停止。
2. 确认 `unit_test/` 存在且 `unit_test/Makefile`、`unit_test/framework/mk/module.mk`、`unit_test/framework/scripts/gen_api_tests.py` 齐全。缺 → 停止并报告。

## 启动时读取经验（前提校验后立即执行，强制）

**每次运行必须**先读取 skill 自带的学习记录（存储在 skill 目录内，跨项目共享）：

1. **`<skill-dir>/learned/lessons.md`** — 跨模块通用经验（技术手段、失败模式、突破策略）
2. **`<skill-dir>/learned/MANIFEST.md`** — 已学习模块索引（查是否有当前模块的历史记录）
3. **`<skill-dir>/learned/<ModuleName>.md`** — 当前模块特定经验（若 MANIFEST 中有记录）

skill 目录即 `~/.claude/skills/unit-test-module/`。如果 `<skill-dir>/learned/` 不存在或为空，说明首次运行，记录"无历史经验，将从头探索"。

读取后在思考中总结 **3-5 条直接适用于当前模块的关键经验**。

额外读取项目级记忆（如果存在）：
- `memory/project_test_framework_status.md` — 框架现状
- `memory/feedback_*.md` — 用户反馈记录

## 完成时写入经验（步骤 8 之后立即执行，强制）

**每次运行结束后**，将经验写入 skill 自带目录（`<skill-dir>/learned/`），跨项目持久化：

### 写入 `<skill-dir>/learned/lessons.md`（通用经验）

新经验追加到文件末尾；若与已有条目本质相同则合并到已有条目。用表格而非纯文本：

```markdown
| 技术 | 场景 | 效果 | 来自模块 |
|------|------|------|---------|
| <新技术> | <适用场景> | <量化效果> | <M> |
```

失败模式也同样追加。

### 写入 `<skill-dir>/learned/<ModuleName>.md`（模块经验）

覆盖或创建，包含：基本信息（日期/覆盖率/用例数）、阻塞点→方案映射、未覆盖行及原因、发现清单状态、下次注意事项。

### 写入 `<skill-dir>/learned/MANIFEST.md`（索引）

新增或更新当前模块的行。

## 硬约束（不可违反，违反即失败）

- **生产代码零改动**：绝不修改 `01_Src` 下任何非 `unit_test/` 的 `.c`/`.h`。所有测试产物都在 `unit_test/` 内。
- **代码 + gcc 输出是唯一真相**：不靠记忆、不靠猜测模块行为。断言设计必须阅读被测 `.c` 的实际实现。
- **疑似缺陷/UB → 挂起进发现清单，绝不硬修**：测试跑出可疑行为（NULL 解引用、数组越界、未定义行为、逻辑疑似 bug），不给生产代码"打补丁掩盖"，而是把用例挂起（TEST_IGNORE_MESSAGE）并写入发现清单，交人工裁决。沿用 F1–F5 模式。
- **覆盖率棘轮只升不降**：`coverage.cfg` 的 LINE_MIN/BRANCH_MIN 基线首次设值，之后只升不降；基线变更必须与触发用例同一提交。
- **编译开关必须弹窗**：遇到 `#if FCTLSFTYLEVEL3_COMPOSITION_EN`、`#if FCTLSFTYLEVEL3_IR_ENABLED` 等编译开关保护的代码路径时，**必须弹窗**（AskUserQuestion）让用户选择启用（1）或禁用（0）该开关。选项列出开关名 + 两种路径的含义。若用户 2 小时内未响应，默认启用（=1，沿用 IR 模块 Compiler stub 的先例）。不得在用户未裁决的情况下自行决定开关值。
- **行覆盖率强制 ≥90%**：最终行覆盖率必须达到 90% 以上。如果达到瓶颈，必须逐行分析 gcov `#####` 未覆盖行，区分"可覆盖"vs"硬阻塞"，并先穷尽所有可覆盖路径。覆盖率是硬指标，不是建议。
- **`#define static` 暴露内部状态**：遇到 `static` 变量阻塞测试路径时，在 Compiler.h stub 中 `#include` 之后加 `#define static /* empty */`，使所有模块内 static 变量/函数变全局可见。测试代码可通过 `extern` 直接读写内部状态、调用 static 函数。这是嵌入式宿主测试的标准做法（Unity/CMock 均使用此技术）。注意：必须在所有标准头文件 include 之后、模块自身头文件之前放置 `#define static`，避免破坏第三方头文件。
- **硬件寄存器读覆盖（强制 100%）**：遇到 `*(uint32*)0xAF400000` 等硬编码绝对地址读时，按以下优先级处理：
  1. 先反汇编看指令编码：`gcc -S -O0` 编译，找到 `movl (%eax),%eax` 类指令，确认指令长度（通常 2 字节）
  2. 在 fake_deps.c 中加 `#include <windows.h>`，实现 `AddVectoredExceptionHandler` 回调
  3. 回调中检查 `ExceptionInformation[1]`（故障地址），匹配 0xAF400000 / 0xAF4001F0 时：设 `ContextRecord->Eax = 假定值`，`ContextRecord->Eip += 指令长度`，返回 `EXCEPTION_CONTINUE_EXECUTION`
  4. 暴露假定值控制变量（`fake_ucb_bhd0_value` 等）给测试用例
  5. 测试用例设假定值后正常调用被测函数，SEH 自动拦截硬件读、注入假定值、继续执行
  6. **禁止**：不要尝试 VirtualAlloc/mmap 映射硬件地址（32 位内核空间不可达）。**覆盖率 100% 是强制要求**，SEH 是达成手段。
- **Token 消耗必须汇报**：每次运行结束后，必须在步骤 8 输出中列出各步骤的 Token 消耗明细表（步骤/操作/估耗/占比/说明），并指出消耗最大的三个环节及优化建议。这是强制输出项，不可省略。

## 8 步全流程

当前文件名决定被测模块。**模块名 = 文件名去扩展名**，且必须以 `FctlSftyLevel3_` 前缀校验（如 `FctlSftyLevel3_BIST.c` → 模块 `FctlSftyLevel3_BIST`）。若文件名是 `.h`，先找同名 `.c`。

### 步骤 1 — 识别模块
- 取当前文件的文件名（去 `.c`/`.h` 扩展名）为模块名 `M`。
- 校验 `M` 以 `FctlSftyLevel3_` 开头；否则报错停止。
- 顺带读取该模块的 `.c` 与 `.h`，记录对外导出函数的数量和签名（供步骤 4/5）。

### 步骤 2 — 建骨架（缺则建）
- 若 `unit_test/modules/<M>/` 不存在：
  - 复制 `unit_test/modules/FctlSftyLevel3_IR/` 的三行 Makefile 模板（MODULE/FW/include pattern），改 `MODULE = <M>`。
  - 在 `unit_test/` 顶层 Makefile 的 `MODULES` 通配范围内确认 `<M>` 会被纳入（`$(wildcard modules/*/Makefile)` 自动发现，无需手改）。
- 若存在 → 跳过，保留已有测试。

### 步骤 3 — gcc 报错循环（补 stub/fake）
- 在 `unit_test/modules/<M>/` 下执行 `make build`（或 `make check` 的编译段）。
- 读 gcc 报错：缺符号 → 在 `stubs/`/`fakes/` 下补对应模块的 stub/fake（参照 `FctlSftyLevel3_IR` 的 fakes 套路：Gpt/Smu 等调用记录fake）。
- 循环"编译 → 补 → 再编译"直到编译通过。**这是自动化门槛最高的一步**，外部依赖全部用 fake 隔离，不碰真实硬件。

### 步骤 4 — 契约骨架
- 执行 `make apigen M=<M>`（或进入模块目录 `make apigen`）。
- 校验生成器托管区已种下：每个导出函数有 `/* api-gen: <fn> */` 标记 + `/* api-doc: item= | method= | purpose= */` 白话注释占位；孤儿（头文件已删函数）被清理；占位用例默认 TEST_IGNORE_MESSAGE 挂起。
- 若头文件零原型 → 生成器应报错拒绝落盘，此时停止并报告。

### 步骤 5 — 填断言（核心）
- 逐个读被测 `.c` 的每个导出函数实现，为契约用例填断言。
- **断言策略**：
  - **稳定性断言（golden/characterization）**：对可运行路径，用 gcc 实际输出回填期望值，验证"行为不回归"。自动可靠。
  - **语义断言（人工推断）**：对边界/非法输入，按函数实现语义写断言（合法输入守契约、非法输入不越界不破坏状态）。凡涉及安全语义的，视需要写入托管区内、`api-doc` 注释保持可读。
- **可疑行为** → 不硬修，挂起进发现清单（见步骤 8）。
- 契约用例每个 1-3 行断言即可，少量、聚焦。

### 步骤 6 — 跑绿 + 覆盖率基线
- 执行 `make check M=<M>` 到全绿（`N Tests 0 Failures` + `GATE PASS`）。
- 首个模块新建时：把当前覆盖率写入 `coverage.cfg` 作为基线（LINE_MIN/BRANCH_MIN）。
- 已有模块：若本次改动导致覆盖率跌破基线 → 补用例使其回升，或走基线变更流程（须与触发用例同提交）。

### 步骤 7 — 报告
- 执行 `make report M=<M>`。
- 校验 `test_report.html` 已生成：含白话"测试项/方法/目的"列、测试策略说明、逐函数覆盖率、原始输出。
- 顶层 `report/index.html` 汇总看板自动更新。

### 步骤 8 — 总结 + 发现清单
- 向用户汇报：模块名、用例数（P/F/IGNORED）、覆盖率、生成的报告路径。
- **输出发现清单**：列出本次测试中所有挂起的可疑项（疑似缺陷/UB），每条含：函数、现象、证据（gcc 输出/用例行号）、建议裁决人。沿 F1–F5 命名（F6、F7…）。
- 提示用户：发现项交人工裁决，生产修复走独立变更；裁决后由维护者解除挂起并填断言。

## 输出格式（步骤 8 汇报模板）

```
模块 <M> 单元测试完成
- 用例：N 通过 / M 失败 / K 挂起（IGNORED 为待裁决，非失败）
- 行覆盖率：xx.xx%（基线 xx.xx%）
- 报告：unit_test/report/index.html → <M>/test_report.html

发现清单（待人工裁决，不硬修）：
- Fx [function_name] 现象… 证据…

Token 消耗明细：
| 步骤 | 操作 | 估耗 | 占比 | 说明 |
|------|------|------|------|------|
| 1 | 识别+弹窗 | ~xxx | xx% | ... |
| 2 | 建骨架 | ~xxx | xx% | ... |
| ... | ... | ... | ... | ... |
| 合计 | | ~xxx | 100% | |

消耗最大三步：
1. <步骤名>（~xx%）— <原因>
2. <步骤名>（~xx%）— <原因>
3. <步骤名>（~xx%）— <原因>

优化建议：<1-2 条具体建议>
```

## 参考资料

- 框架用法：`unit_test/README.md`
- 覆盖与门禁：`unit_test/framework/mk/module.mk`、模块 `coverage.cfg`
- 契约生成器规则：`unit_test/framework/scripts/gen_api_tests.py`（explain()/gen_case()/api-doc 约定）
- 报告脚本：`unit_test/framework/scripts/gen_report_html.py`
- 契约测试一期计划与发现清单 F1–F5：`docs/superpowers/plans/2026-08-05-api-contract-testing-phase1.md`
- 既有试点模块参考：`unit_test/modules/FctlSftyLevel3_IR/`
- BIST 模块完整示例（`#define static` + 硬件寄存器旁路 + 98.55% 覆盖率）：`unit_test/modules/FctlSftyLevel3_BIST/`