# 交叉编译测试构建

## 目录
1. [双目标策略](#双目标策略)
2. [交叉编译工具链配置](#交叉编译工具链配置)
3. [宿主机测试构建](#宿主机测试构建)
4. [目标板测试构建](#目标板测试构建)
5. [QEMU / Renode 仿真测试](#qemu--renode-仿真测试)
6. [CI 双环境流水线](#ci-双环境流水线)

---

## 双目标策略

嵌入式测试的核心原则：**代码必须同时在宿主机和目标板上编译运行**。

### 五阶段渐进测试

```
阶段 1 — 宿主机 TDD 微循环
  • 桌面 GCC + Unity/CppUTest
  • 快速反馈（秒级）
  • Mock 所有硬件依赖
  • 大部分逻辑在此验证

阶段 2 — 交叉编译兼容性检查
  • 用目标编译器编译产品代码
  • 确保无编译错误和警告
  • 不运行，只验证编译

阶段 3 — 评估板测试
  • 在评估板上运行单元测试
  • 验证 HAL 层接口
  • 硬件外设基本功能

阶段 4 — 目标硬件测试
  • 在最终硬件上运行单元测试
  • 验证硬件特定行为
  • 时序相关测试

阶段 5 — 目标硬件验收测试
  • 端到端功能测试
  • HIL 测试
  • 现场场景模拟
```

### 宿主机 vs 目标板环境差异

| 差异维度 | 宿主机 | 目标板 |
|----------|--------|--------|
| 字长 | 64 位 | 8/16/32 位 |
| 字节序 | 小端（x86） | 可能大端 |
| 对齐 | 通常无严格要求 | 可能严格要求 |
| 浮点 | IEEE 754 double | 可能无 FPU 或仅 single |
| 标准库 | 完整 glibc | 可能无 libc 或精简 newlib |
| 时钟 | GHz | MHz |

---

## 交叉编译工具链配置

### 常用工具链

| 架构 | 工具链前缀 | 示例 |
|------|-----------|------|
| ARM Cortex-M | `arm-none-eabi-` | `arm-none-eabi-gcc` |
| ARM Linux | `arm-linux-gnueabihf-` | `arm-linux-gnueabihf-gcc` |
| RISC-V | `riscv64-unknown-elf-` | `riscv64-unknown-elf-gcc` |
| ESP32 (Xtensa) | `xtensa-esp32-elf-` | `xtensa-esp32-elf-gcc` |

### CMake 交叉编译工具链文件

```cmake
# toolchain-arm-none-eabi.cmake
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR cortex-m4)

set(CMAKE_C_COMPILER arm-none-eabi-gcc)
set(CMAKE_CXX_COMPILER arm-none-eabi-g++)
set(CMAKE_ASM_COMPILER arm-none-eabi-gcc)

set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)

set(MCU_FLAGS "-mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard")
set(CMAKE_C_FLAGS "${MCU_FLAGS} -ffunction-sections -fdata-sections -Wall -std=c11" CACHE INTERNAL "")
set(CMAKE_EXE_LINKER_FLAGS "${MCU_FLAGS} -T${CMAKE_SOURCE_DIR}/linker.ld -Wl,--gc-sections" CACHE INTERNAL "")

# 查找工具链路径
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
```

### 使用方式

```bash
# 宿主机构建
mkdir build-host && cd build-host
cmake .. -DTEST_ENVIRONMENT=HOST
make
ctest

# 目标板构建（仅编译，不运行）
mkdir build-target && cd build-target
cmake .. -DTEST_ENVIRONMENT=TARGET \
         -DCMAKE_TOOLCHAIN_FILE=../toolchain-arm-none-eabi.cmake
make
```

---

## 宿主机测试构建

宿主机测试使用桌面 GCC 编译，直接在 PC 上运行。大部分测试应在此环境完成。

### 可移植性设计

```c
// --- port.h: 平台抽象 ---
#ifdef UNIT_TEST
    // 宿主机测试：用 RAM 变量模拟寄存器
    extern volatile uint32_t fake_gpio_odr;
    #define GPIOA_ODR (&fake_gpio_odr)
#else
    // 目标板：真实寄存器地址
    #define GPIOA_ODR ((volatile uint32_t*)0x40020014)
#endif

// --- led_driver.c: 不关心运行环境 ---
#include "port.h"

void LedDriver_TurnOn(int led) {
    *GPIOA_ODR |= (1 << led);
}
```

### 宿主机 Makefile 示例

```makefile
# Makefile.host — 宿主机测试构建
CC = gcc
CFLAGS = -Wall -Wextra -std=c11 -g -O0 -DUNIT_TEST
CFLAGS += -fprofile-arcs -ftest-coverage  # 覆盖率
LDFLAGS = -lgcov

UNITY_DIR = third_party/Unity/src

# 被测源文件
SRC = src/led_driver.c src/uart_protocol.c src/crc.c

# 测试文件
TEST_SRC = test/test_led_driver.c test/test_uart_protocol.c test/test_crc.c

# 测试 runner
test_runner: $(SRC) $(TEST_SRC) $(UNITY_DIR)/unity.c
	$(CC) $(CFLAGS) -I inc -I $(UNITY_DIR) -o test_runner $^ $(LDFLAGS)

test: test_runner
	./test_runner

coverage: test
	gcovr --html-details coverage.html

clean:
	rm -f test_runner *.gcno *.gcda coverage.html
```

---

## 目标板测试构建

在目标板上运行测试需要处理：无文件系统、无 printf、RAM/ROM 受限。

### Unity 目标板配置

```c
// unity_config.h — 目标板配置
#ifndef UNITY_CONFIG_H
#define UNITY_CONFIG_H

// 通过 UART 输出测试结果
#include "uart.h"

#define UNITY_OUTPUT_START()       uart_init(115200)
#define UNITY_OUTPUT_CHAR(a)       uart_putc(a)
#define UNITY_OUTPUT_COMPLETE()    uart_flush()

// 16 位处理器，无浮点
// #define UNITY_INT_WIDTH 16
// #define UNITY_EXCLUDE_FLOAT

// 自定义内存分配（如果无 malloc）
// #define UNITY_MALLOC(t)    static_alloc(t)
// #define UNITY_FREE(p)      /* no-op */

#endif
```

### 目标板测试 Runner

```c
// target_test_runner.c — 运行在目标板上
#include "unity.h"
#include "unity_config.h"

// 声明所有测试
void setUp(void);
void tearDown(void);
void test_LedDriver_TurnOn_FirstLed(void);
void test_LedDriver_TurnOff_AllLeds(void);
// ... 更多测试声明

int main(void) {
    // 硬件初始化（包括 UART）
    hw_init();
    UNITY_BEGIN();

    // 分批运行（RAM 受限时减少同时加载的测试）
    RUN_TEST(test_LedDriver_TurnOn_FirstLed);
    RUN_TEST(test_LedDriver_TurnOff_AllLeds);
    // ...

    return UNITY_END();  // 通过 UART 输出结果
}
```

### 分批运行策略（RAM 受限）

当 RAM 不足以同时运行所有测试时：

```c
// 批次 1: LED 驱动测试
void run_batch_led(void) {
    RUN_TEST(test_LedDriver_TurnOn_FirstLed);
    RUN_TEST(test_LedDriver_TurnOff_AllLeds);
    UNITY_END();
    UNITY_BEGIN();  // 重置
}

// 批次 2: UART 测试
void run_batch_uart(void) {
    RUN_TEST(test_UART_Parse_ValidFrame);
    RUN_TEST(test_UART_Send_AssemblesFrame);
    UNITY_END();
}
```

---

## QEMU / Renode 仿真测试

在仿真器上运行交叉编译的测试，无需真实硬件。

### QEMU 用户模式（运行 ARM Linux 程序）

```bash
# 交叉编译（ARM Linux）
arm-linux-gnueabihf-gcc -o test_runner test_runner.c led_driver.c -lcmocka

# 在 QEMU 中运行
qemu-arm -L /usr/arm-linux-gnueabihf ./test_runner
```

### Renode（嵌入式仿真）

Renode 可模拟 STM32、NRF52 等 MCU，运行未修改的目标固件。

```bash
# 启动 Renode 仿真
renode --console
# 在 Renode 控制台:
# include @scripts/stm32f4_discovery.resc
# sysbus LoadBinary @build-target/test_runner.elf
# cpu ExecutionMode SingleStep
# start
```

### Renode 测试脚本 (.robot)

```robot
*** Settings ***
Suite Setup       Setup
Suite Teardown    Teardown
Test Setup        Reset Emulation

*** Test Cases ***
Should Run Unit Tests
    ${output}=    Execute Command    sysbus LoadBinary @build-target/test_runner.elf
    Should Contain    ${output}    OK
    ${result}=    Execute Command    start
    # 等待测试完成，检查 Unity 输出
    Wait For Line On Uart    0 FAILS
```

---

## CI 双环境流水线

```yaml
# .github/workflows/embedded-test.yml
stages:
  - host-test       # 宿主机单元测试
  - cross-compile   # 交叉编译检查
  - target-test     # 目标板/仿真测试

host-test:
  stage: host-test
  image: gcc:latest
  script:
    - make -f Makefile.host test
    - make -f Makefile.host coverage
  artifacts:
    reports:
      coverage_report:
        coverage_format: cobertura
        path: coverage.xml
    paths:
      - coverage_html/

cross-compile-check:
  stage: cross-compile
  image: arm-none-eabi-gcc:latest
  script:
    - mkdir build-target && cd build-target
    - cmake .. -DCMAKE_TOOLCHAIN_FILE=../toolchain-arm-none-eabi.cmake
    - make  # 仅编译，不运行
  rules:
    - if: $CI_COMMIT_BRANCH == "main"

qemu-test:
  stage: target-test
  image: qemu:latest
  script:
    - arm-linux-gnueabihf-gcc -o test_runner test/*.c src/*.c -lcmocka
    - qemu-arm -L /usr/arm-linux-gnueabihf ./test_runner
```

---

## 可测试性设计检查清单

| 检查项 | 是/否 |
|--------|-------|
| 业务逻辑不直接操作硬件寄存器 | |
| 硬件依赖通过 HAL 接口隔离 | |
| 依赖通过参数或函数指针注入 | |
| 代码可在宿主机和目标板双编译 | |
| 使用 `#ifdef UNIT_TEST` 隔离平台差异 | |
| 全局可变状态最小化 | |
| 函数有明确的输入输出（无隐式依赖） | |
| 模块间通过头文件接口通信 | |
