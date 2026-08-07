# TC3xx 硬件抽象层审查速查

## iLLD 库使用规范
- [ ] 使用 `Ifx_` 系列 API 还是直接访问寄存器？
- [ ] xxx_init() 配置参数是否正确（结构体成员是否填充完全）？
- [ ] Endinit 保护是否在调用前后正确加解锁？
- [ ] 模块启用/停用顺序是否符合手册要求？

## 通用寄存器操作
- [ ] 使用 `MODULE_XXX` 基地址宏
- [ ] 位操作使用 iLLD 宏：`MODULE_XXX.U.YYY.B.ZZ` 或 `MODULE_XXX.U.YYY.U`
- [ ] 写入关键寄存器前解锁：`IfxScuWdt_clearCpuEndinit()` / `IfxScuWdt_clearSafetyEndinit()`
- [ ] 操作后重新锁定：`IfxScuWdt_setCpuEndinit()` / `IfxScuWdt_setSafetyEndinit()`

## 看门狗操作
```c
// 正确模式
IfxScuWdt_clearCpuEndinit(IfxScuWdt_getCpuWatchdogPassword());
// 修改寄存器...
IfxScuWdt_setCpuEndinit(IfxScuWdt_getCpuWatchdogPassword());

// 喂狗（安全看门狗）
IfxScuWdt_clearSafetyEndinit(IfxScuWdt_getSafetyWatchdogPassword());
IfxScuWdt_setSafetyEndinit(IfxScuWdt_getSafetyWatchdogPassword());
```

## 中断声明
```c
// 正确方式
IFX_INTERRUPT(ISR_FunctionName, 0, ISR_PRIORITY_XX);
```

## 中断保存与恢复
```c
// 进临界区
boolean interruptState = IfxCpu_disableInterrupts();
// ... 临界区操作 ...
IfxCpu_restoreInterrupts(interruptState);
```

## Cache 操作
```c
// DMF 配置
IfxCpu_setDataMemory(IfxCpu_DataMemory_xx);  // 根据运行段选择

// Cache 刷新
IfxCpu_dcache_invalidate();   // 无效化 DCache
IfxCpu_dcache_clean();        // 刷出 DCache
IfxCpu_icache_invalidate();   // 无效化 ICache
```

## 常见 TC3xx 错误类型

| 错误类型 | 描述 | 检查内容 |
|----------|------|----------|
| Trap | CPU Trap 异常 | 是否正确处理 Trap 分类（TIN） |
| SMU Alarm | SMU 报警 | SMU 响应是否配置正确 |
| ECC 错误 | 内存 ECC 错误 | ECC 纠错/检错逻辑是否配置 |
| Bus Error | 总线访问错误 | 外设地址范围配置 |
| Safety 机制 | 安全机制触发 | FCE/SPB/CPU Compare 等 |
