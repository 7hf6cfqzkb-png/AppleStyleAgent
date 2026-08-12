# 测试模式库

## 目录
1. [AAA 模式](#aaa-模式)
2. [边界值测试](#边界值测试)
3. [等价类划分](#等价类划分)
4. [状态机测试](#状态机测试)
5. [错误注入测试](#错误注入测试)
6. [参数化测试](#参数化测试)
7. [黄金路径测试](#黄金路径测试)
8. [回归测试](#回归测试)

---

## AAA 模式

每个测试遵循 Arrange-Act-Assert 三段式。

```c
void test_FlashWrite_ValidData_ReturnsSuccess(void) {
    // Arrange — 准备输入和期望
    uint8_t data[] = {0xDE, 0xAD, 0xBE, 0xEF};
    uint32_t addr = 0x1000;

    // Act — 调用被测函数
    int result = flash_write(addr, data, sizeof(data));

    // Assert — 验证结果
    TEST_ASSERT_EQUAL(FLASH_OK, result);
}
```

---

## 边界值测试

嵌入式 bug 高发区在边界条件。对每个接口的边界值生成专门测试。

```c
// 缓冲区边界
void test_QueuePush_FullQueue_ReturnsError(void) {
    // 填满队列
    for (int i = 0; i < QUEUE_SIZE; i++) {
        TEST_ASSERT_EQUAL(QUEUE_OK, queue_push(i));
    }
    // 再 push 应该失败
    TEST_ASSERT_EQUAL(QUEUE_FULL, queue_push(999));
}

void test_QueuePush_EmptyQueue_ReturnsErrorOnPop(void) {
    int val;
    TEST_ASSERT_EQUAL(QUEUE_EMPTY, queue_pop(&val));
}

// 整数边界
void test_LedDriver_TurnOn_LedZero_DoesNothing(void) {
    LedDriver_TurnOn(0);  // LED 编号从 1 开始
    TEST_ASSERT_EQUAL(0, virtualLeds);
}

void test_LedDriver_TurnOn_LedMaxPlusOne_DoesNothing(void) {
    LedDriver_TurnOn(MAX_LEDS + 1);
    TEST_ASSERT_EQUAL(0, virtualLeds);
}

// 数组索引边界
void test_BufferGet_IndexZero_ReturnsFirstElement(void) {
    buffer_put(42);
    TEST_ASSERT_EQUAL(42, buffer_get(0));
}

void test_BufferGet_IndexLast_ReturnsLastElement(void) {
    for (int i = 0; i < BUF_SIZE; i++) buffer_put(i * 10);
    TEST_ASSERT_EQUAL((BUF_SIZE - 1) * 10, buffer_get(BUF_SIZE - 1));
}
```

### 边界值检查清单

| 数据类型 | 边界值 |
|----------|--------|
| 整数 (0~N) | 0, 1, N-1, N, N+1 |
| 整数 (有符号) | INT_MIN, -1, 0, 1, INT_MAX |
| 数组索引 | 0, len-1, len |
| 缓冲区 | 空, 半满, 全满, 超出 |
| 指针 | NULL, 有效地址, 越界地址 |
| 字符串 | "", 单字符, 最大长度, 超长 |
| 枚举 | 第一个值, 最后一个值, 无效值 |

---

## 等价类划分

将输入分为有效/无效等价类，每类取代表值测试。

```c
// 温度传感器：有效范围 -40°C ~ 125°C
// 有效等价类：正常温度（0~100°C）
// 无效等价类：过低（< -40）、过高（> 125）

void test_SensorRead_NormalRange_ReturnsValidTemp(void) {
    // 代表值：25°C
    mock_i2c_return(0x32);  // 25°C 的原始值
    TEST_ASSERT_EQUAL(25, sensor_read_temp());
    TEST_ASSERT_EQUAL(STATUS_OK, sensor_get_status());
}

void test_SensorRead_BelowMin_ReturnsError(void) {
    mock_i2c_return(0x80);  // -40°C 以下
    sensor_read_temp();
    TEST_ASSERT_EQUAL(STATUS_TEMP_TOO_LOW, sensor_get_status());
}

void test_SensorRead_AboveMax_ReturnsError(void) {
    mock_i2c_return(0xFF);  // 125°C 以上
    sensor_read_temp();
    TEST_ASSERT_EQUAL(STATUS_TEMP_TOO_HIGH, sensor_get_status());
}
```

---

## 状态机测试

对状态机的每个状态转移生成测试。

```c
// 连接管理状态机: DISCONNECTED -> CONNECTING -> CONNECTED -> DISCONNECTING -> DISCONNECTED

void test_ConnectManager_InitialState_IsDisconnected(void) {
    TEST_ASSERT_EQUAL(STATE_DISCONNECTED, cm_get_state());
}

void test_ConnectManager_Disconnected_Connect_ChangesToConnecting(void) {
    cm_connect();
    TEST_ASSERT_EQUAL(STATE_CONNECTING, cm_get_state());
}

void test_ConnectManager_Connecting_OnConnectedEvent_ChangesToConnected(void) {
    cm_connect();
    cm_on_event(EVENT_CONNECTED);  // 模拟连接成功事件
    TEST_ASSERT_EQUAL(STATE_CONNECTED, cm_get_state());
}

void test_ConnectManager_Connecting_OnTimeout_ChangesToDisconnected(void) {
    cm_connect();
    cm_on_event(EVENT_TIMEOUT);  // 模拟连接超时
    TEST_ASSERT_EQUAL(STATE_DISCONNECTED, cm_get_state());
}

void test_ConnectManager_Connected_Disconnect_ChangesToDisconnecting(void) {
    cm_connect();
    cm_on_event(EVENT_CONNECTED);
    cm_disconnect();
    TEST_ASSERT_EQUAL(STATE_DISCONNECTING, cm_get_state());
}

// 非法状态转移
void test_ConnectManager_Disconnected_Disconnect_NoStateChange(void) {
    cm_disconnect();  // 已断开，不应崩溃或改变状态
    TEST_ASSERT_EQUAL(STATE_DISCONNECTED, cm_get_state());
}
```

### 状态机测试矩阵

为每个 `当前状态 × 事件` 生成测试，验证转移后的状态和副作用。

```
              CONNECT         DISCONNECT      EVENT_CONNECTED    EVENT_TIMEOUT
DISCONNECTED  ->CONNECTING    (无变化)        (无变化)           (无变化)
CONNECTING    (无变化)        ->DISCONNECTED  ->CONNECTED        ->DISCONNECTED
CONNECTED     (无变化)        ->DISCONNECTING (无变化)           (无变化)
DISCONNECTING (无变化)        (无变化)        ->DISCONNECTED     ->DISCONNECTED
```

---

## 错误注入测试

验证错误处理路径是否正确。

```c
// Mock 返回错误码
void test_FlashWrite_WriteFailure_ReturnsError(void) {
    // 注入：flash_write 底层返回错误
    Flash_WriteSector_ExpectAndReturn(0x1000, NULL, 0, FLASH_ERR_WRITE);
    // 注意：实际使用时需匹配参数

    int result = storage_save(data, len);
    TEST_ASSERT_EQUAL(STORAGE_ERR_FLASH, result);
}

// 注入 NULL 指针
void test_StorageSave_NullBuffer_ReturnsError(void) {
    TEST_ASSERT_EQUAL(STORAGE_ERR_PARAM, storage_save(NULL, 100));
}

// 注入超时
void test_UARTSend_Timeout_ReturnsError(void) {
    UART_GetTick_ExpectAndReturn(0);       // 开始时间
    UART_GetTick_ExpectAndReturn(5001);    // 超过 5000ms 超时
    UART_Transmit_Ignore();                // 忽略实际传输

    TEST_ASSERT_EQUAL(UART_ERR_TIMEOUT, uart_send(data, len));
}
```

---

## 参数化测试

同一逻辑用多组数据验证，避免重复代码。

### Unity (Ceedling)
```c
// 启用: project.yml 中 :unity: :use_param_tests: TRUE

TEST_RANGE([0, 255, 1])
void test_Crc8_AllByteValues_NoCrash(uint8_t byte) {
    uint8_t crc = crc8(&byte, 1);
    TEST_ASSERT_TRUE(crc < 256);  // CRC8 结果应在 0-255
}

// 多参数组合
TEST_RANGE([0, 15, 1])
void test_LedDriver_TurnOn_AllLeds_BitSetHigh(int led) {
    LedDriver_TurnOn(led);
    TEST_ASSERT_BIT_HIGH(led, virtualLeds);
}
```

### cmocka
```c
struct crc_test {
    const uint8_t* input;
    size_t len;
    uint8_t expected;
};

static void test_crc8_known_vectors(void **state) {
    struct crc_test tests[] = {
        {(uint8_t[]){0x00}, 1, 0x07},
        {(uint8_t[]){0xFF}, 1, 0xD4},
        {(uint8_t[]){0x01, 0x02, 0x03}, 3, 0xD9},
    };

    for (size_t i = 0; i < sizeof(tests)/sizeof(tests[0]); i++) {
        uint8_t result = crc8(tests[i].input, tests[i].len);
        assert_int_equal(tests[i].expected, result);
    }
}
```

### 手动参数化（通用 C）
```c
typedef struct {
    const char* name;
    int input;
    int expected;
} test_case_t;

void test_division_all_cases(void) {
    test_case_t cases[] = {
        {"10/2",    10,  5},
        {"0/1",      0,  0},
        {"-10/2",  -10, -5},
        {"1/1",      1,  1},
        {"INT_MAX/1", INT_MAX, INT_MAX},
    };

    for (int i = 0; i < sizeof(cases)/sizeof(cases[0]); i++) {
        int result = divide(cases[i].input, 2);
        char msg[128];
        snprintf(msg, sizeof(msg), "Case: %s", cases[i].name);
        TEST_ASSERT_EQUAL_MESSAGE(cases[i].expected, result, msg);
    }
}
```

---

## 黄金路径测试

验证主要功能路径正常工作（happy path）。

```c
void test_TemperatureMonitor_NormalOperation_ReadsAndLogs(void) {
    // Arrange
    mock_i2c_return(0x1A);  // 26°C

    // Act
    temp_monitor_read();

    // Assert
    TEST_ASSERT_EQUAL(26, temp_monitor_get_last_reading());
    TEST_ASSERT_EQUAL(1, log_get_entry_count());
    TEST_ASSERT_EQUAL(STATUS_OK, temp_monitor_get_status());
}
```

---

## 回归测试

修复 bug 时添加测试，防止同一问题复发。

```c
// Bug: 当 LED 编号为 16（超出 1-15 范围）时，TurnOn 会写入错误的内存位置
// Fix: 添加边界检查
// Regression test:

void test_LedDriver_TurnOn_LedSixteen_DoesNotCorruptMemory(void) {
    // 这是 Bug #123 的回归测试
    LedDriver_TurnOn(16);  // 超出范围

    // 确保 virtualLeds 的相邻内存未被破坏
    TEST_ASSERT_EQUAL(0, virtualLeds);
    TEST_ASSERT_EQUAL(0xAA, guard_byte_after);  // 内存哨兵
}
```

---

## 测试模式选择指南

| 场景 | 推荐模式 |
|------|---------|
| 验证正常功能 | 黄金路径测试 |
| 验证输入边界 | 边界值测试 |
| 验证多组数据 | 参数化测试 |
| 验证错误处理 | 错误注入测试 |
| 验证状态变化 | 状态机测试 |
| 修复后防回归 | 回归测试 |
| 输入分类验证 | 等价类划分 |
