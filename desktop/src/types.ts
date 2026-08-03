export interface Message {
  id: string
  type: 'thinking' | 'tool_call' | 'tool_result' | 'assistant' | 'error'
  text?: string
  tool?: string
  input?: Record<string, unknown>
  output?: string
  toolUseId?: string
  sessionId?: string
  message?: string
  costUsd?: number
  role: 'user' | 'assistant'
  timestamp: string
}

export interface ToolCall {
  id: string
  tool: string
  input: Record<string, unknown>
  status: 'pending' | 'running' | 'success' | 'error'
  output?: string
}

export interface Session {
  id: string
  title: string
  model: string
  createdAt: string
  updatedAt: string
}

export interface Model {
  id: string
  name: string
  available: boolean
}

export interface ModelProfile {
  id: string
  name: string
  modelId: string
  /** ANTHROPIC_API_KEY — for endpoints using the x-api-key header */
  apiKey?: string
  /** ANTHROPIC_AUTH_TOKEN — for endpoints using a Bearer token (e.g. Aliyun Bailian) */
  authToken?: string
  /** ANTHROPIC_BASE_URL */
  baseUrl?: string
  /** ANTHROPIC_DEFAULT_HAIKU_MODEL */
  haikuModel?: string
  /** ANTHROPIC_DEFAULT_SONNET_MODEL */
  sonnetModel?: string
  /** ANTHROPIC_DEFAULT_OPUS_MODEL */
  opusModel?: string
  /** CLAUDE_CODE_SUBAGENT_MODEL */
  subagentModel?: string
  /** CLAUDE_CODE_MAX_CONTEXT_TOKENS */
  maxContextTokens?: number
}

/** Shape of the inline add/edit profile form (all string inputs). */
export interface ProfileFormData {
  name: string
  modelId: string
  apiKey: string
  authToken: string
  baseUrl: string
  haikuModel: string
  sonnetModel: string
  opusModel: string
  subagentModel: string
  maxContextTokens: string
}

export const EMPTY_PROFILE_FORM: ProfileFormData = {
  name: '', modelId: '', apiKey: '', authToken: '', baseUrl: '',
  haikuModel: '', sonnetModel: '', opusModel: '', subagentModel: '',
  maxContextTokens: '',
}

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan'
export type ThinkingMode = 'fast' | 'pro'
export type ThemeVariant = 'landscape' | 'cyberpunk' | 'hongkong' | 'video' | 'custom'
export type ThemeType = 'image' | 'video'
export type ThemeMode = 'static' | 'slideshow'

export interface ThemeOption {
  id: string
  category: ThemeVariant
  label: string
  themeType: ThemeType
  src: string
  thumbnailUrl: string
}

export interface DiscoveredTheme {
  id: string
  src: string
  thumbnailUrl: string
  author: string
  label: string
  addedAt: number
}

export interface AppSettings {
  permissionMode: PermissionMode
  thinkingMode: ThinkingMode
  gitlabEnabled: boolean
  browserEnabled: boolean
  theme: 'light' | 'dark'
  themeId: string
  customBackgroundImage?: string
  customBackgroundVideo?: string
  themeMode: ThemeMode
  slideshowInterval: number
  slideshowCategory: ThemeVariant
  favoriteIds: string[]
  glassAlpha: number
  maxBudgetUsd?: number
  maxTurns?: number
}

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export interface StreamPayload {
  type: string
  text?: string
  session_id?: string
  permission_mode?: string
}
