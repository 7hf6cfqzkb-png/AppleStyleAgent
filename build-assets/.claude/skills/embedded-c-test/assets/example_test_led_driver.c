/*
 * test_led_driver.c — LED 驱动单元测试示例
 *
 * 使用 Unity 框架，展示：
 * - setUp/tearDown fixture
 * - 边界值测试
 * - 状态验证
 * - 错误路径测试
 * - 参数化测试（TEST_RANGE）
 *
 * 对应 Ceedling 约定: test/test_led_driver.c → src/led_driver.c
 */

#include "unity.h"
#include "led_driver.h"

/* ---- 测试固件 ---- */
static uint16_t virtualLeds;

void setUp(void) {
    virtualLeds = LED_DRIVER_ALL_OFF;  // 初始状态：全灭
    LedDriver_Create(&virtualLeds);
}

void tearDown(void) {
    LedDriver_Destroy();
}

/* ---- 基本功能测试 ---- */

void test_LedDriver_Create_InitializesAllLedsOff(void) {
    // setUp 中已调用 Create，验证初始状态
    TEST_ASSERT_EQUAL_HEX16(0x0000, virtualLeds);
}

void test_LedDriver_TurnOn_FirstLed_SetsBitZero(void) {
    // Act
    LedDriver_TurnOn(1);

    // Assert
    TEST_ASSERT_BIT_HIGH(0, virtualLeds);
    TEST_ASSERT_TRUE(LedDriver_IsOn(1));
}

void test_LedDriver_TurnOn_LastLed_SetsBitFifteen(void) {
    LedDriver_TurnOn(16);
    TEST_ASSERT_BIT_HIGH(15, virtualLeds);
}

void test_LedDriver_TurnOff_FirstLed_ClearsBitZero(void) {
    // Arrange: 先打开
    LedDriver_TurnOn(1);
    TEST_ASSERT_TRUE(LedDriver_IsOn(1));

    // Act: 再关闭
    LedDriver_TurnOff(1);

    // Assert
    TEST_ASSERT_BIT_LOW(0, virtualLeds);
    TEST_ASSERT_TRUE(LedDriver_IsOff(1));
}

/* ---- 批量操作测试 ---- */

void test_LedDriver_TurnAllOn_SetsAllBits(void) {
    LedDriver_TurnAllOn();
    TEST_ASSERT_EQUAL_HEX16(0xFFFF, virtualLeds);
}

void test_LedDriver_TurnAllOff_ClearsAllBits(void) {
    LedDriver_TurnAllOn();
    LedDriver_TurnAllOff();
    TEST_ASSERT_EQUAL_HEX16(0x0000, virtualLeds);
}

/* ---- 边界值测试 ---- */

void test_LedDriver_TurnOn_LedZero_ReturnsError(void) {
    // LED 编号从 1 开始，0 是非法值
    led_driver_error_t err = LedDriver_TurnOn(0);
    TEST_ASSERT_EQUAL(LED_DRIVER_ERR_INVALID_LED, err);
    TEST_ASSERT_EQUAL_HEX16(0x0000, virtualLeds);  // 状态不变
}

void test_LedDriver_TurnOn_LedSeventeen_ReturnsError(void) {
    led_driver_error_t err = LedDriver_TurnOn(17);
    TEST_ASSERT_EQUAL(LED_DRIVER_ERR_INVALID_LED, err);
    TEST_ASSERT_EQUAL_HEX16(0x0000, virtualLeds);
}

void test_LedDriver_TurnOff_LedZero_ReturnsError(void) {
    led_driver_error_t err = LedDriver_TurnOff(0);
    TEST_ASSERT_EQUAL(LED_DRIVER_ERR_INVALID_LED, err);
}

void test_LedDriver_TurnOff_LedSeventeen_ReturnsError(void) {
    led_driver_error_t err = LedDriver_TurnOff(17);
    TEST_ASSERT_EQUAL(LED_DRIVER_ERR_INVALID_LED, err);
}

/* ---- 状态查询测试 ---- */

void test_LedDriver_IsOn_WhenLedOff_ReturnsFalse(void) {
    TEST_ASSERT_FALSE(LedDriver_IsOn(1));
}

void test_LedDriver_IsOn_WhenLedOn_ReturnsTrue(void) {
    LedDriver_TurnOn(1);
    TEST_ASSERT_TRUE(LedDriver_IsOn(1));
}

void test_LedDriver_IsOff_WhenLedOn_ReturnsFalse(void) {
    LedDriver_TurnOn(1);
    TEST_ASSERT_FALSE(LedDriver_IsOff(1));
}

void test_LedDriver_IsOff_WhenLedOff_ReturnsTrue(void) {
    TEST_ASSERT_TRUE(LedDriver_IsOff(1));
}

/* ---- 多 LED 操作测试 ---- */

void test_LedDriver_TurnOn_MultipleLeds_AllBitsSet(void) {
    LedDriver_TurnOn(3);
    LedDriver_TurnOn(5);
    LedDriver_TurnOn(9);

    TEST_ASSERT_BIT_HIGH(2, virtualLeds);   // LED 3 → bit 2
    TEST_ASSERT_BIT_HIGH(4, virtualLeds);   // LED 5 → bit 4
    TEST_ASSERT_BIT_HIGH(8, virtualLeds);   // LED 9 → bit 8
    TEST_ASSERT_BIT_LOW(0, virtualLeds);    // LED 1 未开
    TEST_ASSERT_BIT_LOW(1, virtualLeds);    // LED 2 未开
}

void test_LedDriver_TurnOn_TurnOffSameLed_ResultsInOff(void) {
    LedDriver_TurnOn(7);
    LedDriver_TurnOff(7);
    TEST_ASSERT_BIT_LOW(6, virtualLeds);
}

/* ---- 参数化测试（需 Ceedling :unity: :use_param_tests: TRUE）---- */
/*
TEST_RANGE([1, 16, 1])
void test_LedDriver_TurnOn_EachLed_IndividualBitSet(int led) {
    LedDriver_TurnOn(led);
    TEST_ASSERT_TRUE(LedDriver_IsOn(led));
    TEST_ASSERT_BIT_HIGH(led - 1, virtualLeds);
}

TEST_RANGE([1, 16, 1])
void test_LedDriver_TurnOff_EachLed_IndividualBitCleared(int led) {
    LedDriver_TurnAllOn();
    LedDriver_TurnOff(led);
    TEST_ASSERT_TRUE(LedDriver_IsOff(led));
    TEST_ASSERT_BIT_LOW(led - 1, virtualLeds);
}
*/
