---
name: embedded-c-test
description: "嵌入式 C 语言测试 skill — 为嵌入式软件开发生成单元测试和接口测试代码。支持 Unity/CMock/Ceedling、cmocka、CppUTest 等主流框架，覆盖 Mock 生成、接口测试（HAL/驱动/UART/SPI/I2C/CAN）、覆盖率集成、双环境（宿主机/目标板）测试策略。当用户提到嵌入式测试、C 语言单元测试、接口测试、Mock 生成、测试覆盖率、交叉编译测试、Unity、CMock、Ceedling、cmocka、CppUTest，或需要为嵌入式 C 代码编写测试时，务必使用此 skill。"
version: "1.0.0"
author: "WorkBuddy"
created: "2026-08-03"
updated: "2026-08-03"
---

# Embedded C Test

> **Goal**: 帮助开发者为嵌入式 C 语言项目编写单元测试和接口测试，覆盖框架选型、测试代码生成、Mock 构建、覆盖率集成和双环境测试策略。

## When to Use

**触发场景**（满足任一即触发）：

- 用户要求为 C 语言（尤其嵌入式）代码编写单元测试或接口测试
- 用户提到 Unity、CMock、Ceedling、cmocka、CppUTest、FFF 等嵌入式测试框架
- 用户需要为 C 头文件生成 Mock / Stub / Fake
- 用户需要配置嵌入式测试覆盖率（gcov/gcovr/lcov）
- 用户需要解决交叉编译环境下的测试问题
- 用户提到 HAL 层测试、驱动测试、UART/SPI/I2C/CAN 协议测试
- 用户需要生成 Ceedling `project.yml` 或测试相关的 CMake 配置

## When NOT to Use

- 纯 C++ 项目测试（非嵌入式）— 用通用 C++ 测试方案即可
- 纯 Web/后端 API 接口测试 — 这是另一个领域
- 用户只是问"测试怎么写"的泛泛问题且未提及 C/嵌入式

---

## 核心工作流

```
用户提出测试需求
    │
    ├─ 1. 识别测试类型 ──── 单元测试? 接口测试? 两者?
    ├─ 2. 框架选型 ──────── 参考「框架选型决策表」
    ├─ 3. 分析被测代码 ──── 读取源文件/头文件，识别依赖
    ├─ 4. 设计测试策略 ──── 确定隔离策略（Mock/Stub/Fake）、运行环境
    ├─ 5. 生成测试代码 ──── 测试骨架 + 断言 + Mock + 构建配置
    └─ 6. 配置覆盖率 ────── gcov/gcovr（按需）
```

---

## 一、框架选型

根据项目特征选择测试框架。这是第一步，选错框架后续全错。

| 项目特征 | 推荐框架 | 理由 |
|----------|---------|------|
| 纯 C 项目，需要完整测试流程 | **Unity + CMock + Ceedling** | 一站式：构建+测试+Mock+覆盖率 |
| 纯 C 项目，不希望引入 Ruby 依赖 | **cmocka** | 纯 C，内置 Mock，仅依赖 libc |
| C/C++ 混合项目 | **GoogleTest + GoogleMock** | C++ 生态最强 |
| TDD 嵌入式入门 / 偏好手动 Mock | **CppUTest** | 内置内存泄漏检测 |
| 资源极度受限裸机目标板 | **Unity**（精简配置） | 最小 ROM，输出可重定向 |
| 安全关键系统（DO-178C / ISO 26262） | **Unity/Ceedling + gcov + HIL** | 需覆盖率达标 + 硬件在环 |

### 选型关键问题

向用户确认以下问题：

1. **项目是否有 Ruby 环境？** — 无 Ruby 则排除 Ceedling/CMock
2. **目标板 RAM/ROM 有多大？** — < 32KB RAM 裸机板考虑 Unity 精简模式
3. **是否需要目标板上运行测试？** — 需要 → 优先 Unity（可重定向输出）
4. **是否 C/C++ 混合？** — 是 → GoogleTest；否 → Unity 或 cmocka
5. **现有构建系统是什么？** — Make/CMake → cmocka 或手动整合 Unity；无 → Ceedling

> 框架深度对比详见 `references/frameworks-comparison.md`
> cmocka 完整指南详见 `references/cmocka-guide.md`
> Ceedling 完整指南详见 `references/ceedling-guide.md`

---

## 二、单元测试代码生成

### 2.1 测试文件结构（Unity 风格）

