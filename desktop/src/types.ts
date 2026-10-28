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
  /**
   * Turn identity: the id of the user row that opened the turn.
   * `null`/absent for rows written before turn identity existed — those must
   * keep arrival order and are never reordered or backfilled.
   */
  turnId?: number | null
  /** Backend row sequence; only present on history read-back. */
  seq?: number
  /**
   * Reasoning arrives in many small chunks. They are appended here instead of
   * being concatenated into `text` on every frame (that was O(n²) per turn).
   * Render via `messageText()`.
   */
  chunks?: string[]
  /**
   * True reasoning length, in characters. Reasoning is written to the
   * database as ONE capped row per turn, so `chars` may exceed the text the
   * client actually holds (or received).
   */
  chars?: number
  /** Tail preview of the latest reasoning delta (≥ the last 200 chars). */
  preview?: string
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
  workspace?: string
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
  /** ANTHROPIC_AUTH_TOKEN — Bearer token (all listed providers use this) */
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
  authToken: string
  baseUrl: string
  haikuModel: string
  sonnetModel: string
  opusModel: string
  subagentModel: string
  maxContextTokens: string
}

export const EMPTY_PROFILE_FORM: ProfileFormData = {
  name: '', modelId: '', authToken: '', baseUrl: '',
  haikuModel: '', sonnetModel: '', opusModel: '', subagentModel: '',
  maxContextTokens: '',
}

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan'
export type ThinkingMode = 'fast' | 'pro' | 'promax' | 'auto'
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
  trace32Enabled: boolean
  theme: 'light' | 'dark'
  themeId: string
  customBackgroundImage?: string
  customBackgroundVideo?: string
  themeMode: ThemeMode
  slideshowInterval: number
  slideshowCategory: ThemeVariant
  favoriteIds: string[]
  glassAlpha: number
  workspaces: string[]
  maxBudgetUsd?: number
  maxTurns?: number
}

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export interface StreamPayload {
  type: string
  text?: string
  session_id?: string
  permission_mode?: string
  /** Turn identity echoed on every frame produced by a turn. */
  turn_id?: number | null
  client_msg_id?: string | null
  /** prompt_rejected */
  reason?: string | null
  prompt_text?: string | null
  /** reasoning_delta */
  chars?: number
  preview?: string
}
