# 嵌入式内存安全检测

## 目录
1. [工具对比](#工具对比)
2. [AddressSanitizer (ASan)](#addresssanitizer-asan)
3. [UndefinedBehaviorSanitizer (UBSan)](#undefinedbehaviorsanitizer-ubsan)
4. [Valgrind](#valgrind)
5. [CppUTest 内存泄漏检测](#cpputest-内存泄漏检测)
6. [嵌入式内存安全策略](#嵌入式内存安全策略)

---

## 工具对比

| 工具 | 检测能力 | 性能开销 | 运行环境 | 嵌入式适用性 |
|------|---------|---------|---------|-------------|
| **ASan** | 堆/栈/全局溢出、UAF、Double-free | ~2x 减速 | 宿主机（GCC/Clang） | 仅宿主机测试 |
| **UBSan** | 未定义行为 | 极小 | 宿主机 + 目标板（GCC） | 可用于目标板 |
| **Valgrind** | 内存泄漏、越界、未初始化 | 10-20x 减速 | 宿主机（Linux） | 仅宿主机测试 |
| **CppUTest** | 内存泄漏 | 极小 | 宿主机 + 目标板 | 可用于目标板 |
| **cmocka** | 内存泄漏 | 极小 | 宿主机 + 目标板 | 可用于目标板 |

---

## AddressSanitizer (ASan)

### 原理

编译时插桩 + 运行时库替换 malloc/free，在内存周围插入"红区"（redzones）检测越界。

### 检测能力

| 问题类型 | 检测 | 说明 |
|----------|------|------|
| 堆缓冲区溢出 | ✓ | malloc 分配的内存越界 |
| 栈缓冲区溢出 | ✓ | 局部数组越界 |
| 全局缓冲区溢出 | ✓ | 全局/静态数组越界 |
| Use-after-free | ✓ | 释放后使用 |
| Double-free | ✓ | 重复释放 |
| 内存泄漏 | ✓ | 程序退出时未释放 |
| 未初始化读取 | ✗ | 需用 Valgrind 或 MSan |

### 使用方式

```bash
# 编译（加 ASan 选项）
gcc -fsanitize=address -g -O0 -o test_runner test_runner.c led_driver.c

# 运行
./test_runner

# 控制选项
ASAN_OPTIONS=detect_leaks=1:abort_on_error=1:verbosity=1 ./test_runner
```

### 常用 ASAN_OPTIONS

| 选项 | 说明 |
|------|------|
| `detect_leaks=1` | 启用内存泄漏检测（默认 Linux 开启） |
| `abort_on_error=1` | 检测到错误时 abort（便于调试器捕获） |
| `halt_on_error=0` | 继续运行（收集所有错误） |
| `verbosity=1` | 详细输出 |
| `redzone=32` | 红区大小（默认 16） |
| `quarantine_size_mb=256` | UAF 检测队列大小 |

### ASan 错误报告示例

```
==12345==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x60200000001a
READ of size 4 at 0x60200000001a thread T0
    #0 0x4005e3 in process_data src/led_driver.c:42
    #1 0x400612 in test_buffer_overflow test/test_led_driver.c:15
    #2 0x400634 in main test/test_led_driver.c:25

0x60200000001a is located 2 bytes to the right of 10-byte region [0x602000000010,0x60200000001a)
allocated by thread T0 here:
    #0 0x7f4567 in malloc
    #1 0x4005d0 in process_data src/led_driver.c:38
```

### 与 Ceedling 集成

```yaml
# project.yml
:flags:
  :test:
    :compile:
      - -fsanitize=address
      - -g
      - -O0
  :test:
    :link:
      - -fsanitize=address
```

---

## UndefinedBehaviorSanitizer (UBSan)

### 原理

编译时插桩，在可能产生未定义行为的操作前插入检查代码。

### 检测的未定义行为

| 问题 | 说明 |
|------|------|
| 有符号整数溢出 | `INT_MAX + 1` |
| 整数转换溢出 | 大类型转小类型截断 |
| 除零 | 整数除以零 |
| 空指针解引用 | `*NULL` |
| 对齐违规 | 未对齐的指针访问 |
| 数组越界 | 数组索引超出范围（需 `-fsanitize=bounds`） |
| 枚举越界 | 枚举值超出范围 |
| 返回未初始化 | 函数返回未初始化的值 |
| 超出函数指针类型调用 | 函数指针类型不匹配 |

### 使用方式

```bash
# 编译（可单独使用，也可与 ASan 组合）
gcc -fsanitize=undefined -g -O0 -o test_runner test_runner.c led_driver.c

# 组合 ASan + UBSan
gcc -fsanitize=address,undefined -g -O0 -o test_runner test_runner.c led_driver.c

# 运行
UBSAN_OPTIONS=print_stacktrace=1 ./test_runner
```

### UBSan 在目标板的适用性

UBSan 的插桩开销极小（通常 < 5%），**可以在目标板上使用**。

```bash
# 交叉编译 + UBSan
arm-none-eabi-gcc -fsanitize=undefined -g -O0 \
    -o test_runner.elf test_runner.c led_driver.c
# 下载到目标板运行
```

---

## Valgrind

### 原理

JIT 解释执行，在虚拟 CPU 上运行程序，完全拦截所有内存操作。

### 检测能力

| 工具 | 检测 |
|------|------|
| **Memcheck** | 内存泄漏、越界、未初始化读取、双重释放、UAF |
| **Helgrind** | 线程竞争 |
| **DRD** | 线程错误 |
| **Massif** | 堆内存分析 |

### 使用方式

```bash
# 基本使用
valgrind --leak-check=full --show-leak-kinds=all \
         --error-exitcode=1 ./test_runner

# 详细输出
valgrind --leak-check=full --verbose ./test_runner

# 生成 XML 报告（IDE 集成）
valgrind --xml=yes --xml-file=valgrind.xml ./test_runner
```

### Valgrind 输出示例

```
==12345== Invalid read of size 4
==12345==    at 0x4005E3: process_data (led_driver.c:42)
==12345==    by 0x400612: test_buffer_overflow (test_led_driver.c:15)
==12345==  Address 0x520306a is 2 bytes after a block of size 10 alloc'd
==12345==    at 0x4C2B0E0: malloc (vg_replace_malloc.c:299)
==12345==    by 0x4005D0: process_data (led_driver.c:38)

==12345== 40 bytes in 1 blocks are definitely lost in loss record 1 of 1
==12345==    at 0x4C2B0E0: malloc (vg_replace_malloc.c:299)
==12345==    by 0x4005C0: init_buffer (buffer.c:10)
```

### 与 Ceedling 集成

```bash
# 直接使用 Ceedling 的 Valgrind 插件
ceedling valgrind:all
```

```yaml
# project.yml
:plugins:
  - valgrind

:valgrind:
  :flags:
    - --leak-check=full
    - --show-leak-kinds=all
    - --error-exitcode=1
```

### 嵌入式局限

- **仅支持宿主机**（x86/ARM64 Linux），不能在目标板运行
- 开销大（10-20x 减速），不适合常规 CI
- 只检测运行到的代码路径

---

## CppUTest 内存泄漏检测

CppUTest 内置 `MemoryLeakDetector`，可在宿主机和目标板上使用。

```cpp
#include "CppUTest/MemoryLeakDetector.h"

TEST_GROUP(BufferTest) {
    void setup() override {
        // 每个测试前重置内存跟踪
        MemoryLeakWarningPlugin::turnOffNewToOverloadOperatorNew();
    }

    void teardown() override {
        // 检查内存泄漏
        MemoryLeakWarningPlugin::turnOnNewToOverloadOperatorNew();
    }
};

TEST(BufferTest, AllocateAndFree) {
    char *buf = (char*)malloc(100);
    // 忘记 free → CppUTest 报告泄漏
    // free(buf);
}
```

输出：
```
Memory leak(s) found.
Alloc num: 4 | File: test_buffer.c | Line: 15
Memory: <0x12345678> | Size: 100 | allocated by: malloc
```

---

## 嵌入式内存安全策略

### 按环境选择工具

| 测试环境 | 推荐工具 | 说明 |
|----------|---------|------|
| 宿主机（GCC/Clang） | ASan + UBSan | 编译时插桩，高效 |
| 宿主机（全面检查） | Valgrind | 更全面但慢 |
| 宿主机（Ceedling） | ASan + Ceedling Valgrind 插件 | 集成方便 |
| 目标板（有 OS） | CppUTest 内存检测 / cmocka 内存检测 | 内置，轻量 |
| 目标板（裸机） | 自定义内存护栏 | 自实现 |

### 裸机目标板自定义内存护栏

无 OS、无标准库的裸机环境，可自实现简单的内存安全检查。

```c
/* 自定义内存分配追踪 */
#define MAX_ALLOCS 64

typedef struct {
    void* ptr;
    size_t size;
    const char* file;
    int line;
    bool in_use;
} alloc_record_t;

static alloc_record_t alloc_table[MAX_ALLOCS];
static int alloc_count = 0;

/* 包装的 malloc */
void* tracked_malloc(size_t size, const char* file, int line) {
    void* ptr = real_malloc(size);
    if (ptr && alloc_count < MAX_ALLOCS) {
        alloc_table[alloc_count].ptr = ptr;
        alloc_table[alloc_count].size = size;
        alloc_table[alloc_count].file = file;
        alloc_table[alloc_count].line = line;
        alloc_table[alloc_count].in_use = true;
        alloc_count++;
    }
    return ptr;
}

/* 包装的 free */
void tracked_free(void* ptr) {
    for (int i = 0; i < alloc_count; i++) {
        if (alloc_table[i].ptr == ptr && alloc_table[i].in_use) {
            alloc_table[i].in_use = false;
            real_free(ptr);
            return;
        }
    }
    // double-free 或非法 free
    ASSERT(false, "Invalid free");
}

/* 检查泄漏 */
void check_leaks(void) {
    int leak_count = 0;
    for (int i = 0; i < alloc_count; i++) {
        if (alloc_table[i].in_use) {
            leak_count++;
            // 通过 UART 输出泄漏信息
            printf("LEAK: %s:%d size=%zu\n",
                   alloc_table[i].file,
                   alloc_table[i].line,
                   alloc_table[i].size);
        }
    }
    if (leak_count == 0) {
        printf("No leaks detected\n");
    }
}

/* 宏 */
#define MALLOC(s) tracked_malloc(s, __FILE__, __LINE__)
#define FREE(p)   tracked_free(p)

/* 测试结束时调用 */
void tearDown(void) {
    check_leaks();
}
```

### 边界标记检测溢出

```c
#define CANARY 0xDEADBEEF

void* safe_malloc(size_t size) {
    // 在头尾添加 canary
    size_t total = size + 2 * sizeof(uint32_t);
    uint8_t* mem = real_malloc(total);

    // 前置 canary
    *(uint32_t*)mem = CANARY;
    // 后置 canary
    *(uint32_t*)(mem + sizeof(uint32_t) + size) = CANARY;

    return mem + sizeof(uint32_t);
}

void safe_check(void* ptr) {
    uint8_t* mem = (uint8_t*)ptr - sizeof(uint32_t);
    uint32_t* front = (uint32_t*)mem;
    uint32_t* back = (uint32_t*)(mem + sizeof(uint32_t) + user_size);

    if (*front != CANARY) {
        // 前溢出
        ASSERT(false, "Buffer underflow detected");
    }
    if (*back != CANARY) {
        // 后溢出
        ASSERT(false, "Buffer overflow detected");
    }
}
```
