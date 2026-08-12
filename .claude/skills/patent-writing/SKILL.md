---
name: patent-writing
description: "专业撰写汽车嵌入式软件专利文档。Use when Codex needs to: (1) Draft patent applications/申请书 for automotive embedded software inventions, (2) Write patent claims (权利要求书), (3) Write patent specification/说明书 including technical field, background, summary, detailed description and drawings, (4) Draft patent abstract (摘要) with main drawings, (5) Create patent claim tree analysis, (6) Conduct patent prior-art analysis, (7) Handle CNIPA/USPTO/EPO patent office action responses, (8) Review patent infringement or freedom-to-operate analysis for automotive embedded systems."
---

# 汽车嵌入式软件专利撰写 (Patent Writing for Automotive Embedded Software)

## 总体流程 (Workflow)

### Step 1: 技术交底分析 (Technical Disclosure Analysis)
- 阅读并理解发明人提供的技术交底书
- 识别核心技术点：新颖点、创新点、与现有技术的区别
- 确定专利类型：发明专利 (Invention Patent) / 实用新型 (Utility Model)
- 评估可专利性：新颖性 (Novelty)、创造性 (Inventive Step)、实用性 (Industrial Applicability)

### Step 2: 专利检索与对比分析 (Prior Art Search)
- 检索现有技术专利和文献
- 分析对比文件，确定区别技术特征
- 评估技术方案是否具备创造性
- 确定专利保护范围的合理边界

### Step 3: 权利要求书撰写 (Drafting Claims)
- 按从宽到窄的层次撰写权利要求
- **独立权利要求 (Independent Claims)**: 包含全部必要技术特征
- **从属权利要求 (Dependent Claims)**: 增加附加技术特征
- 确保权利要求得到说明书的支持
- 针对汽车嵌入式软件特点：方法权利要求 + 系统/装置权利要求

### Step 4: 说明书撰写 (Drafting Specification)
- 技术领域 (Technical Field)
- 背景技术 (Background Art)
- 发明内容 (Summary of Invention) — 技术问题、技术方案、有益效果
- 附图说明 (Brief Description of Drawings)
- 具体实施方式 (Detailed Description)
- 撰写清楚、完整，使所属领域技术人员能够实现

### Step 5: 摘要与附图 (Abstract and Drawings)
- 撰写简洁的摘要（一般不超过300字）
- 指定最能说明技术方案的附图
- 标注附图说明

## 汽车嵌入式软件专利撰写要点 (Domain-Specific Guidelines)

### 可保护的客体类型 (Patentable Subject Matter)

1. **方法权利要求 (Method Claims)**
   - 汽车嵌入式软件的控制方法、处理流程、算法步骤
   - 例："一种汽车ECU的故障诊断方法，包括以下步骤：..."
   - 例："一种基于CAN总线的车载软件升级方法..."

2. **系统/装置权利要求 (System/Apparatus Claims)**
   - ECU、域控制器、传感器执行器系统架构
   - 例："一种汽车嵌入式控制系统，包括：至少一个电子控制单元(ECU)，所述ECU包含..."

3. **计算机可读存储介质 (Computer-Readable Medium)**
   - 存储有程序的计算机可读介质，用于执行所述方法

4. **车辆/整车 (Vehicle/System Level)**
   - 包含所述系统或方法的整车层级保护

### 汽车嵌入式软件技术领域关键词

- **电子电气架构 (E/E Architecture)**: 域集中式、中央计算平台、Zonal架构
- **车载网络 (In-Vehicle Networking)**: CAN/CAN-FD、LIN、FlexRay、车载以太网、TSN
- **AUTOSAR**: 经典平台 (CP)、自适应平台 (AP)、运行时环境 (RTE)
- **ECU 软件开发**: Bootloader、BSP、MCAL、OS、RTE、SWC、BSW
- **功能安全 (Functional Safety)**: ISO 26262, ASIL A-D、安全机制、故障处理
- **信息安全 (Cybersecurity)**: ISO 21434, 安全启动、安全通信、HSM、SecOC
- **OTA 升级**: 差分升级、回滚机制、升级安全
- **诊断 (Diagnostics)**: UDS (ISO 14229)、OBD、DoIP、故障码 DTC
- **感知与决策**: ADAS 感知融合、规控算法、V2X
- **嵌入式硬件**: 微控制器 (MCU)、SoC、FPGA、传感器、执行器

### 权利要求撰写技巧 (Claim Drafting Tips)

- **前序部分 (Preamble)**: 指明技术领域和现有技术共有的必要技术特征
- **特征部分 (Characterizing Part)**: 用"其特征在于"引出区别于现有技术的技术特征
- **功能限定 (Functional Limitation)**: 允许使用功能性限定，但需在说明书中有充分支持
- **软件专利的特殊表述**: 使用"其特征在于，所述方法包括"、"所述处理器被配置为"等
- **多侧撰写 (Multi-Aspect)**: 同时从方法、系统、介质、车辆多个角度保护

### 常见写法模板 (Templates)

#### 方法独立权利要求模板
```
一种[汽车嵌入式功能]的方法，其特征在于，包括：
  步骤S1：获取[输入信号/数据]；
  步骤S2：根据[预设条件]，对所述[输入]进行[处理/判断]；
  步骤S3：基于处理结果，控制[执行器/输出单元]执行[特定操作]。
```

#### 系统权利要求模板
```
一种[汽车嵌入式功能]的系统，其特征在于，包括：
  采集模块，用于获取[传感器数据/输入信号]；
  处理模块，与所述采集模块连接，用于根据[预设算法]对所述[数据]进行处理；
  执行模块，与所述处理模块连接，用于根据处理结果执行[控制操作]；
  其中，所述处理模块为[ECU/域控制器/中央计算平台]。
```

#### 从属权利要求模板
```
如权利要求1所述的方法，其特征在于，所述[步骤S2]还包括：
  对所述[数据]进行[滤波/标定/校验]处理。

如权利要求1所述的系统，其特征在于，所述处理模块包括：
  [存储器]和[处理器]，所述处理器执行存储在所述存储器中的计算机程序以实现所述方法。
```

## 关键提示 (Critical Tips)

1. **技术问题-技术方案-技术效果对应**: 每个技术特征都要说明其解决的技术问题和达到的技术效果
2. **上位概念化**: 将具体实现方式上位化到功能/原理层级，扩大保护范围
3. **分层撰写**: 独立权利要求保宽度，从属权利要求逐步限缩
4. **支持要求**: 说明书对权利要求的支持 — 每一个权利要求的术语都需在说明书中有定义或说明
5. **单一性**: 一件申请限于一项发明或一个总的发明构思
6. **汽车行业特殊考量**: 注意汽车安全等级对技术方案的影响，功能安全措施可作为创造性争辩要点
7. **软件与硬件结合**: 强调软件方法对硬件控制、信号处理、系统架构的改进

## 资源说明 (Resources)

### scripts/
- `generate_claim_template.py`: 生成权利要求书模板

### references/
- `cn_patent_guidelines.md`: 中国专利撰写规范要点
- `automotive_embedded_glossary.md`: 汽车嵌入式软件专利术语库
