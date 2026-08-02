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
  apiKey?: string
  baseUrl?: string
}

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan'
export type ThemeVariant = 'landscape' | 'cyberpunk' | 'hongkong' | 'custom'

export interface ThemeOption {
  id: string
  category: ThemeVariant
  label: string
  imageUrl: string
  thumbnailUrl: string
}

export interface AppSettings {
  permissionMode: PermissionMode
  gitlabEnabled: boolean
  browserEnabled: boolean
  theme: 'light' | 'dark'
  themeId: string
  customBackgroundImage?: string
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
