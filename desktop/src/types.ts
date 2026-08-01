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

export interface AppSettings {
  anthropicApiKey?: string
  anthropicBaseUrl?: string
  maxBudgetUsd?: number
  maxTurns?: number
  gitlabEnabled: boolean
  browserEnabled: boolean
}

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export interface StreamPayload {
  type: string
  text?: string
  session_id?: string
}
