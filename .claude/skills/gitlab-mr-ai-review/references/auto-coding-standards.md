# 汽车嵌入式 C 编码规范参考

## 命名规范

| 类别 | 风格 | 示例 |
|------|------|------|
| 模块前缀 | 3字母 | `Adc_`, `Can_`, `Lin_`, `Pwm_`, `Gpt_` |
| 全局函数 | `Module_Action` | `Adc_Init()`, `Can_SendFrame()` |
| 局部函数 | `static` + 小写+下划线 | `calculate_checksum()` |
| 全局变量 | `g_` 前缀 | `g_systemState` |
| 模块级变量 | `m_` 前缀 | `m_adcConversionResult` |
| 类型定义 | `_t` 后缀 | `Adc_ConfigType`, `uint8` |
| 枚举 | `_e` 后缀 | `SystemState_e` |
| 宏定义 | 全大写+下划线 | `CAN_ID_ENGINE_SPEED`, `GPIO_PIN_12` |
| 函数参数 | 有意义的短名 | `result`, `config`, `timeoutMs` |

## 文件结构
```
/* ============================[ 文件头 ]============================ */
/* 文件名   : Can_LCfg.c                                            */
/* 模块名   : CAN Driver Layer Configuration                         */
/* 创建日期 : 2026-06-12                                            */
/* 修改记录 : v1.0 Initial Version                                  */
/* ================================================================ */

/* ============================[ 包含头文件 ]======================== */
#include "Can_LCfg.h"
#include "Can_GeneralTypes.h"

/* ============================[ 局部宏定义 ]======================== */
#define CAN_MAX_BUFFER_SIZE       64u
#define CAN_DLC_MAX                8u

/* ============================[ 局部类型定义 ]====================== */
typedef struct {
    uint32 canId;
    uint8  dlc;
    uint8  data[CAN_DLC_MAX];
} Can_MessageBuffer;

/* ============================[ 局部变量 ]========================== */
static Can_MessageBuffer m_txBuffer[CAN_MAX_BUFFER_SIZE];

/* ============================[ 全局变量 ]========================== */
const Can_ConfigType g_canConfig = { ... };

/* ============================[ 局部函数 ]========================== */
static inline boolean IsValidDlc(uint8 dlc)
{
    return (dlc <= CAN_DLC_MAX);
}

/* ============================[ 全局函数 ]========================== */
Std_ReturnType Can_Init(const Can_ConfigType* config)
{
    ...
}
```

## 注释规范 (Doxygen)
```c
/**
 * @brief       初始化 ADC 模块并启动首次转换
 * @param[in]   config      ADC 配置指针，不能为 NULL
 * @param[in]   channel     通道号 (0-7)
 * @return      Std_ReturnType  E_OK: 成功  E_NOT_OK: 失败
 * @attention   必须在时钟稳定后调用
 * @note        该函数不可重入
 */
Std_ReturnType Adc_Init(const Adc_ConfigType* config, uint8 channel);
```

## 断言与防御性编程
```c
// 参数检查
#define ASSERT_PARAM(expr)   do { \
    if (!(expr)) { \
        Det_ReportError(MODULE_ID, INSTANCE_ID, API_ID, PARAM_E_PARAM); \
        return E_NOT_OK; \
    } \
} while(0)

Std_ReturnType Can_Write(Can_HwHandleType hth, const Can_PduType* pduInfo)
{
    ASSERT_PARAM(pduInfo != NULL_PTR);
    ASSERT_PARAM(pduInfo->dlc <= CAN_DLC_MAX);

    // ... 写入逻辑
    return E_OK;
}
```

## 常用 Autosar 类型
| 类型 | 说明 | 头文件 |
|------|------|--------|
| `uint8/16/32` | 无符号整数 | `Std_Types.h` |
| `sint8/16/32` | 有符号整数 | `Std_Types.h` |
| `boolean` | 布尔类型 | `Std_Types.h` |
| `Std_ReturnType` | E_OK/E_NOT_OK | `Std_Types.h` |
| `VAR()`, `FUNC()`, `P2VAR()` | 内存映射宏 | `Compiler.h` |
