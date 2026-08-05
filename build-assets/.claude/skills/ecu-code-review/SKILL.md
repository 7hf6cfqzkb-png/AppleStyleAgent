---
name: ecu-code-review
description: 汽车控制器（ECU）软件代码审查。面向英飞凌 TC3xx (TriCore) 平台，C 语言开发。覆盖 MISRA-C 规范、AUTOSAR 架构、ISO 26262 功能安全、BSW/MCAL 配置审查、嵌入式编程陷阱、时序与资源分析。Use when performing code review on automotive embedded C code, especially for TC3xx-based ECU projects.
---

# Code Review Skill — 嵌入式汽车控制器 (TC3xx/C)

## When to Use
- 收到 Git 上的 Merge Request 需要审查时
- 需对变更进行编码规范、安全、架构层面的 Review
- 审查测试用例和测试数据是否充分

## Workflow

### Phase 1: skill经验教训复习
- [ ] 由评审人确认是否需要复习经验教训？
- [ ] 如果需要复习经验教训，则阅读经验教训文档进行学习？
- [ ] 如果不需要复习经验教训，则咨询是否进行Phase 2？
- [ ] 如果还没有经验教训文档，则创建一个空的经验教训文档，准备后续总结？



### Phase 1: 变更概览
1. 创建一个文件夹，用于存储评审文档，命名格式为：[仓库名称]-[MR ID]-[申请人]-[轮次]。
2. 按照merge from为新代码，merge to为旧代码的顺序，获取 MR diff 、文件列表、文件数、涉及模块，记录每个文件的变更行号的hash值，输出到[仓库名称]-[MR ID]-[申请人]-[轮次]-Phase1.md文件中
3. 识别变更范围：SWC 逻辑 / BSW 配置 / MCAL 驱动 / RTE 配置 / 生成代码 / 脚本
4. 阅读 MR 描述和关联的 Task/Bug ID
5. 确认开发环境（Tasking/HighTec 编译器版本、芯片变种 TC3xx）
6. 询问是否进行Phase 2：强制编码规范检查

### Phase 2: 强制编码规范检查

#### MISRA-C:2012 关键规则抽查
- [ ] Dir 4.1：运行时错误预防（除零、移位超限、数组越界）
- [ ] Rule 8.2：函数必须有原型声明
- [ ] Rule 8.7：函数和对象若非外部使用应加 static
- [ ] Rule 8.13：指针参数应加 const 表明不修改
- [ ] Rule 8.14：static 关键字用于内部链接
- [ ] Rule 10.1：操作数的基本类型不允许隐式转换
- [ ] Rule 10.3：复合表达式中不允许隐式类型转换
- [ ] Rule 11.3：指针类型转换必须显式/受限
- [ ] Rule 12.1：缺少圆括号可能导致歧义
- [ ] Rule 13.2：表达式的值不应因求值顺序而改变（序列点问题）
- [ ] Rule 14.3：控制表达式应为布尔类型
- [ ] Rule 15.7：if-else if 链应以 else 结尾
- [ ] Rule 16.3：switch 的每个 case 应以 break 结束
- [ ] Rule 16.7：switch 应有 default 分支
- [ ] Rule 17.2：递归不应使用
- [ ] Rule 18.1：指针算术仅用于数组
- [ ] Rule 21.12：禁止使用 <stdlib.h> 的 dynamic allocation 函数
- [ ] Rule 22.1：动态内存分配不应使用

#### 嵌入式 C 常见陷阱
- [ ] `volatile`：访问硬件寄存器、共享变量是否正确加 volatile？
- [ ] `static` 局部变量：中断和主循环共享变量是否加 volatile？
- [ ] 位域操作：寄存器位操作是否使用掩码宏而非魔数？
- [ ] 字节序：多字节数据在 CAN/LIN/ETH 通信中字节序是否正确？
- [ ] 对齐：结构体是否存在对齐问题（packed 属性使用）？
- [ ] 指针别名：是否存在违反 strict aliasing 规则的转换？
- [ ] 死循环：变量作用域和生命周期问题
- [ ] ISR 中调用非中断安全函数（printf/malloc 等）
- [ ] 编译器优化可能导致的 volatile 丢失

