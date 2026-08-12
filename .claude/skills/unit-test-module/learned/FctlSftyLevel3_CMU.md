# FctlSftyLevel3_CMU 测试经验

- **最后测试**：2026-08-06
- **覆盖率**：**100.00%**（67/67 行）
- **用例**：27（25P/0F/2I），分支 executed 100%，分支 taken 86.36%，调用 100%

## 模块特征
- 7 导出函数 + 3 static 函数
- **无 static 变量**（全部已是全局，不需要 `#define static` 但 static 函数仍需暴露）
- 双编译开关：`CMU_ENABLED` + `COMPOSITION_EN`
- 无硬编码绝对地址（寄存器通过 `&SCU_SYSPLLCON0` 指针传入 `Mcal_WriteSafetyEndInitProtRegMask`）
- 代码量：408 行 .c + 119 行 .h = 527 行

## 阻塞点 → 方案
- `Ifx_UReg_32Bit` 类型 CMU.h 中引用 → typedef 放在 `#include "FctlSftyLevel3_CMU.h"` 之前
- CMU 全局变量 fake_deps.c 重复定义 → 移除 fake_deps 中的定义（CMU.c 已提供）
- NULL 指针无守卫 → F8/F9 挂起 IGNORED
- `Mcal_WriteSafetyEndInitProtRegMask` 记录调用 → fake 记录 count/reg/val/mask 供断言验证

## 未覆盖行
无。100% 行覆盖率。

## 发现清单
- **F8**：`CMU_FaultInjection(NULL)` 无 NULL 守卫 — 待裁决
- **F9**：`CMU_Test(NULL)` 无 NULL 守卫 — 待裁决

## 下次注意
- coverage.cfg 基线 100.00
- 新增寄存器访问需在 fake_mcal 中增加对应 stub