/**
 * 国产大模型平台 Anthropic 兼容 API 预设。
 *
 * 只收录端点路径含 /anthropic 或 /coding (Anthropic 兼容) 的供应商。
 * 火山方舟 /api/v3 (Ark 原生) 和腾讯 TokenHub /v1 (OpenAI 兼容) 不收录,
 * 因为它们与 claude.exe 的 Anthropic Messages 协议不兼容。
 *
 * 鉴权方式统一为 Authorization: Bearer (即 ANTHROPIC_AUTH_TOKEN)。
 * 最后更新: 2026-08-03
 */

export interface ProviderPreset {
  id: string
  label: string
  baseUrl: string
  /** 提示用户需要替换的占位符(如 {WORKSPACE_ID}) */
  baseUrlInstructions?: string
  apiKeyPrefix?: string
  apiKeyUrl?: string
  models: string[]
  notes?: string
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'volc-ark-coding',
    label: '火山方舟 Coding Plan (字节跳动)',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding',
    apiKeyPrefix: 'sk-sp-',
    apiKeyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    models: [
      'ark-code-latest',
      'doubao-seed-2.0-pro', 'doubao-seed-2.0-lite', 'doubao-seed-2.0-code', 'doubao-seed-code',
      'deepseek-v3.2', 'kimi-k2.5', 'glm-4.7', 'minimax-m2.5',
    ],
    notes: 'Coding Plan 专属 Key (sk-sp- 前缀)。使用简化的模型名 (如 doubao-seed-2.0-code),不要使用在线推理的带日期后缀的 Model ID。ark-code-latest 可在控制台一键切换底层模型。',
  },
  {
    id: 'aliyun-bailian-token-plan',
    label: '阿里云百炼 Token Plan (个人/团队版)',
    baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic',
    apiKeyPrefix: 'sk-sp-',
    apiKeyUrl: 'https://bailian.console.aliyun.com/#/api-key',
    models: [
      'qwen3.7-max', 'qwen3.7-max-preview', 'qwen3.7-plus', 'qwen3.7-flash',
      'qwen3.6-max-preview', 'qwen3.6-plus', 'qwen3.6-flash',
      'qwen3.5-plus', 'qwen3.5-flash',
      'qwen3-max', 'qwen3-coder-plus', 'qwen3-coder-flash', 'qwen3-coder-next',
      'qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen-long',
      'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v3.2', 'deepseek-v3.1', 'deepseek-r1',
      'kimi-k2.5', 'glm-4.7', 'mimo-v2.5-pro',
    ],
    notes: 'Token Plan 专属 Key (sk-sp- 前缀),不可与按量计费 Key 混用。',
  },
  {
    id: 'aliyun-bailian-coding-plan',
    label: '阿里云百炼 Coding Plan',
    baseUrl: 'https://coding.dashscope.aliyuncs.com/apps/anthropic',
    apiKeyPrefix: 'sk-',
    apiKeyUrl: 'https://bailian.console.aliyun.com/#/api-key',
    models: ['qwen3.5-plus', 'qwen3-coder-plus', 'qwen3-coder-next', 'kimi-k2.5', 'glm-4.7'],
    notes: 'Coding Plan 专属端点。Key 与 Token Plan 端点不通用。',
  },
  {
    id: 'aliyun-bailian-payasyougo',
    label: '阿里云百炼 按量计费 (通用)',
    baseUrl: 'https://{WORKSPACE_ID}.cn-beijing.maas.aliyuncs.com/apps/anthropic',
    baseUrlInstructions: '将 {WORKSPACE_ID} 替换为百炼控制台的业务空间 ID。海外地域: {WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com/apps/anthropic 等。',
    apiKeyPrefix: 'sk-',
    apiKeyUrl: 'https://bailian.console.aliyun.com/#/api-key',
    models: [
      'qwen3.7-max', 'qwen3.7-plus', 'qwen3.7-flash',
      'qwen3.6-plus', 'qwen3.6-flash', 'qwen3.5-plus', 'qwen3.5-flash',
      'qwen3-max', 'qwen3-coder-plus', 'qwen3-coder-flash',
      'qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen-long',
      'qwen3-vl-plus', 'qwen3-vl-flash', 'qwen-vl-max', 'qwen-vl-plus', 'qwen-vl-ocr',
      'qwen3.5-omni-plus', 'qwen3.5-omni-flash', 'qwen3-omni-flash',
      'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v3.2', 'deepseek-v3.1', 'deepseek-r1',
      'kimi-k2.5', 'glm-4.7', 'mimo-v2.5-pro',
    ],
    notes: '需在 URL 中填入 Workspace ID。支持所有百炼平台模型,包括文本/多模态/语音/视频生成模型。',
  },
  {
    id: 'tencent-hunyuan-direct',
    label: '腾讯云混元大模型 直连',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/anthropic',
    apiKeyPrefix: 'sk-',
    apiKeyUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    models: [
      'hunyuan-turbos-latest', 'hunyuan-large', 'hunyuan-standard', 'hunyuan-lite',
      'hunyuan-t1', 'hunyuan-a13b', 'hy3-preview', 'hunyuan-role-latest',
    ],
    notes: '混元原生 Anthropic 兼容端点。注意: 混元功能正逐步迁移至 TokenHub,原平台将不再新增模型。',
  },
  {
    id: 'tencent-tokenhub-token-plan',
    label: '腾讯云 TokenHub Token Plan (聚合平台, 18 款模型一个 Key)',
    baseUrl: 'https://api.lkeap.cloud.tencent.com/plan/anthropic',
    apiKeyPrefix: 'sk-tp-',
    apiKeyUrl: 'https://console.cloud.tencent.com/tokenhub/',
    models: [
      'hy3-preview', 'hunyuan-role-latest',
      'deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v3.2', 'deepseek-v3.1-terminus', 'deepseek-r1-0528', 'deepseek-v3-0324',
      'glm-5.1', 'glm-5v-turbo', 'glm-5-turbo', 'glm-5',
      'kimi-k2.6', 'kimi-k2.5',
      'minimax-m2.7', 'minimax-m2.5',
    ],
    notes: 'TokenHub 聚合平台,一个 API Key 可调用 18 款主流大模型。',
  },
  {
    id: 'tencent-tokenhub-coding-plan',
    label: '腾讯云 TokenHub Coding Plan',
    baseUrl: 'https://api.lkeap.cloud.tencent.com/coding/anthropic',
    apiKeyPrefix: 'sk-',
    apiKeyUrl: 'https://console.cloud.tencent.com/tokenhub/',
    models: ['tc-code-latest', 'deepseek-v3.2'],
    notes: 'Coding Plan 专属端点。支持动态模型 tc-code-latest。',
  },
  {
    id: 'zhipu-glm',
    label: '智谱 AI GLM 系列 (Z.AI)',
    baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    apiKeyPrefix: '',
    apiKeyUrl: 'https://open.bigmodel.cn/',
    models: [
      'glm-5.2', 'glm-5.1', 'glm-5', 'glm-5-turbo',
      'glm-4.7', 'glm-4.7-flashx', 'glm-4.7-flash', 'glm-4.6',
      'glm-4.5-air', 'glm-4.5-airx', 'glm-4-long',
      'glm-4-flashx-250414', 'glm-4-flash-250414', 'glm-4.5-flash',
      'glm-5v-turbo', 'glm-4v-plus', 'glm-4.6v',
    ],
    notes: '智谱原生 Anthropic 兼容端点。Key 格式为 {id}.{secret}。GLM-5.1/GLM-5-Turbo/GLM-5 高阶模型按 2-3 倍系数消耗额度。',
  },
  {
    id: 'deepseek-official',
    label: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/anthropic',
    apiKeyPrefix: 'sk-',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    models: ['deepseek-v4-pro', 'deepseek-v4-flash'],
    notes: '原生支持 Anthropic API。DeepSeek-V4 于 2026-04-24 发布。旧别名 deepseek-chat/deepseek-reasoner 已于 2026-07-24 停用。reasoning_effort 参数支持 high/max。',
  },
  {
    id: 'moonshot-kimi',
    label: 'Moonshot 月之暗面 Kimi',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    apiKeyPrefix: 'sk-',
    apiKeyUrl: 'https://platform.moonshot.cn/console/api-keys',
    models: [
      'kimi-k3', 'kimi-k3-swarm-max', 'kimi-latest',
      'kimi-k2.7-code', 'kimi-k2.7-code-highspeed',
      'kimi-k2.6', 'kimi-k2.5', 'kimi-k2-thinking',
      'kimi-k2-0905-preview', 'kimi-k2-turbo-preview', 'kimi-thinking-preview',
      'moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k', 'moonshot-v1-auto',
      'moonshot-v1-8k-vision-preview', 'moonshot-v1-32k-vision-preview', 'moonshot-v1-128k-vision-preview',
    ],
    notes: 'Kimi K3 于 2026-07-16 发布 (2.8T, 1M 上下文, 原生视觉, 始终思考模式)。kimi-latest 别名指向 kimi-k3。',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    baseUrl: 'https://api.minimax.io/anthropic',
    apiKeyPrefix: '',
    apiKeyUrl: 'https://platform.minimaxi.com/',
    models: ['MiniMax-M3', 'minimax-m2.7', 'minimax-m2.5', 'abab6.5s-chat', 'character-glm'],
    notes: '原生 Anthropic 兼容端点。国内用户使用 minimaxi.com 域名 (https://api.minimaxi.com/anthropic)。',
  },
  {
    id: 'baidu-qianfan',
    label: '百度千帆 Coding Plan',
    baseUrl: 'https://qianfan.baidubce.com/anthropic/coding',
    apiKeyPrefix: '',
    apiKeyUrl: 'https://console.bce.baidu.com/qianfan/',
    models: ['qianfan-code-latest', 'ernie-4.0', 'ernie-3.5', 'ernie-speed', 'ernie-lite', 'ernie-tiny'],
    notes: '支持动态模型 qianfan-code-latest,可在控制台切换底层模型。',
  },
]

export const presets = PROVIDER_PRESETS
