# 嵌入式 C 测试框架深度对比

## 目录
1. [Unity](#unity)
2. [CMock](#cmock)
3. [Ceedling](#ceedling)
4. [cmocka](#cmocka)
5. [CppUTest](#cpputest)
6. [µnit](#μnit)
7. [GoogleTest + C](#googletest--c)
8. [对比总表](#对比总表)

---

## Unity

ThrowTheSwitch 社区维护的纯 C 单元测试框架，嵌入式 C 测试领域使用最广泛。

### 核心特点
- **纯 C 实现**：不需要 C++ 编译器，对 C 项目零侵入
- **极简核心**：两个头文件 + 一个 `.c` 文件，ROM 占用约几 KB
- **高度可配置**：通过编译符号配置整数宽度、浮点支持、输出方式
- **输出可重定向**：通过 `UNITY_OUTPUT_CHAR` 宏重定向到 UART/USB/RAM 缓冲区

### 资源受限处理器配置
```c
// unity_config.h — 16位处理器，无浮点
#define UNITY_INT_WIDTH 16
#define UNITY_EXCLUDE_FLOAT
#define UNITY_OUTPUT_START() uart_init(F_CPU, BAUD)
#define UNITY_OUTPUT_CHAR(a) uart_putchar(a)
#define UNITY_OUTPUT_COMPLETE() uart_complete()
```

### 大资源处理器配置
```c
#define UNITY_SUPPORT_64
#define UNITY_FLOAT_TYPE "double"
```

### 完整断言列表

| 类别 | 断言 |
|------|------|
| 基本 | `TEST_ASSERT_TRUE(c)`, `TEST_ASSERT_FALSE(c)`, `TEST_ASSERT(c)` |
| 整数 | `TEST_ASSERT_EQUAL_INT(exp, act)`, `TEST_ASSERT_EQUAL_UINT`, `TEST_ASSERT_EQUAL_HEX8/16/32` |
| 浮点 | `TEST_ASSERT_EQUAL_FLOAT(exp, act)`, `TEST_ASSERT_FLOAT_WITHIN(delta, exp, act)` |
| 字符串 | `TEST_ASSERT_EQUAL_STRING(exp, act)` |
| 内存 | `TEST_ASSERT_EQUAL_MEMORY(exp, act, size)` |
| 指针 | `TEST_ASSERT_NULL(p)`, `TEST_ASSERT_NOT_NULL(p)`, `TEST_ASSERT_EQUAL_PTR(exp, act)` |
| 数组 | `TEST_ASSERT_EQUAL_INT_ARRAY(exp, act, len)`, `TEST_ASSERT_EQUAL_HEX32_ARRAY` |
| 位 | `TEST_ASSERT_BITS(mask, exp, act)`, `TEST_ASSERT_BITS_HIGH(mask, act)`, `TEST_ASSERT_BITS_LOW(mask, act)` |
| 范围 | `TEST_ASSERT_INT_WITHIN(delta, exp, act)` |
| 消息 | 所有断言加 `_MESSAGE` 后缀：`TEST_ASSERT_EQUAL_MESSAGE(exp, act, "msg")` |
| 失败 | `TEST_FAIL()`, `TEST_FAIL_MESSAGE("msg")` |

### 优缺点
| 优点 | 缺点 |
|------|------|
| 最小依赖，可直接在目标硬件运行 | 本身不支持 mock（需 CMock） |
| 输出可重定向到任意通道 | 无内置 fixture（需 Ceedling 或手动） |
| 配置灵活，适配 8/16/32/64 位 | 无内置内存泄漏检测 |

### 适用场景
需要在目标硬件上直接运行测试、资源受限的嵌入式系统、纯 C 项目

---

## CMock

基于 Unity 的自动 Mock 生成工具，用 Ruby 编写，从 C 头文件自动生成 Mock 替身代码。

### 工作原理
1. 读取模块头文件（如 `Oven.h`）
2. 解析所有函数原型
3. 自动生成 `MockOven.h` 和 `MockOven.c`
4. 生成的 Mock 函数支持：期望调用次数、参数验证、返回值设定、忽略参数

### 自动生成的 Mock API 模式

| 功能 | 生成的函数名 | 示例 |
|------|-------------|------|
| 期望调用（指定参数） | `Func_Expect(params)` | `Oven_SetTemperatureF_Expect(350.0)` |
| 期望调用 + 返回值 | `Func_ExpectAndReturn(params, ret)` | `Oven_GetTemp_ExpectAndReturn(350.0)` |
| 忽略该函数所有调用 | `Func_Ignore()` | `Time_SleepMs_Ignore()` |
| 忽略但返回值 | `Func_IgnoreAndReturn(ret)` | `GPIO_Read_IgnoreAndReturn(1)` |
| 期望 N 次调用 | `Func_ExpectAndReturn(params, ret, count)` | — |
| 忽略特定参数 | `Func_ExpectWithArgs(...)` | 需启用 `:ignore_arg` 插件 |
| 通过指针返回值 | `Func_ReturnThruPtr_<param>(val)` | 需启用 `:return_thru_ptr` 插件 |

### Ceedling 中的 CMock 配置
```yaml
:cmock:
  :when_no_prototypes: :warn
  :enforce_strict_ordering: TRUE
  :plugins:
    - :ignore
    - :ignore_arg
    - :expect_any_args
    - :callback
    - :return_thru_ptr
  :treat_as:
    uint8_t:  HEX8
    uint16_t: HEX16
    uint32_t: UINT32
    bool:     UINT8
  :defines:
    - CMOCK_MEM_ALIGN=1
```

---

## Ceedling

用 Ruby 编写的 C 语言自动化测试构建系统，整合 Unity + CMock + CException。

### 核心能力

| 特性 | 说明 |
|------|------|
| 约定驱动构建 | `TestRecipe.c` 自动链接 `Recipe.c`；`#include "MockOven.h"` 自动生成 mock |
| 增量构建 | 依赖追踪和增量重编译 |
| Partials（1.1+） | 单个测试可混合使用 mock 和真实函数 |
| 参数化测试 | 支持 Unity 的 `TEST_RANGE` |
| 插件系统 | GCov、Valgrind、Cppcheck、JUnit XML、CI 集成 |

### 常用命令
```bash
ceedling new MyProject                    # 创建新项目
ceedling test:all                         # 运行所有测试
ceedling test:Recipe                      # 运行特定模块测试
ceedling gcov:all                         # 覆盖率分析
ceedling valgrind:all                     # Valgrind 内存检查
ceedling cppcheck:all                     # 静态分析
ceedling test:all release                 # 测试 + 发布构建
```

### 最小配置
```yaml
:project:
  :build_root: build/
:paths:
  :test:
    - test/**
  :source:
    - src/**
  :include:
    - inc/**
```

---

## cmocka

优雅的纯 C 单元测试框架，内置 mock 对象支持，源于 Google 的 cmockery。

### 核心特点
- **纯 C + 内置 Mock**：无需外部代码生成，mock 通过 `will_return()` / `mock()` 实现
- **仅依赖 libc**：极小依赖，适合嵌入式
- **不使用 fork()**：通过 `setjmp`/`longjmp` + 信号处理实现异常恢复
- **内存泄漏检测**：内置内存分配追踪
- **多输出格式**：TAP 14、xUnit XML、cmockery 格式

### Mock 使用（`__wrap_` + 链接器替换）
```c
/* 被 mock 的函数用 __wrap_ 前缀定义 */
int __wrap_GPIO_Read(int pin) {
    return (int)mock();  // 从测试用例注入的返回值队列取值
}

/* 测试用例 */
void test_button_pressed(void **state) {
    will_return(__wrap_GPIO_Read, 1);  // 第一次调用返回 1
    assert_true(check_button());
}

/* 编译链接 */
// gcc -Wl,--wrap=GPIO_Read test.c driver.c -lcmocka
```

### Test Fixtures
```c
int setup(void **state) {
    *state = malloc(sizeof(MyStruct));
    return 0;
}

int teardown(void **state) {
    free(*state);
    return 0;
}

int main(void) {
    const struct CMUnitTest tests[] = {
        cmocka_unit_test_setup_teardown(test_something, setup, teardown),
    };
    return cmocka_run_group_tests(tests, NULL, NULL);
}
```

### 断言 API
```c
assert_int_equal(actual, expected);
assert_int_not_equal(actual, expected);
assert_string_equal(a, b);
assert_memory_equal(size, a, b);
assert_ptr_equal(a, b);
assert_null(ptr);
assert_non_null(ptr);
assert_true(value);
assert_false(value);
assert_in_range(value, min, max);
assert_float_equal(actual, expected, epsilon);
```

---

## CppUTest

专为嵌入式开发者设计的 xUnit 兼容测试框架，James Grenning《TDD for Embedded C》使用。

### 核心特性
- **嵌入式优先**：使用极有限的 C++ 子集
- **TEST_GROUP**：类似 fixture 的测试分组
- **内置 Mock**：CppUMock，手动 mock
- **内存泄漏检测**：内置 `MemoryLeakDetector`
- **C 接口**：`MockSupport_c`

### 测试组织
```cpp
TEST_GROUP(LedDriver) {
    void setup() override { /* 每个测试前 */ }
    void teardown() override { mock().clear(); }
};

TEST(LedDriver, TurnOnLedOne) {
    LedDriver_TurnOn(1);
    LONGS_EQUAL(1, virtualLeds);
}
```

### C 语言 Mock 接口
```c
#include "CppUTestExt/MockSupport_c.h"

/* 期望 */
mock_c()->expectOneCall("UART_Send")
    ->withIntParameters("port", 1)
    ->withMemoryBufferParameter("data", buf, len)
    ->andReturnIntValue(0);

/* 实际调用 */
int UART_Send(int port, const uint8_t* data, size_t len) {
    return mock_c()->actualCall("UART_Send")
        ->withIntParameters("port", port)
        ->withMemoryBufferParameter("data", data, len)
        ->intReturnValue();
}
```

---

## µnit

小型但功能完整的 C 单元测试框架，单源文件 + 单头文件。

### 核心特性
- 参数化测试
- 跨平台 PRNG
- 进程隔离（fork）
- 丰富断言（显示实际值：`munit_assert_int(foo, ==, bar)` 报错显示 `1729 == 1701`）

### 参数化测试
```c
static char* foo_params[] = {"one", "two", "three", NULL};
static MunitParameterEnum test_params[] = {
    {"foo", foo_params},
    {NULL, NULL},
};

static MunitResult test_func(const MunitParameter params[], void* fixture) {
    const char* foo = munit_parameters_get(params, "foo");
    return MUNIT_OK;
}
```

---

## GoogleTest + C

通过 `extern "C"` 接口测试 C 代码，GoogleMock 提供 mock 功能。

### 方法
1. 被测代码保持 C 编译：`extern "C" { ... }`
2. 测试代码用 C++ 编写
3. 通过链接替换或继承实现 mock

### 示例
```cpp
class MockHalGpio {
public:
    MOCK_METHOD(void, Write, (int port, int pin, int value));
    MOCK_METHOD(int, Read, (int port, int pin));
};

TEST(DriverTest, TurnsOnLed) {
    MockHalGpio mock;
    EXPECT_CALL(mock, Write(PORT_A, PIN_5, HIGH));
    led_turn_on();
}
```

---

## 对比总表

| 维度 | Unity | CMock+Ceedling | cmocka | µnit | CppUTest | GoogleTest |
|------|-------|-----------------|--------|------|----------|------------|
| 语言 | 纯 C | 纯 C (Ruby 工具) | 纯 C | 纯 C | C++ | C++ |
| Mock 方式 | 需 CMock | CMock 自动生成 | 内置 `__wrap_` | 无 | 手动 | GoogleMock |
| 自动 Mock | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ |
| 内存泄漏检测 | ✗ | ✓ (Valgrind) | ✓ 内置 | ✗ | ✓ 内置 | ✓ (ASan) |
| Fixture | ✗ (需 Ceedling) | ✓ | ✓ | ✓ | ✓ | ✓ |
| 参数化 | ✓ (TEST_RANGE) | ✓ | ✗ | ✓ | ✗ | ✓ |
| 目标板运行 | ✓ | 可选 | ✓ | △ | △ | △ |
| 无 fork | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ |
| 无 printf | ✓ (可重定向) | ✓ | △ | ✗ | △ | ✗ |
| 构建系统 | 无 | ✓ (Ceedling) | CMake | 单文件 | CMake | CMake |
| 覆盖率集成 | ✓ (gcov) | ✓ | △ | ✗ | ✓ | ✓ |
| 学习曲线 | 低 | 中 | 中 | 低 | 中 | 高 |