```c
// test/Test<ModuleName>.c
#include "unity.h"
#include "<ModuleName>.h"
// #include "Mock<Dependency>.h"  // CMock 自动生成

void setUp(void) {
    // 每个测试前执行：初始化被测模块
}

void tearDown(void) {
    // 每个测试后执行：清理状态
}

void test_<ModuleName>_<Behavior>_<Condition>(void) {
    // 1. Arrange — 准备输入和期望
    // 2. Act — 调用被测函数
    // 3. Assert — 验证结果
}
```

### 2.2 断言速查表

| 验证目标 | Unity 断言 | cmocka 断言 |
|----------|-----------|-------------|
| 条件为真 | `TEST_ASSERT_TRUE(cond)` | `assert_true(cond)` |
| 条件为假 | `TEST_ASSERT_FALSE(cond)` | `assert_false(cond)` |
| 整数相等 | `TEST_ASSERT_EQUAL(exp, act)` | `assert_int_equal(act, exp)` |
| 十六进制 | `TEST_ASSERT_EQUAL_HEX32(exp, act)` | `assert_int_equal(act, exp)` |
| 浮点（容差） | `TEST_ASSERT_FLOAT_WITHIN(delta, exp, act)` | `assert_float_equal(act, exp, eps)` |
| 字符串 | `TEST_ASSERT_EQUAL_STRING(exp, act)` | `assert_string_equal(a, b)` |
| 内存块 | `TEST_ASSERT_EQUAL_MEMORY(exp, act, size)` | `assert_memory_equal(size, a, b)` |
| 指针 | `TEST_ASSERT_EQUAL_PTR(exp, act)` | `assert_ptr_equal(a, b)` |
| NULL | `TEST_ASSERT_NULL(ptr)` | `assert_null(ptr)` |
| 数组 | `TEST_ASSERT_EQUAL_INT_ARRAY(exp, act, len)` | — |
| 位掩码 | `TEST_ASSERT_BITS(mask, exp, act)` | — |
| 范围内 | `TEST_ASSERT_INT_WITHIN(delta, exp, act)` | `assert_in_range(val, min, max)` |
| 带消息 | `TEST_ASSERT_EQUAL_MESSAGE(exp, act, "msg")` | — |
| 强制失败 | `TEST_FAIL_MESSAGE("msg")` | `fail_msg("msg")` |

### 2.3 测试命名规范

```
test_<ModuleName>_<FunctionName>_<Scenario>_<ExpectedResult>

示例:
test_LedDriver_TurnOn_FirstLed_LedBitSetHigh
test_FlashWrite_SectorBoundary_ReturnsError
test_UARTParse_InvalidFrameSize_DropsFrame
```

### 2.4 参数化测试

同一测试逻辑验证多组输入时，用参数化测试避免重复代码。

**Unity (Ceedling)**:
```c
TEST_RANGE([0, 15, 1])  // led 从 0 到 15，步长 1 → 16 次运行
void test_LedDriver_TurnOn_AllLeds_BitSetHigh(int led) {
    LedDriver_TurnOn(led);
    TEST_ASSERT_BIT_HIGH(led, virtualLeds);
}
```

更多参数化测试模式见 `references/test-patterns.md`。

---

## 三、Mock 生成策略

嵌入式测试核心挑战：隔离硬件依赖。四种 Test Double 各有适用场景。

| Test Double | 行为 | 适用场景 |
|-------------|------|---------|
| **Stub** | 返回预定义值，不验证调用 | 只需隔离依赖 |
| **Mock** | 验证调用次数/参数/顺序 | 验证交互行为 |
| **Fake** | 简化但可工作的实现 | 模拟持久化/存储 |
| **Spy** | 记录调用数据供验证 | 检查被测代码传出的数据 |

### 3.1 CMock 自动生成（推荐，需 Ruby + Ceedling）

在测试文件中 `#include "Mock<Module>.h"`，CMock 从头文件自动生成全部 Mock。

```c
#include "MockOven.h"   // CMock 自动生成

void test_Baking_Preheat_ShouldSucceed(void) {
    Oven_SetTemperatureF_Expect(400.0);           // 期望调用
    Oven_GetTemp_ExpectAndReturn(TRUE);            // 期望调用 + 返回值
    Oven_GetTemp_ReturnThruPtr_temp(400.0);        // 通过指针返回
    Time_SleepMs_Ignore();                         // 忽略调用
    TEST_ASSERT_TRUE(Baking_Preheat(400.0));
}
```

