# 单元测试自学习知识库

## 2026-08-06 — FctlSftyLevel3_BIST

### 掌握的技术手段

| 技术 | 场景 | 效果 | 来自模块 |
|------|------|------|---------|
| `#define static /* empty */` | static 变量/函数阻塞 | 覆盖率 +35%，解锁全部内部状态 | BIST |
| **SEH 异常拦截注入** | 硬编码地址 `*(uint32*)0xAF400000` | **覆盖率达 100%**，2 字节指令 skip | BIST |
| flash 忙等待模拟 | `fake_dmu_busy_after_erase` | 覆盖两层 while 循环体 + 超时 | BIST |
| FAULTINJECT 链式触发 | 故障注入 → 两次 StartUpBIST 调用 | 覆盖告警 + 复位路径 | BIST |
| state machine 穷举 | 状态变量边界值笛卡尔积 | 所有分支有对应用例 | BIST |
| **Token 消耗明细汇报** | 每次测试完成后的强制输出 | 量化各步骤 token 占比，识别优化点 | 全局 |

### SEH 方案详解（覆盖硬编码地址的强制手段）

```
1. gcc -S -O0 反汇编 → 找到 movl (%eax),%eax (2字节: 8B 00)
2. fake_deps.c 加 AddVectoredExceptionHandler 回调
3. 回调匹配 ExceptionInformation[1] == 目标地址
4. 设 ContextRecord->Eax = 假定值, Eip += 2
5. 返回 EXCEPTION_CONTINUE_EXECUTION
6. 暴露假定值控制变量给测试用例
```

### 失败模式

| 模式 | 后果 | 改进 |
|------|------|------|
| VirtualAlloc 映射硬件地址 | ERROR_INVALID_ADDRESS | 直接用 SEH 方案 |
| 忘记重置 static 变量到初始值 | 测试间状态泄漏，假阳性/假阴性 | reset_state() 中重置所有 static 变量 |
| 多轮 gcov 迭代 | BIST 4 轮才达 100% | 先 `#define static` + 穷举状态组合 |

### 覆盖率突破策略（按优先级）

1. **`#define static`** — 解锁所有内部变量/函数
2. **SEH 异常拦截** — 覆盖硬编码地址读，达 100%
3. **状态机穷举** — 对所有 static 变量取边界值组合
4. **时序模拟** — fake 控制变量模拟硬件忙→闲
5. **链式调用** — 利用现有 API 间接设置内部状态

### Token 消耗典型分布（BIST 经验）

| 消耗大户 | 典型占比 | 原因 | 优化方向 |
|----------|---------|------|---------|
| 源文件读取（大 .c 文件） | 20-25% | 读 492 行 BIST.c + 生产头文件 | 后续模块复用缓存，首次必须支付 |
| gcov 分析（493 行 .gcov） | 15-20% | 逐行分析 ##### 未覆盖行 | 合并为一轮分析而非多轮 |
| 骨架文件写入（Compiler.h 大） | 15-20% | extern 声明 + 类型定义 | 模板化可节省 |
| 断言写入（api 文件） | 10-15% | 用例函数体 + reset_state | 不可避免 |
| 弹窗交互 | 5-10% | AskUserQuestion 往返 | 合并弹窗 |
