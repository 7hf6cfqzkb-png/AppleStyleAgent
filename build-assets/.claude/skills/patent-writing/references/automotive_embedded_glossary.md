# 汽车嵌入式软件专利术语库 (Automotive Embedded Software Patent Glossary)

## 电子电气架构 (E/E Architecture)
| 中文 | English | 说明 |
|------|---------|------|
| 电子控制单元 | ECU (Electronic Control Unit) | 汽车嵌入式核心控制单元 |
| 域控制器 | Domain Controller | 集成多个ECU功能的集中控制单元 |
| 中央计算平台 | Central Computing Platform | 整车级中央计算处理平台 |
| 区域架构 | Zonal Architecture | 按物理区域划分的E/E架构 |
| 车载网络 | In-Vehicle Network | 车内通信网络总称 |

## 车载通信协议
| 中文 | English | 说明 |
|------|---------|------|
| CAN/CAN-FD | Controller Area Network | 最常用的车载总线协议 |
| LIN | Local Interconnect Network | 低成本低速通信总线 |
| FlexRay | FlexRay | 高速确定性通信协议 |
| 车载以太网 | Automotive Ethernet | 高带宽车载通信 |
| 时间敏感网络 | TSN (Time-Sensitive Networking) | 确定性以太网扩展 |
| 面向服务的架构 | SOA (Service-Oriented Architecture) | 基于服务的通信架构 |

## AUTOSAR
| 中文 | English | 说明 |
|------|---------|------|
| AUTOSAR 经典平台 | AUTOSAR Classic Platform | 面向实时嵌入式系统的标准化架构 |
| AUTOSAR 自适应平台 | AUTOSAR Adaptive Platform | 面向高性能计算的标准化架构 |
| 运行时环境 | RTE (Runtime Environment) | 应用层与基础软件层的通信中间件 |
| 应用层软件组件 | SWC (Software Component) | AUTOSAR应用单元 |
| 基础软件 | BSW (Basic Software) | 标准化基础软件层 |
| 微控制器抽象层 | MCAL (Microcontroller Abstraction Layer) | 最底层硬件抽象 |

## 功能安全
| 中文 | English | 说明 |
|------|---------|------|
| ISO 26262 | ISO 26262 | 道路车辆功能安全标准 |
| 汽车安全完整性等级 | ASIL (Automotive Safety Integrity Level) | A/B/C/D四个等级 |
| 安全机制 | Safety Mechanism | 用于检测和避免系统失效的技术手段 |
| 故障处理 | Fault Handling | 故障检测、隔离、恢复处理流程 |
| 冗余设计 | Redundancy Design | 通过多重备份提高可靠性 |

## 信息安全
| 中文 | English | 说明 |
|------|---------|------|
| ISO 21434 | ISO 21434 | 道路车辆网络安全工程标准 |
| 安全硬件模块 | HSM (Hardware Security Module) | 嵌入式安全硬件 |
| 安全通信 | SecOC (Secure On-Board Communication) | AUTOSAR安全通信模块 |
| 安全启动 | Secure Boot | 启动过程的完整性验证 |

## 诊断
| 中文 | English | 说明 |
|------|---------|------|
| 统一诊断服务 | UDS (ISO 14229) | 标准化汽车诊断协议 |
| 车载诊断 | OBD (On-Board Diagnostics) | 车辆排放相关诊断 |
| 基于IP的诊断 | DoIP (Diagnostics over Internet Protocol) | 基于以太网的诊断 |
| 诊断故障码 | DTC (Diagnostic Trouble Code) | 故障诊断代码 |

## 软件工程
| 中文 | English | 说明 |
|------|---------|------|
| 引导加载程序 | Bootloader | ECU启动加载程序 |
| 板级支持包 | BSP (Board Support Package) | 板级硬件支持软件 |
| 实时操作系统 | RTOS (Real-Time Operating System) | 嵌入式实时操作系统 |
| OTA升级 | OTA (Over-The-Air) Update | 远程在线升级 |
| 差分升级 | Delta/Incremental Update | 仅升级变更部分的机制 |
