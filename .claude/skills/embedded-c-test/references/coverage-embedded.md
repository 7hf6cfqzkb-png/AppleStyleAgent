# 嵌入式覆盖率指南

## 目录
1. [标准 gcov 流程](#标准-gcov-流程)
2. [gcovr 报告生成](#gcovr-报告生成)
3. [目标板覆盖率（无文件系统）](#目标板覆盖率无文件系统)
4. [Ceedling 覆盖率集成](#ceedling-覆盖率集成)
5. [覆盖率指标说明](#覆盖率指标说明)
6. [覆盖率目标](#覆盖率目标)

---

## 标准 gcov 流程

### 三步流程

```
1. 编译（加覆盖率选项）→ 生成 .gcno 文件
2. 运行测试 → 生成 .gcda 文件
3. 生成报告 → lcov/gcovr
```

### 1. 编译

```bash
gcc -fprofile-arcs -ftest-coverage -O0 -g \
    -o test_runner test_runner.c led_driver.c
```

| 编译选项 | 作用 |
|----------|------|
| `-fprofile-arcs` | 插入计数器代码，运行时记录分支执行 |
| `-ftest-coverage` | 生成 `.gcno` 文件（覆盖率节点信息） |
| `-O0` | 禁止优化，确保行号准确 |
| `-g` | 保留调试信息 |

### 2. 运行测试

```bash
./test_runner
# 运行后生成 .gcda 文件（实际覆盖率数据）
```

### 3. 生成报告

```bash
# 方式 A: gcovr（推荐，Python 封装，跨平台）
gcovr --html-details coverage.html

# 方式 B: lcov + genhtml
lcov --capture --directory . --output-file coverage.info
genhtml coverage.info --output-directory coverage_report
```

---

## gcovr 报告生成

gcovr 是 gcov 的 Python 封装，命令更简洁，输出格式更丰富。

### 常用命令

```bash
# HTML 详细报告
gcovr --html-details coverage.html --output coverage.html

# Cobertura XML（CI 集成用）
gcovr --cobertura-pretty --cobertura coverage.xml

# JSON 格式
gcovr --json-pretty --json coverage.json

# 终端摘要
gcovr --print-summary

# 排除第三方代码
gcovr --exclude 'third_party/' --exclude 'test/'

# 只包含 src 目录
gcovr --filter 'src/'
```

### 输出示例

```
                           GCC Code Coverage Report
Directory: .
File                                       Lines    Exec   Cover   Missing
--------------------------------------------------------------------------
src/led_driver.c                              45      42    93%   38,52-53
src/uart_protocol.c                           82      75    91%   120-125
src/crc.c                                     28      28   100%
--------------------------------------------------------------------------
TOTAL                                        155     145    94%
```

---

## 目标板覆盖率（无文件系统）

目标板通常无文件系统，`.gcda` 无法直接写入。需要特殊处理。

### 核心挑战

| 问题 | 说明 |
|------|------|
| 无文件系统 | `.gcda` 文件无法写入磁盘 |
| 无标准库 | `__gcov_exit()` 可能不可用 |
| RAM 不足 | 覆盖率数据结构占用内存 |
| 无法自动触发 | 需手动调用数据导出 |

### 方案 A：重定向 gcov 输出到 RAM + UART 导出

```c
// gcov_redirect.c — 重定向 gcov 文件操作

#include <stdio.h>
#include <string.h>

/* RAM 缓冲区存储覆盖率数据 */
static uint8_t gcov_buffer[16384];
static size_t gcov_offset = 0;

/* 重定向 gcov 的文件写入 */
int __wrap_fopen(const char* path, const char* mode) {
    gcov_offset = 0;
    return (int)1;  // 返回非 NULL "句柄"
}

int __wrap_fwrite(const void* data, size_t size, size_t count, void* f) {
    size_t total = size * count;
    if (gcov_offset + total < sizeof(gcov_buffer)) {
        memcpy(&gcov_buffer[gcov_offset], data, total);
        gcov_offset += total;
    }
    return count;
}

int __wrap_fclose(void* f) {
    // 通过 UART 导出数据
    uart_send_bytes(gcov_buffer, gcov_offset);
    return 0;
}

/* 在测试结束后调用 */
void export_coverage(void) {
    __gcov_exit();  // 触发 gcov 数据写入（走上面的 wrap 函数）
}
```

### 方案 B：NASA JPL embedded-gcov

专为无文件系统、无 OS、无标准 C 库的嵌入式系统设计。

使用步骤：

1. 将 `gcov_public.c` 和 `gcov_gcc.c` 加入构建
2. 创建独立的 gcov 构建目标，使用 `-ftest-coverage -fprofile-arcs` 编译
3. 可能需要定制链接脚本定义 `__gcov_call_constructors()` 符号
4. 在代码中手动调用 `__gcov_exit()` 导出数据
5. 覆盖率数据通过 UART、调试器内存读取等通道传输

```c
#include "gcov_public.h"

int main(void) {
    __gcov_call_constructors();  // 尽早调用

    // 系统初始化
    hw_init();

    // 运行测试
    RUN_TEST(test_something);

    // 导出覆盖率数据
    if (command == DUMP_COVERAGE) {
        __gcov_exit();
    }
}
```

### 方案 C：调试器读取内存

通过 GDB/OpenOCD 直接读取目标板内存中的 gcov 数据。

```bash
# GDB 脚本：读取 gcov 数据到宿主机文件
(gdb) dump binary memory gcov_data.bin 0x20000000 0x20004000
# 然后用 gcov 工具处理
```

---

## Ceedling 覆盖率集成

Ceedling 内置 GCov 插件，自动处理编译选项和报告生成。

### 启用 GCov 插件

```yaml
# project.yml
:plugins:
  - stdout_pretty_reports
  - gcov

:gcov:
  :html_report: TRUE
  :html_report_type: detailed    # detailed | basic
  :export_mod_name: TRUE          # 报告中显示模块名
  :exclude:
    - "test/support/*"
    - "third_party/*"
```

### 运行覆盖率分析

```bash
# 运行所有测试并生成覆盖率报告
ceedling gcov:all

# 详细输出
ceedling gcov:all --verbosity=obnoxious

# 特定模块覆盖率
ceedling gcov:LedDriver
```

报告生成在 `build/artifacts/gcov/` 目录下。

---

## 覆盖率指标说明

| 指标 | 全称 | 说明 |
|------|------|------|
| **行覆盖** | Line Coverage | 被执行的代码行占比 |
| **分支覆盖** | Branch Coverage | if/else/switch 各分支被执行占比 |
| **函数覆盖** | Function Coverage | 被调用的函数占比 |
| **MC/DC** | Modified Condition/Decision Coverage | 每个条件独立影响决策结果（安全关键系统要求） |

### MC/DC 说明

安全关键标准（DO-178C Level A、ISO 26262 ASIL D）要求 MC/DC 覆盖率。

对于 `if (A && B || C)`：
- 行覆盖：执行到这行即可
- 分支覆盖：true 和 false 分支都要走
- **MC/DC**：需要证明 A、B、C 每个条件都能独立改变决策结果

```
A=T, B=T, C=F → result=T  (A=T 改变结果)
A=F, B=T, C=F → result=F  (证明 A 独立影响)
A=T, B=F, C=F → result=F  (证明 B 独立影响)
A=T, B=T, C=F → result=T
A=T, B=T, C=T → result=T  (证明 C 独立影响)
```

---

## 覆盖率目标

| 安全等级 | 行覆盖 | 分支覆盖 | MC/DC |
|----------|--------|---------|-------|
| 一般商业 | 70-80% | 60-70% | 不要求 |
| 工业控制 | 90%+ | 80%+ | 不要求 |
| DO-178C Level C | 100% | 100% | 不要求 |
| DO-178C Level A | 100% | 100% | 100% |
| ISO 26262 ASIL D | 100% | 100% | 100% |

### 覆盖率注意事项

1. **100% 覆盖率 ≠ 无 bug** — 覆盖率只证明代码被执行过，不证明正确
2. **关注未覆盖行** — 未覆盖的代码是风险点，要么补测试，要么删除死代码
3. **防御性代码** — `if (ptr == NULL)` 等防御性代码可能难以覆盖，可标记为排除
4. **排除第三方代码** — 用 `--exclude` 排除第三方库和测试辅助代码

### gcovr 排除配置

```bash
# 命令行排除
gcovr --exclude 'third_party/' --exclude 'test/' --exclude 'src/bsp_.*'

# 或使用 .gcovr.yml 配置文件
exclude: 
  - "third_party/"
  - "test/"
  - "src/bsp_.*"
```
