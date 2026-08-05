---
name: unit-test-module
description: "FUSA_SP 宿主机单元测试全流程自动化 skill。对当前打开的模块源文件（如 FctlSftyLevel3_BIST.c）自动完成整套单元测试：识别模块 → 建骨架 → gcc 报错循环补 stub/fake → 契约骨架 apigen → 填断言 → make check 跑绿 + 覆盖率基线 → make report 白话报告 → 输出发现清单。零人工，人只裁决。当用户输入 /unit-test-module、或要求'对当前文件做单元测试''给这个模块写测试''全程自动化测试''帮我测这个模块'时使用。骨架/断言/门禁/报告全部自动完成，用户不做任何事。只适用于含 unit_test/ 框架的 FUSA_SP 仓库（01_Src）。"
version: "1.0.0"
author: "FUSA_SP test framework"
created: "2026-08-06"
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

## 硬约束（不可违反，违反即失败）

- **生产代码零改动**：绝不修改 `01_Src` 下任何非 `unit_test/` 的 `.c`/`.h`。所有测试产物都在 `unit_test/` 内。
- **代码 + gcc 输出是唯一真相**：不靠记忆、不靠猜测模块行为。断言设计必须阅读被测 `.c` 的实际实现。
- **疑似缺陷/UB → 挂起进发现清单，绝不硬修**：测试跑出可疑行为（NULL 解引用、数组越界、未定义行为、逻辑疑似 bug），不给生产代码"打补丁掩盖"，而是把用例挂起（TEST_IGNORE_MESSAGE）并写入发现清单，交人工裁决。沿用 F1–F5 模式。
- **覆盖率棘轮只升不降**：`coverage.cfg` 的 LINE_MIN/BRANCH_MIN 基线首次设值，之后只升不降；基线变更必须与触发用例同一提交。
- **托管区勿手改标记**：`<api-gen:cases>`/`<api-gen:run>` 之间为生成器托管区，不手改标记行；人工用例放 `</api-gen:run>` 之后。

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
- F6 [functin_name] 现象… 证据… 
- …
```

## 参考资料

- 框架用法：`unit_test/README.md`
- 覆盖与门禁：`unit_test/framework/mk/module.mk`、模块 `coverage.cfg`
- 契约生成器规则：`unit_test/framework/scripts/gen_api_tests.py`（explain()/gen_case()/api-doc 约定）
- 报告脚本：`unit_test/framework/scripts/gen_report_html.py`
- 契约测试一期计划与发现清单 F1–F5：`docs/superpowers/plans/2026-08-05-api-contract-testing-phase1.md`
- 既有试点模块参考：`unit_test/modules/FctlSftyLevel3_IR/`