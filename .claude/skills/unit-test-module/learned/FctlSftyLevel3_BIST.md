# FctlSftyLevel3_BIST 测试经验

- **最后测试**：2026-08-06
- **覆盖率**：**100.00%**（138/138 行）
- **用例**：29（27P/0F/2I），分支 taken 79.12%，调用 100%

## 模块特征
- 3 导出函数、2 static 函数、11 个 static 变量
- 编译开关：`FCTLSFTYLEVEL3_COMPOSITION_EN`=1
- 硬编码地址：`0xAF400000`、`0xAF4001F0`（UCB 寄存器）

## 阻塞点 → 方案
- static 变量不可访问 → `#define static /* empty */`
- 0xAF400000 segfault → SEH 异常处理拦截 + 注入假定值
- BIST_ReInit 第二层 while 未覆盖 → `fake_dmu_busy_after_erase` 模拟
- 告警路径需 SelfTestFail_Cnt≥3 → FAULTINJECT case1 链式调用 StartUpBIST×2

## 未覆盖行
无。100% 行覆盖率。

## 发现清单
- **F6**：`BIST_Test(NULL)` 无 NULL 守卫 — 待裁决
- **F7**：FAULTINJECT case2 UCB 读路径 — 已通过 SEH 覆盖，生产代码绝对地址读本身是裸机特性，目标板上正常

## 下次注意
- coverage.cfg 基线 100.00，不能跌破
- 若 BIST.c 新增硬件地址读，需在 fake_deps.c SEH 回调中增加对应地址