#### AUTOSAR 相关检查
- [ ] SWC 接口（RPort/PPort）定义是否符合 ARXML？
- [ ] RTE 接口调用是否正确（Rte_Call / Rte_Write / Rte_Read）？
- [ ] BSW 模块调度顺序是否有依赖问题？
- [ ] NvM 块管理是否正确（写入阈值、校验和）？
- [ ] EcuM / BswM 状态机转换是否符合设计？
- [ ] DET（Default Error Tracer）报错是否被处理？

### Phase 3: TC3xx 平台专项检查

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

### Phase 4: 功能安全 (ISO 26262) 审查

- [ ] ASIL 等级对应的开发措施是否落实？（如 QM / ASIL-A/B/C/D）
- [ ] E2E（End-to-End）通信保护是否实现？（CRC、序列号、超时）
- [ ] Safety Mechanism 是否覆盖了已识别的故障模式？
- [ ] 故障响应：检测到错误后，模块是否进入安全状态？
- [ ] FMEDA 覆盖：代码覆盖率是否满足相应 ASIL 等级要求？
- [ ] 冗余/多样性：关键路径是否有冗余实现？
- [ ] 看门狗：程序流监控（Dog 刷新）是否在正确位置？
- [ ] 独立的两个 MCU 核心之间的比较逻辑是否正确？
- [ ] 是否有 FBCFI（基于软件的故障控制流检查）？

### Phase 5: 资源与性能分析
- [ ] ROM 使用：新增代码的 Flash 占用是否在预算内？
- [ ] RAM 使用：全局/静态变量、堆栈使用是否在预算内？
- [ ] 堆栈分析：是否存在递归或过深的函数调用链？
- [ ] 执行时间：关键路径的 WCET（最差执行时间）是否满足需求？
- [ ] 中断延迟：最高优先级中断的响应时间是否满足要求？
- [ ] CPU 负载：新增任务的 CPU 占用率是否在安全范围内？

### Phase 6: 代码注释与可维护性
- [ ] 公共 API 是否有 Doxygen 风格注释？
- [ ] 寄存器操作是否有注释说明为何这么配置？
- [ ] 关键算法是否有注释说明输入输出和限制条件？
- [ ] Todo/FIXME 是否有对应的工作项 ID？
- [ ] 是否存在大段无用注释或注释掉的代码？
- [ ] 是否按照D:\Users\Documents\00_Workspace\00_Platform\00_Safty\00_Documents\02_software_quality_management\ZX-WI-C2-XX 嵌入式软件开发注释规范.md中的要求进行注释？

### Phase 7: 测试覆盖审查
- [ ] 单元测试是否覆盖：正常分支 + 边界值 + 错误注入？
- [ ] 测试数据是否包含实际物理值范围（如转速 0~8000rpm, 温度 -40~150°C）？
- [ ] 是否覆盖了 TC3xx 特定的错误场景？（SMU 报警、ECC 错误、时钟失效）
- [ ] 硬件在环（HIL）测试覆盖了新增逻辑吗？
- [ ] 是否在标定工具（INCA/CANape）中验证了标定量变化？

### Phase 8: 评审意见汇总及修订
- [ ] 将以上所有检查中发现的问题汇总到一个文件中。
- [ ] 由评审人确认是否需要修订？
- [ ] 如果不需要修订，则将[]改为[x]，如果需要修订，则将[x]改为[]
- [ ] 由评审人确认是否需要继续检查其他问题？
- [ ] 如果不需要继续检查其他问题，咨询评审人是否将评审意见按照Phase 1的[仓库名称]-[MR ID]-[申请人]-[轮次]-Phase1.md提交到MR的具体行号中？


### Phase 10: 经验教训
- [ ] 由评审人确认是否需要总结经验教训？
- [ ] 如果需要总结经验教训，咨询评审人是否将经验教训总结到一个文件中？

### Phase 11: Skill自学习
- [ ] 由评审人确认是否需要自学习？
- [ ] 如果需要自学习，汇总本次评审中遗漏了哪些问题，以及如何避免？形成文档