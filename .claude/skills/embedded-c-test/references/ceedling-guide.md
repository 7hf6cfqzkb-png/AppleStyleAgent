# Ceedling 完整使用指南

## 目录
1. [安装](#安装)
2. [项目创建](#项目创建)
3. [project.yml 完整配置](#projectyml-完整配置)
4. [约定规则](#约定规则)
5. [Mock 自动生成](#mock-自动生成)
6. [Partials：混合 Mock 与真实代码](#partials混合-mock-与真实代码)
7. [插件系统](#插件系统)
8. [Docker 零环境配置](#docker-零环境配置)
9. [常见命令](#常见命令)

---

## 安装

### Ruby 环境要求

Ceedling 需要 Ruby 2.5+。

```bash
# 检查 Ruby
ruby --version

# 安装 Ceedling
gem install ceedling

# 验证
ceedling version
```

### Docker 替代（无需本地 Ruby）

```bash
# 使用官方 Docker 镜像
docker run --rm -v $(pwd):/work -w /work throwtheswitch/ceedling test:all
```

---

## 项目创建

```bash
# 创建新项目
ceedling new MyProject

# 项目结构
MyProject/
├── project.yml          # Ceedling 配置文件
├── src/                 # 源代码
│   └── .gitkeep
├── test/                # 测试代码
│   └── .gitkeep
├── build/               # 构建输出（自动生成）
└── vendor/              # Unity/CMock/CException（自动下载）
```

---

## project.yml 完整配置

```yaml
:project:
  :use_mocks: TRUE
  :test_file_prefix: test_       # 测试文件前缀
  :mock_prefix: Mock             # Mock 文件前缀
  :build_root: build/            # 构建输出目录
  :release_build: TRUE           # 启用 release 构建
  :use_exceptions: FALSE         # 启用 CException
  :use_test_preprocessor: TRUE   # 预处理测试文件（支持条件编译）

:paths:
  :test:
    - test/**
  :source:
    - src/**
  :include:
    - inc/**                     # 头文件搜索路径
  :support:
    - test/support/**            # 测试辅助文件

:files:
  :test: []
  :source: []

:environment:
  # 环境变量
  - : Lod: lib

:cmock:
  :enforce_strict_ordering: FALSE    # TRUE = 严格调用顺序验证
  :when_no_prototypes: :warn         # :warn | :error | :ignore
  :verbosity: 2                      # 0=静默 3=最详细
  :plugins:
    - :ignore                        # _Ignore()
    - :ignore_arg                    # 忽略特定参数
    - :expect_any_args               # 任意参数
    - :callback                      # 回调模式
    - :return_thru_ptr               # 通过指针返回值
  :treat_as:                         # 自定义类型映射
    uint8_t:  HEX8
    uint16_t: HEX16
    uint32_t: UINT32
    int8_t:   INT8
    bool:     UINT8
  :includes:
    - "types.h"                      # Mock 文件额外 include
  :defines:
    - CMOCK_MEM_ALIGN=1              # 16位对齐

:unity:
  :use_param_tests: TRUE             # 启用参数化测试 (TEST_RANGE)
  :use_unity_setup_teardown: FALSE

:flags:
  :test:
    :compile:
      - -std=c11
      - -Wall
      - -Wextra
  :release:
    :compile:
      - -std=c11
      - -O2

:plugins:
  - stdout_pretty_reports
  - stdout_gtestlike_reports
  - gcov                             # 覆盖率
  - junit_xml                        # JUnit XML 报告

:gcov:
  :html_report: TRUE
  :html_report_type: detailed
  :export_mod_name: TRUE
  :exclude:
    - "test/support/*"

# 交叉编译（可选）
#:tools:
#  :test_compiler:
#    :executable: arm-none-eabi-gcc
#    :arguments:
#      - -mcpu=cortex-m4
#      - -mthumb
#      - -I${1}                     # include 路径
#      - -D${2}                     # 定义
#      - -c ${3}                    # 源文件
#      - -o ${4}                    # 输出

# Release 构建
#:release_build:
#  :use_backtrace: TRUE
#  :artifacts: []
```

---

## 约定规则

Ceedling 的核心设计：约定优于配置。

| 约定 | 说明 | 示例 |
|------|------|------|
| 测试文件命名 | `test_<ModuleName>.c` | `test_led_driver.c` |
| 测试函数命名 | `test_<Anything>()` | `test_LedDriver_TurnOn()` |
| Mock 文件引用 | `#include "Mock<Module>.h"` | `#include "MockOven.h"` |
| 自动链接 | `test_Recipe.c` 自动链接 `Recipe.c` | 无需手动配置 |
| setUp/tearDown | 定义在测试文件中，自动调用 | `void setUp(void) {}` |

### 自动链接规则

```
test/test_led_driver.c  →  自动链接 src/led_driver.c
                          自动链接 src/led_driver.h 中 include 的其他模块（如果是 Mock 则生成 mock）
```

---

## Mock 自动生成

### 触发方式

在测试文件中 `#include "Mock<Module>.h"` 即触发 CMock 自动生成。

```c
// test/test_baking.c
#include "unity.h"
#include "Baking.h"          // 被测模块
#include "MockOven.h"        // 依赖模块 → 自动生成 Mock
#include "MockTime.h"        // 依赖模块 → 自动生成 Mock

void test_Baking_Preheat_ShouldSucceed(void) {
    // 期望调用 Oven_SetTemperatureF(400.0)
    Oven_SetTemperatureF_Expect(400.0);

    // 期望调用 Oven_GetTemp 返回 TRUE，通过指针写出 400.0
    Oven_GetTemp_ExpectAndReturn(TRUE);
    Oven_GetTemp_ReturnThruPtr_temp(400.0);

    // 忽略 Time_SleepMs
    Time_SleepMs_Ignore();

    TEST_ASSERT_TRUE(Baking_Preheat(400.0));
}
```

### 生成的 Mock API 模式

| 功能 | API | 说明 |
|------|-----|------|
| 期望调用 | `Func_Expect(params)` | 验证被调用且参数正确 |
| 期望 + 返回 | `Func_ExpectAndReturn(params, ret)` | 期望调用 + 指定返回值 |
| 忽略所有调用 | `Func_Ignore()` | 不关心是否被调用 |
| 忽略 + 返回 | `Func_IgnoreAndReturn(ret)` | 忽略调用但指定返回值 |
| 任意参数 | `Func_ExpectAnyArgs()` | 期望调用但不检查参数 |
| 通过指针返回 | `Func_ReturnThruPtr_<param>(val)` | 通过输出指针参数返回值 |
| 忽略特定参数 | `Func_Expect_IgnoreArg_<param>(params)` | 期望调用但忽略某参数 |
| 回调 | `Func_StubWithCallback(cb)` | 用自定义回调替换 mock |
| 期望 N 次 | `Func_ExpectAndReturn(params, ret, times)` | 期望调用 N 次 |

---

## Partials：混合 Mock 与真实代码

Ceedling 1.1+ 支持在单个测试中混合使用 mock 和真实函数。

### 场景

模块 A 依赖模块 B 和 C。测试 A 时想 mock B 但用真实的 C。

### 传统方式（全 mock 或全真实）

无法在同一测试中混合。

### Partials 方式

```c
// test/test_module_a.c
#include "unity.h"
#include "ModuleA.h"         // 被测模块（真实）
#include "ModuleA_Partials.h" // 启用 Partials
#include "MockModuleB.h"     // ModuleB → mock
// ModuleC 不 include Mock → 使用真实实现

void test_ModuleA_usesRealModuleC_butMocksModuleB(void) {
    // ModuleB 被 mock
    ModuleB_GetData_ExpectAndReturn(42);

    // ModuleC 是真实的
    int result = ModuleA_Process();

    TEST_ASSERT_EQUAL(42, result);
}
```

### 配置

```yaml
# project.yml
:project:
  :use_mocks: TRUE
  :partials: TRUE    # 启用 Partials
```

### 测试 static/inline 函数

Partials 还允许测试模块的 `static` 函数（传统方式无法访问）。

```c
// src/crc.c
static uint8_t crc_table[256];

static uint8_t crc_internal(uint8_t* data, size_t len) {
    // 内部实现
}

// test/test_crc.c — 使用 Partials 访问 static 函数
#include "crc_Partials.h"  // 暴露 static 符号

void test_crc_internal_correct(void) {
    uint8_t data[] = {0x01, 0x02};
    TEST_ASSERT_EQUAL(0xD9, crc_internal(data, 2));
}
```

---

## 插件系统

### 内置插件

| 插件 | 功能 | 启用 |
|------|------|------|
| `stdout_pretty_reports` | 彩色终端输出 | `:plugins:` |
| `stdout_gtestlike_reports` | gtest 风格输出 | `:plugins:` |
| `gcov` | 覆盖率分析 | `:plugins:` |
| `junit_xml` | JUnit XML 报告（CI） | `:plugins:` |
| `valgrind` | Valgrind 内存检查 | `:plugins:` |
| `cppcheck` | 静态分析 | `:plugins:` |
| `bullseye` | Bullseye 覆盖率 | `:plugins:` |

### 使用插件

```yaml
:plugins:
  - stdout_pretty_reports
  - gcov
  - junit_xml
```

```bash
ceedling gcov:all              # 覆盖率
ceedling valgrind:all          # 内存检查
ceedling cppcheck:all          # 静态分析
```

---

## Docker 零环境配置

无需本地安装 Ruby 和工具链，使用 Docker 运行 Ceedling。

### Dockerfile

```dockerfile
FROM ruby:3.2-slim

RUN apt-get update && apt-get install -y \
    gcc g++ make cmake gcovr \
    && rm -rf /var/lib/apt/lists/*

RUN gem install ceedling

WORKDIR /work
```

### docker-compose.yml

```yaml
version: '3'
services:
  test:
    build: .
    volumes:
      - .:/work
    command: ceedling test:all
```

### 使用

```bash
# 运行所有测试
docker-compose run test test:all

# 覆盖率
docker-compose run test gcov:all

# 交互式
docker-compose run test bash
```

---

## 常见命令

```bash
# 项目管理
ceedling new MyProject                      # 创建新项目
ceedling module:create[ModuleName]          # 创建模块（src + test 骨架）

# 运行测试
ceedling test:all                           # 所有测试
ceedling test:LedDriver                     # 特定模块
ceedling test:all[verbose]                  # 详细输出

# 覆盖率
ceedling gcov:all                           # 覆盖率分析
ceedling gcov:LedDriver                     # 特定模块覆盖率
ceedling gcov:all --verbosity=obnoxious     # 最详细输出

# 内存检查
ceedling valgrind:all                       # Valgrind 内存检查

# 静态分析
ceedling cppcheck:all                       # Cppcheck 静态分析

# Release 构建
ceedling release                            # 构建 release 版本

# 清理
ceedling clobber                            # 删除所有构建产物
ceedling clean                              # 删除上次构建产物

# CI 友好输出
ceedling test:all --xml                     # JUnit XML 报告
```

### 模块创建

```bash
ceedling module:create[LedDriver]
# 自动生成:
#   src/LedDriver.c    (骨架)
#   src/LedDriver.h    (头文件)
#   test/test_LedDriver.c  (测试骨架)
```