**CMock 生成的 Mock API 模式**:

| 功能 | 函数模式 |
|------|---------|
| 期望调用 | `Func_Expect(params)` |
| 期望调用 + 返回值 | `Func_ExpectAndReturn(params, ret)` |
| 忽略所有调用 | `Func_Ignore()` |
| 忽略并返回值 | `Func_IgnoreAndReturn(ret)` |
| 通过指针返回值 | `Func_ReturnThruPtr_<param>(val)` |
| 忽略特定参数 | `Func_Expect_IgnoreArg_<param>(...)` |

### 3.2 手写 Mock（无 Ruby 时）

**方式 A：链接器 `--wrap` 替换（cmocka 风格）**
```c
int __wrap_i2c_read(uint8_t addr, uint8_t reg) {
    return (int)mock();  // 从测试注入的返回值取值
}
// 测试中: will_return(__wrap_i2c_read, 0x1A);
// 链接: gcc -Wl,--wrap=i2c_read ...
```

**方式 B：依赖注入（函数指针表）**
```c
typedef struct {
    void  (*write)(uint8_t addr, uint8_t val);
    uint8_t (*read)(uint8_t addr);
} IO_Interface;

void sensor_init(const IO_Interface* io) { io->write(REG_CTRL, 0x01); }
// 测试中注入 mock_io 实现
```

> Mock 完整代码示例和 CMock 配置详见 `references/cmocka-guide.md` 和 `references/ceedling-guide.md`

### 3.3 Fake 实现（模拟持久化）

```c
static uint8_t fake_flash[FLASH_SIZE];
int flash_write_sector(uint32_t addr, const uint8_t* data, size_t len) {
    memcpy(&fake_flash[addr], data, len);
    return 0;
}
```

---

## 四、接口测试

### 4.1 接口层次与策略

| 接口层次 | 测试重点 | 隔离方式 |
|----------|---------|---------|
| **HAL 层接口** | 寄存器配置正确性 | Fake 寄存器映射 |
| **驱动 API** | 功能正确性、错误处理 | Mock 下层 HAL、Fake 硬件 |
| **通信协议接口** | 协议一致性、边界帧 | Mock 总线层 / 仿真器 |
| **模块间函数接口** | 契约一致性、参数边界 | Mock 被依赖模块 |
| **RTOS 接口** | 任务调度、同步原语 | Mock RTOS API |

### 4.2 Test Double 选择决策树

```
需要验证"是否调用了正确的接口"？ → Mock（验证交互）
     │ 否
     ├─ 需要一个"能工作的简化实现"？ → Fake（如 RAM 模拟 Flash）
     │    │ 否
     │    ├─ 只需要返回固定值？      → Stub
     │    │    │ 否
     │    │    └─ 需要记录传出的数据？→ Spy
```

> UART/SPI/I2C/CAN 协议测试完整代码示例详见 `references/protocol-testing.md`

---

## 五、构建配置

### 5.1 Ceedling `project.yml` 基本配置

```yaml
:project:
  :use_mocks: TRUE
  :build_root: build/
:paths:
  :test: [test/**]
  :source: [src/**]
  :include: [inc/**]
:cmock:
  :plugins: [:ignore, :ignore_arg, :expect_any_args, :return_thru_ptr]
:plugins: [stdout_pretty_reports, gcov]
```

```bash
ceedling test:all          # 运行所有测试
ceedling test:LedDriver    # 运行特定模块
ceedling gcov:all          # 覆盖率分析
```

> 完整配置模板见 `assets/project.yml.template`，详细指南见 `references/ceedling-guide.md`

### 5.2 CMake 模板（cmocka / 手动 Unity）

```cmake
enable_testing()
function(add_module_test name test_src module_src)
    add_executable(${name} ${test_src} ${module_src})
    target_link_libraries(${name} PRIVATE cmocka)
    add_test(NAME ${name} COMMAND ${name})
endfunction()
add_module_test(test_led_driver test/test_led_driver.c src/led_driver.c)
```

> 交叉编译测试构建详见 `references/cross-compile-testing.md`

---

## 六、覆盖率集成

### 宿主机标准流程

```bash
gcc -fprofile-arcs -ftest-coverage -O0 -g -o test_runner test.c module.c
./test_runner
gcovr --html-details coverage.html
```

### 嵌入式目标板（无文件系统）

