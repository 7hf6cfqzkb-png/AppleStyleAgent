# cmocka 完整使用指南

## 目录
1. [安装与集成](#安装与集成)
2. [测试基本结构](#测试基本结构)
3. [断言 API](#断言-api)
4. [Mock：`__wrap__` 机制](#mock__wrap__机制)
5. [Test Fixtures](#test-fixtures)
6. [内存泄漏检测](#内存泄漏检测)
7. [信号异常恢复](#信号异常恢复)
8. [输出格式](#输出格式)
9. [CMake 集成](#cmake-集成)

---

## 安装与集成

### 源码编译

```bash
git clone https://gitlab.com/cmocka/cmocka.git
cd cmocka
mkdir build && cd build
cmake ..
make
sudo make install
```

### 包管理器

```bash
# Debian/Ubuntu
apt-get install libcmocka-dev

# macOS
brew install cmocka
```

### 单文件集成（无安装）

将 `cmocka.h` 和 `libcmocka.so`/`.a` 放入项目即可。

---

## 测试基本结构

```c
#include <stdarg.h>
#include <stddef.h>
#include <setjmp.h>
#include <cmocka.h>

/* 测试函数签名：必须接受 void** state */
void test_example(void **state) {
    (void)state;  // 未使用 state 时消除警告

    int result = 1 + 1;
    assert_int_equal(result, 2);
}

int main(void) {
    const struct CMUnitTest tests[] = {
        cmocka_unit_test(test_example),
    };

    return cmocka_run_group_tests(tests, NULL, NULL);
}
```

### 编译运行

```bash
gcc -o test_runner test.c -lcmocka
./test_runner
```

---

## 断言 API

### 整数断言

```c
assert_int_equal(actual, expected);           // actual == expected
assert_int_not_equal(actual, expected);       // actual != expected
assert_in_range(value, min, max);             // min <= value <= max
```

### 浮点断言

```c
assert_float_equal(actual, expected, epsilon);   // |actual - expected| <= epsilon
assert_float_not_equal(actual, expected, epsilon);
assert_double_equal(actual, expected, epsilon);
```

### 字符串断言

```c
assert_string_equal(a, b);        // strcmp(a, b) == 0
assert_string_not_equal(a, b);
assert_memory_equal(size, a, b);  // memcmp(a, b, size) == 0
assert_memory_not_equal(size, a, b);
```

### 指针断言

```c
assert_ptr_equal(a, b);           // a == b
assert_ptr_not_equal(a, b);
assert_null(ptr);                 // ptr == NULL
assert_non_null(ptr);             // ptr != NULL
```

### 布尔断言

```c
assert_true(value);
assert_false(value);
```

### 失败断言

```c
fail();                           // 无条件失败
fail_msg("Expected %d but got %d", expected, actual);  // 带消息失败
skip();                           // 跳过当前测试
```

---

## Mock：`__wrap__` 机制

cmocka 使用**链接器 `--wrap`** 选项实现 mock，无需代码生成。

### 工作原理

1. 定义 `__wrap_<原函数名>` 函数
2. 链接时用 `-Wl,--wrap=<原函数名>` 告诉链接器替换
3. 所有对原函数的调用被重定向到 `__wrap_` 版本
4. 在 `__wrap_` 函数中用 `mock()` 取出测试注入的返回值

### 示例：Mock I2C 读取

```c
/* --- 被测代码 --- */
// sensor.c
#include "i2c.h"

int sensor_read_temp(void) {
    uint8_t raw = i2c_read(TEMP_ADDR, TEMP_REG);
    return raw_to_celsius(raw);
}

/* --- 测试代码 --- */
// test_sensor.c
#include <cmocka.h>

/* Mock i2c_read */
int __wrap_i2c_read(uint8_t addr, uint8_t reg) {
    /* 可检查参数 */
    check_expected(addr);
    check_expected(reg);

    /* 从测试用例注入的队列中取返回值 */
    return (int)mock();
}

void test_sensor_read_temp_normal(void **state) {
    (void)state;

    /* 期望 i2c_read 被调用，参数为 TEMP_ADDR, TEMP_REG */
    expect_value(__wrap_i2c_read, addr, TEMP_ADDR);
    expect_value(__wrap_i2c_read, reg, TEMP_REG);

    /* 注入返回值：0x1A = 26°C */
    will_return(__wrap_i2c_read, 0x1A);

    /* 调用被测函数 */
    int temp = sensor_read_temp();

    assert_int_equal(26, temp);
}
```

### 编译链接

```bash
gcc -o test_runner test_sensor.c sensor.c -lcmocka \
    -Wl,--wrap=i2c_read
```

### Mock 参数验证

```c
/* 验证参数值 */
expect_value(__wrap_func, param_name, expected_value);

/* 验证字符串 */
expect_string(__wrap_func, param_name, "expected string");

/* 验证内存 */
expect_memory(__wrap_func, param_name, expected_buf, size);

/* 验证指针 */
expect_ptr(__wrap_func, param_name, expected_ptr);

/* 在 __wrap_ 函数中检查 */
void __wrap_func(int param) {
    check_expected(param);  // 与 expect_* 配对
    return mock();
}
```

### 多次调用返回不同值

```c
void __wrap_gpio_read(int pin) {
    check_expected(pin);
    return (int)mock();
}

void test_button_debounce(void **state) {
    /* 模拟按键抖动：1, 0, 1, 1, 1 */
    will_return(__wrap_gpio_read, 1);
    will_return(__wrap_gpio_read, 0);
    will_return(__wrap_gpio_read, 1);
    will_return(__wrap_gpio_read, 1);
    will_return(__wrap_gpio_read, 1);

    /* 消抖后应返回稳定状态 */
    assert_int_equal(1, button_read_debounced());
}
```

### 调用真实函数

在 `__wrap_` 函数中可以调用 `__real_<原函数名>` 来调用真实实现：

```c
void __wrap_i2c_read(uint8_t addr, uint8_t reg) {
    if (addr == REAL_DEVICE) {
        return __real_i2c_read(addr, reg);  // 调用真实实现
    }
    return (int)mock();  // 其他情况返回 mock 值
}
```

---

## Test Fixtures

### setup / teardown

```c
typedef struct {
    uint8_t* buffer;
    size_t size;
} test_state_t;

int setup_buffer(void **state) {
    test_state_t *s = malloc(sizeof(test_state_t));
    s->size = 256;
    s->buffer = malloc(s->size);
    memset(s->buffer, 0, s->size);
    *state = s;
    return 0;  // 0 = 成功，非 0 = 失败
}

int teardown_buffer(void **state) {
    test_state_t *s = (test_state_t*)*state;
    free(s->buffer);
    free(s);
    return 0;
}

void test_buffer_write(void **state) {
    test_state_t *s = (test_state_t*)*state;

    buffer_write(s->buffer, 0, 0xAB);
    assert_int_equal(0xAB, s->buffer[0]);
}

int main(void) {
    const struct CMUnitTest tests[] = {
        cmocka_unit_test_setup_teardown(
            test_buffer_write, setup_buffer, teardown_buffer),
    };
    return cmocka_run_group_tests(tests, NULL, NULL);
}
```

### 组级 setup / teardown

```c
int group_setup(void **state) {
    // 整个测试组前执行一次
    return 0;
}

int group_teardown(void **state) {
    // 整个测试组后执行一次
    return 0;
}

int main(void) {
    const struct CMUnitTest tests[] = {
        cmocka_unit_test(test_1),
        cmocka_unit_test(test_2),
    };
    return cmocka_run_group_tests(tests, group_setup, group_teardown);
}
```

---

## 内存泄漏检测

cmocka 内置内存分配追踪，可检测测试中的内存泄漏。

```c
void test_memory_leak_detection(void **state) {
    /* cmocka 自动追踪 malloc/free */
    char *buf = malloc(100);
    strcpy(buf, "test");

    /* 忘记 free → cmocka 报告泄漏 */
    // free(buf);  // 取消注释则无泄漏
}
```

输出：
```
[ ERROR ] MEMORY ERROR: memory leak detected: 0x12345678 size 100
```

### 控制内存检测

```c
/* 在特定测试中禁用内存检测 */
void test_with_known_leak(void **state) {
    cmocka_set_mock_filter(cmocka_get_mock_filter() & ~CMOCKA_MEMORY_LEAK);
    // ... 测试代码 ...
}
```

---

## 信号异常恢复

cmocka 使用 `setjmp`/`longjmp` + 信号处理捕获段错误等异常，使测试套件可继续运行。

```c
void test_segfault_recovery(void **state) {
    (void)state;

    /* 这个测试会触发段错误，但不会使整个测试套件崩溃 */
    int *ptr = NULL;
    *ptr = 42;  // SIGSEGV

    /* 这行不会执行 */
    fail_msg("Should not reach here");
}
```

输出：
```
[ ERROR ] Caught signal 11 (Segmentation fault)
[ FAILED ] test_segfault_recovery
[ RUN     ] test_next  // 下一个测试继续运行
```

---

## 输出格式

```bash
# 默认（人类可读）
./test_runner

# TAP 14 格式
./test_runner --output=tap

# xUnit XML（CI 集成）
./test_runner --output=xml --test-results=test_results.xml

# Subunit 格式
./test_runner --output=subunit
```

---

## CMake 集成

```cmake
cmake_minimum_required(VERSION 3.16)
project(embedded_test C)

# 查找 cmocka
find_package(cmocka REQUIRED)

enable_testing()

# 覆盖率选项
option(ENABLE_COVERAGE "Enable coverage" OFF)
if(ENABLE_COVERAGE)
    add_compile_options(-fprofile-arcs -ftest-coverage -O0 -g)
    add_link_options(--coverage)
endif()

# 添加测试函数
function(add_cmocka_test test_name)
    cmake_parse_arguments(ARG "" "" "SOURCES;WRAPS" ${ARGN})

    add_executable(${test_name} ${ARG_SOURCES})
    target_link_libraries(${test_name} PRIVATE cmocka)

    # 添加 --wrap 链接选项
    foreach(wrap ${ARG_WRAPS})
        target_link_options(${test_name} PRIVATE -Wl,--wrap=${wrap})
    endforeach()

    add_test(NAME ${test_name} COMMAND ${test_name})
endfunction()

# 注册测试
add_cmocka_test(test_led_driver
    SOURCES test/test_led_driver.c src/led_driver.c
    WRAPS i2c_read gpio_write
)

add_cmocka_test(test_uart
    SOURCES test/test_uart.c src/uart_protocol.c
    WRAPS uart_hal_transmit uart_hal_receive
)
```

```bash
mkdir build && cd build
cmake .. -DENABLE_COVERAGE=ON
make
ctest --output-on-failure
gcovr --html-details coverage.html
```
