# 通信协议接口测试

## 目录
1. [UART 测试](#uart-测试)
2. [SPI 测试](#spi-测试)
3. [I2C 测试](#i2c-测试)
4. [CAN 测试](#can-测试)
5. [通用协议测试模式](#通用协议测试模式)

---

## UART 测试

### 测试要点

| 测试点 | 测试方法 | 断言 |
|--------|---------|------|
| 帧组装正确 | Spy 捕获发送数据 | `TEST_ASSERT_EQUAL_MEMORY` |
| 超长帧处理 | 注入超长输入 | `TEST_ASSERT_EQUAL(ERROR_OVERFLOW, ret)` |
| 校验和验证 | 注入错误校验和 | `TEST_ASSERT_EQUAL(ERROR_CRC, ret)` |
| 超时处理 | Mock 计时函数不返回 | `TEST_ASSERT_TRUE(timeout_flag)` |
| 回调触发 | 设置回调后注入数据 | `TEST_ASSERT_TRUE(callback_called)` |
| 空帧处理 | 注入长度为 0 的帧 | `TEST_ASSERT_EQUAL(ERROR_EMPTY, ret)` |
| 不完整帧 | 注入部分帧数据 | 验证状态机保持在接收中 |
| 帧间间隔 | 模拟帧间超时 | 验证帧边界正确识别 |

### 代码示例

```c
#include "unity.h"
#include "uart_protocol.h"

/* Spy: 记录 UART 发送的数据 */
static uint8_t spy_tx_buffer[256];
static size_t spy_tx_len;

void uart_hal_transmit(const uint8_t* data, size_t len) {
    memcpy(spy_tx_buffer, data, len > sizeof(spy_tx_buffer) ? sizeof(spy_tx_buffer) : len);
    spy_tx_len = len;
}

void setUp(void) {
    memset(spy_tx_buffer, 0, sizeof(spy_tx_buffer));
    spy_tx_len = 0;
    uart_protocol_init();
}

/* 测试：合法帧触发回调 */
void test_UART_Parse_ValidFrame_TriggersCallback(void) {
    // Arrange: 构造合法帧 [SOF][LEN][DATA][CRC]
    uint8_t frame[] = {0xAA, 0x03, 0x01, 0x02, 0x03, 0xD9};
    bool callback_called = false;
    uart_set_rx_callback(&callback_called, my_callback);

    // Act: 逐字节注入
    for (int i = 0; i < sizeof(frame); i++) {
        uart_rx_byte(frame[i]);
    }

    // Assert
    TEST_ASSERT_TRUE(callback_called);
}

/* 测试：CRC 错误丢弃帧 */
void test_UART_Parse_BadCRC_DropsFrame(void) {
    uint8_t bad_frame[] = {0xAA, 0x03, 0x01, 0x02, 0x03, 0x00};  // 错误 CRC
    uint8_t drop_count = 0;
    uart_set_drop_callback(&drop_count, on_drop);

    for (int i = 0; i < sizeof(bad_frame); i++) {
        uart_rx_byte(bad_frame[i]);
    }

    TEST_ASSERT_EQUAL(1, drop_count);
}

/* 测试：发送帧组装正确 */
void test_UART_Send_AssemblesFrameCorrectly(void) {
    uint8_t payload[] = {0x01, 0x02, 0x03};

    uart_send_frame(payload, 3);

    // 验证: [SOF=0xAA][LEN=3][DATA][CRC]
    TEST_ASSERT_EQUAL(0xAA, spy_tx_buffer[0]);          // SOF
    TEST_ASSERT_EQUAL(3, spy_tx_buffer[1]);              // LEN
    TEST_ASSERT_EQUAL_MEMORY(payload, &spy_tx_buffer[2], 3);  // DATA
    uint8_t expected_crc = crc8(payload, 3);
    TEST_ASSERT_EQUAL(expected_crc, spy_tx_buffer[5]);  // CRC
    TEST_ASSERT_EQUAL(6, spy_tx_len);                    // 总长度
}

/* 测试：超长帧拒绝 */
void test_UART_Parse_OverlengthFrame_ReturnsError(void) {
    uint8_t oversized[300];
    memset(oversized, 0x41, sizeof(oversized));

    for (int i = 0; i < sizeof(oversized); i++) {
        uart_rx_byte(oversized[i]);
    }

    TEST_ASSERT_EQUAL(UART_ERR_OVERFLOW, uart_get_last_error());
}
```

---

## SPI 测试

### 测试要点

| 测试点 | 说明 |
|------|------|
| CPOL/CPHA 四种模式 | 验证时钟极性和相位配置正确 |
| 主从模式切换 | 验证模式切换后行为正确 |
| 片选时序 | 验证 CS 拉低/拉高时序 |
| 全双工传输 | 验证同时收发数据正确 |
| 连续传输 | 验证多字节传输不丢数据 |
| DMA 传输完成 | Mock DMA 完成中断，验证回调 |

### 代码示例

```c
void setUp(void) {
    memset(&fake_spi_regs, 0, sizeof(fake_spi_regs));
    spi_init(SPI_MODE0, SPI_MSB_FIRST, 1000000);  // MODE0, MSB, 1MHz
}

/* 测试：MODE0 配置正确 */
void test_SPI_Init_Mode0_ConfiguresClockPolarityPhase(void) {
    TEST_ASSERT_BITS_LOW(SPI_CPOL, fake_spi_regs.CR1);  // CPOL=0
    TEST_ASSERT_BITS_LOW(SPI_CPHA, fake_spi_regs.CR1);  // CPHA=0
}

/* 测试：全双工传输收发一致 */
void test_SPI_Transfer_FullDuplex_ReturnsReceivedData(void) {
    // Mock: SPI 接收到的数据
    fake_spi_rx_data = 0xA5;

    uint8_t tx = 0x5A;
    uint8_t rx = spi_transfer(tx);

    // 验证发送的数据写入 DR
    TEST_ASSERT_EQUAL(tx, fake_spi_regs.DR);
    // 验证返回接收到的数据
    TEST_ASSERT_EQUAL(0xA5, rx);
}

/* 测试：多字节连续传输 */
void test_SPI_TransferBuffer_MultiByte_AllTransferred(void) {
    uint8_t tx_buf[] = {0x01, 0x02, 0x03, 0x04};
    uint8_t rx_buf[4] = {0};
    uint8_t fake_rx[] = {0x10, 0x20, 0x30, 0x40};

    fake_spi_rx_queue = fake_rx;
    fake_spi_rx_len = 4;

    spi_transfer_buffer(tx_buf, rx_buf, 4);

    TEST_ASSERT_EQUAL_MEMORY(fake_rx, rx_buf, 4);
}

/* 测试：片选控制 */
void test_SPI_SelectDevice_ActivatesCorrectCS(void) {
    spi_select_device(2);  // 选择设备 2
    TEST_ASSERT_BIT_LOW(2, fake_gpio_cs_port);  // CS2 拉低

    spi_deselect_device(2);
    TEST_ASSERT_BIT_HIGH(2, fake_gpio_cs_port);  // CS2 拉高
}
```

---

## I2C 测试

### 测试要点

| 测试点 | 说明 |
|------|------|
| 起始/停止条件 | 验证 START/STOP 信号生成 |
| ACK/NACK 响应 | 验证 ACK/NACK 处理逻辑 |
| 7 位地址寻址 | 验证地址帧格式正确 |
| 10 位地址寻址 | 验证扩展地址流程 |
| 读/写切换 | 验证 R/W 位设置 |
| 时钟拉伸 | 验证 Clock Stretching 处理 |
| 总线错误恢复 | 验证 BUS 错误后恢复 |
| 多字节读写 | 验证连续读写序列 |

### 代码示例

```c
/* 测试：写单个寄存器 */
void test_I2C_WriteReg_SendsCorrectSequence(void) {
    // 期望 I2C 序列: START -> ADDR+W -> REG -> DATA -> STOP
    i2c_start_Expect();
    i2c_write_ExpectAndReturn(0x90, I2C_ACK);  // 器件地址 0x48 << 1
    i2c_write_ExpectAndReturn(0x10, I2C_ACK);  // 寄存器地址
    i2c_write_ExpectAndReturn(0xAB, I2C_ACK);  // 数据
    i2c_stop_Expect();

    TEST_ASSERT_EQUAL(I2C_OK, i2c_write_reg(0x48, 0x10, 0xAB));
}

/* 测试：读多个字节 */
void test_I2C_ReadMulti_ReadsCorrectData(void) {
    uint8_t buf[4] = {0};
    uint8_t fake_data[] = {0x11, 0x22, 0x33, 0x44};

    // Mock 读序列
    i2c_start_Expect();
    i2c_write_ExpectAndReturn(0x90, I2C_ACK);  // ADDR+W (写寄存器地址)
    i2c_write_ExpectAndReturn(0x00, I2C_ACK);  // 起始寄存器
    i2c_start_Expect();                          // Repeated START
    i2c_write_ExpectAndReturn(0x91, I2C_ACK);  // ADDR+R
    // 读 3 字节 ACK + 最后 1 字节 NACK
    i2c_read_ExpectAndReturn(I2C_ACK, fake_data[0]);
    i2c_read_ExpectAndReturn(I2C_ACK, fake_data[1]);
    i2c_read_ExpectAndReturn(I2C_ACK, fake_data[2]);
    i2c_read_ExpectAndReturn(I2C_NACK, fake_data[3]);
    i2c_stop_Expect();

    TEST_ASSERT_EQUAL(I2C_OK, i2c_read_multi(0x48, 0x00, buf, 4));
    TEST_ASSERT_EQUAL_MEMORY(fake_data, buf, 4);
}

/* 测试：NACK 处理 */
void test_I2C_WriteReg_DeviceNack_ReturnsError(void) {
    i2c_start_Expect();
    i2c_write_ExpectAndReturn(0x90, I2C_NACK);  // 设备无应答
    i2c_stop_Expect();

    TEST_ASSERT_EQUAL(I2C_ERR_NACK, i2c_write_reg(0x48, 0x10, 0xAB));
}
```

---

## CAN 测试

### 测试要点

| 测试点 | 说明 |
|------|------|
| 标准帧格式 | 11 位 ID，验证 ID/Data/DLC |
| 扩展帧格式 | 29 位 ID，验证 IDE 位 |
| 数据帧 vs 远程帧 | 验证 RTR 位 |
| 错误帧检测 | 验证错误状态处理 |
| 总线关闭恢复 | 验证 Bus-Off 恢复流程 |
| 过滤器配置 | 验证 ID 过滤正确 |
| 仲裁 | 验证低优先级帧自动重发 |
| DLC 验证 | 验证数据长度码 0-8 |

### 代码示例

```c
/* 测试：发送标准数据帧 */
void test_CAN_Send_StandardDataFrame_ConfiguresCorrectly(void) {
    can_frame_t frame = {
        .id = 0x123,
        .is_extended = false,
        .is_remote = false,
        .dlc = 4,
        .data = {0xDE, 0xAD, 0xBE, 0xEF}
    };

    can_send(&frame);

    // 验证写入邮箱寄存器
    TEST_ASSERT_EQUAL(0x123, fake_can_regs.TXI.STDID);
    TEST_ASSERT_FALSE(fake_can_regs.TXI.IDE);   // 标准帧
    TEST_ASSERT_FALSE(fake_can_regs.TXI.RTR);   // 数据帧
    TEST_ASSERT_EQUAL(4, fake_can_regs.TXI.DLC);
    TEST_ASSERT_EQUAL_MEMORY(frame.data, fake_can_regs.TXI.DATA, 4);
}

/* 测试：接收扩展帧 */
void test_CAN_Receive_ExtendedFrame_ParsesCorrectly(void) {
    // 模拟 CAN 接收寄存器
    fake_can_regs.RXI.STDID = 0x1ABCDE;  // 29 位 ID
    fake_can_regs.RXI.IDE = true;         // 扩展帧
    fake_can_regs.RXI.RTR = false;
    fake_can_regs.RXI.DLC = 2;
    fake_can_regs.RXI.DATA[0] = 0xCA;
    fake_can_regs.RXI.DATA[1] = 0xFE;

    can_frame_t frame;
    TEST_ASSERT_TRUE(can_receive(&frame));

    TEST_ASSERT_EQUAL(0x1ABCDE, frame.id);
    TEST_ASSERT_TRUE(frame.is_extended);
    TEST_ASSERT_FALSE(frame.is_remote);
    TEST_ASSERT_EQUAL(2, frame.dlc);
    TEST_ASSERT_EQUAL(0xCA, frame.data[0]);
    TEST_ASSERT_EQUAL(0xFE, frame.data[1]);
}

/* 测试：ID 过滤器 */
void test_CAN_Filter_OnlyAcceptsConfiguredIDs(void) {
    can_filter_t filter = { .id = 0x200, .mask = 0x7F0 };  // 0x200-0x20F
    can_set_filter(0, &filter);

    // 被过滤的 ID → 不接收
    fake_can_regs.RXI.STDID = 0x100;
    can_frame_t frame;
    TEST_ASSERT_FALSE(can_receive(&frame));

    // 通过过滤的 ID → 接收
    fake_can_regs.RXI.STDID = 0x205;
    TEST_ASSERT_TRUE(can_receive(&frame));
}

/* 测试：DLC 边界 */
void test_CAN_Send_DLCOver8_Rejected(void) {
    can_frame_t frame = { .id = 0x100, .dlc = 9 };  // CAN 最大 8 字节

    TEST_ASSERT_EQUAL(CAN_ERR_DLC, can_send(&frame));
}
```

---

## 通用协议测试模式

### 1. 协议一致性测试

验证实现是否符合协议规范。对协议规范中的每个要求生成测试。

```c
// 验证协议要求的固定字段值
void test_ProtocolFrame_SOF_Always0xAA(void) {
    uint8_t frame[MAX_FRAME_SIZE];
    size_t len = protocol_build_frame(frame, CMD_READ, NULL, 0);

    TEST_ASSERT_EQUAL(0xAA, frame[0]);  // SOF 固定为 0xAA
}

// 验证版本号字段
void test_ProtocolFrame_Version_AlwaysCurrentVersion(void) {
    uint8_t frame[MAX_FRAME_SIZE];
    size_t len = protocol_build_frame(frame, CMD_READ, NULL, 0);

    TEST_ASSERT_EQUAL(PROTOCOL_VERSION, frame[1]);
}
```

### 2. 协议鲁棒性测试

```c
// 随机模糊测试（Fuzzing 简化版）
void test_ProtocolParse_RandomInput_DoesNotCrash(void) {
    srand(42);  // 固定种子，可复现
    uint8_t fuzz[64];

    for (int iter = 0; iter < 1000; iter++) {
        for (int i = 0; i < sizeof(fuzz); i++) {
            fuzz[i] = rand() & 0xFF;
        }
        // 不应崩溃，错误应被优雅处理
        protocol_parse(fuzz, sizeof(fuzz));
        TEST_PASS();  // 只要没崩溃就算通过
    }
}
```

### 3. 协议测试向量

对已知的输入-输出对进行验证（黄金向量）。

```c
typedef struct {
    const char* name;
    const uint8_t* input;
    size_t input_len;
    const uint8_t* expected_output;
    size_t expected_len;
} protocol_vector_t;

void test_Protocol_KnownVectors_AllMatch(void) {
    protocol_vector_t vectors[] = {
        {"empty",
         (uint8_t[]){}, 0,
         (uint8_t[]){0xAA, 0x00, 0x07}, 3},
        {"single_byte",
         (uint8_t[]){0x42}, 1,
         (uint8_t[]){0xAA, 0x01, 0x42, 0xD9}, 4},
        // ... 更多向量
    };

    for (int i = 0; i < sizeof(vectors)/sizeof(vectors[0]); i++) {
        uint8_t out[64];
        size_t out_len = protocol_build_frame(out, CMD_DATA,
                                               vectors[i].input,
                                               vectors[i].input_len);
        char msg[128];
        snprintf(msg, sizeof(msg), "Vector: %s", vectors[i].name);
        TEST_ASSERT_EQUAL_MESSAGE(vectors[i].expected_len, out_len, msg);
        TEST_ASSERT_EQUAL_MEMORY_MESSAGE(vectors[i].expected_output, out,
                                          out_len, msg);
    }
}
```