目标板无文件系统时需特殊处理：重定向 gcov 输出到 RAM → UART 导出，或用调试器读取内存。

> 嵌入式覆盖率完整方案详见 `references/coverage-embedded.md`

---

## 七、双环境测试策略

**核心原则：代码必须同时在宿主机和目标板上编译运行。**

### 测试金字塔

```
         /\
        /  \         HIL 测试 (5%)         ← 目标硬件 + 仿真器
       /    \
      /------\       硬件集成测试 (5-10%)   ← 评估板/目标板
     /        \
    /----------\     模块集成测试 (20-25%)  ← 宿主机/仿真器
   /            \
  /--------------\   单元测试 (60-70%)      ← 宿主机（快速反馈）
```

### 可测试性设计原则

1. **业务逻辑不直接操作硬件寄存器** — 通过 HAL 接口隔离
2. **依赖通过参数或函数指针注入** — 而非全局变量
3. **条件编译隔离平台差异** — `#ifdef UNIT_TEST` 切换 mock
4. **避免在 .c 中直接 #include 硬件头文件** — 用接口抽象

> 交叉编译、QEMU/Renode 仿真、CI 流水线详见 `references/cross-compile-testing.md`

---

## 八、参考文档索引

按需加载，不要一次性全部读取：

| 参考文档 | 内容 | 何时读取 |
|----------|------|---------|
| `references/frameworks-comparison.md` | 七大框架深度对比 | 用户需要详细对比框架时 |
| `references/test-patterns.md` | 测试模式库：边界值、状态机、错误注入 | 需要特定测试模式时 |
| `references/protocol-testing.md` | UART/SPI/I2C/CAN 协议测试代码 | 测试通信协议接口时 |
| `references/cross-compile-testing.md` | 交叉编译、双目标、QEMU/Renode | 需要在目标板测试时 |
| `references/coverage-embedded.md` | 嵌入式覆盖率、NASA embedded-gcov | 需要目标板覆盖率时 |
| `references/cmocka-guide.md` | cmocka 完整指南、`__wrap` 机制 | 选用 cmocka 时 |
| `references/ceedling-guide.md` | Ceedling 完整配置、Partials、Docker | 选用 Ceedling 时 |
| `references/memory-safety.md` | ASan/UBSan/Valgrind 使用 | 需要内存安全检测时 |

### 示例资源

| 文件 | 内容 |
|------|------|
| `assets/example_led_driver.h` | LED 驱动头文件示例（被测模块） |
| `assets/example_test_led_driver.c` | LED 驱动完整单元测试示例 |
| `assets/project.yml.template` | Ceedling 配置模板 |

---

## 九、代码生成规范

1. **一个被测模块对应一个测试文件** — `test/Test<Module>.c`
2. **每个测试函数只验证一个行为** — 不塞入多个不相关断言
3. **遵循 AAA 模式** — Arrange / Act / Assert，用注释分隔
4. **测试名描述行为而非实现** — `test_LedDriver_TurnOn_FirstLed_BitSetHigh`
5. **setUp/tearDown 管理状态** — 测试间不共享状态
6. **Mock 在 tearDown 中清理** — 避免期望泄漏
7. **先写边界测试再写正常路径** — 边界是 bug 高发区
8. **生成完整可编译代码** — 包含 include 和 test runner

### 生成检查清单

- [ ] 包含正确的 `#include`（框架 + 被测头文件 + Mock 头文件）
- [ ] `setUp()` / `tearDown()` 已实现（即使为空）
- [ ] 测试函数名遵循规范
- [ ] 每个测试遵循 AAA 模式
- [ ] Mock 期望与实际调用匹配
- [ ] 包含正常路径 + 边界 + 错误路径
- [ ] 构建配置（Ceedling/CMake）可运行

---

## 十、交互流程

1. **明确测试类型** — "你需要单元测试还是接口测试？或两者都要？"
2. **确认框架** — 展示框架选型决策表，根据项目约束推荐，让用户确认
3. **读取被测代码** — 读取用户指定的源文件和头文件
4. **分析依赖** — 识别需要 Mock 的依赖模块，向用户确认隔离策略
5. **生成代码** — 生成测试文件 + Mock + 构建配置
6. **提供运行命令** — 给出如何编译和运行测试的具体命令

如果用户没有指定框架，默认推荐 **Unity + CMock + Ceedling**（最主流嵌入式 C 测试方案），并说明理由。如果用户环境无 Ruby，推荐 **cmocka**。
