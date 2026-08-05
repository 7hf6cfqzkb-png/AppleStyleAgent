/*
 * led_driver.h — LED 驱动接口（示例被测模块）
 *
 * 这个文件展示了典型的嵌入式驱动模块接口设计：
 * - 通过指针参数操作硬件（而非直接访问寄存器）
 * - 接口与实现分离，便于在宿主机和目标板双环境测试
 */

#ifndef LED_DRIVER_H
#define LED_DRIVER_H

#include <stdint.h>
#include <stdbool.h>

#define LED_DRIVER_MAX_LEDS  16
#define LED_DRIVER_ALL_OFF   0x0000
#define LED_DRIVER_ALL_ON    0xFFFF

/* 错误码 */
typedef enum {
    LED_DRIVER_OK = 0,
    LED_DRIVER_ERR_INVALID_LED,
    LED_DRIVER_ERR_NOT_INITIALIZED,
} led_driver_error_t;

/*
 * 初始化 LED 驱动
 *
 * @param virtualLeds  指向 LED 寄存器（或 RAM 模拟变量）的指针
 *                     16 位，每位对应一个 LED
 */
void LedDriver_Create(uint16_t* virtualLeds);
void LedDriver_Destroy(void);

/* 控制 LED */
led_driver_error_t LedDriver_TurnOn(int ledNumber);
led_driver_error_t LedDriver_TurnOff(int ledNumber);

/* 批量操作 */
void LedDriver_TurnAllOn(void);
void LedDriver_TurnAllOff(void);

/* 查询状态 */
bool LedDriver_IsOn(int ledNumber);
bool LedDriver_IsOff(int ledNumber);

#endif /* LED_DRIVER_H */
