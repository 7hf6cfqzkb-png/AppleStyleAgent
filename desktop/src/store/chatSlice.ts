import { create } from 'zustand'
import type { Message, ToolCall } from '../types'
import { useSessionStore } from './sessionSlice'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

interface AskUserPayload {
  question: string
  options: { label: string; description: string }[]
  multi_select: boolean
}

interface ChatState {
  messages: Message[]
  messagesBySession: Record<string, Message[]>
  activeSessionId: string | null
  streaming: boolean
  streamingSessionId: string | null
  pendingToolCalls: Map<string, ToolCall>
  askUserData: AskUserPayload | null
  tokenUsed: number
  tokenMax: number
  setTokenUsage: (used: number, max: number) => void
  addMessage: (msg: Message) => void
  addMessageToSession: (sessionId: string, msg: Message) => void
  mergeThinking: (text: string) => void
  mergeThinkingToSession: (sessionId: string, text: string) => void
  updateLastMessage: (text: string) => void
  setStreaming: (v: boolean) => void
  setStreamingSession: (sessionId: string | null) => void
  clearMessages: () => void
  loadMessages: (msgs: Message[]) => void
  switchSession: (sessionId: string) => void
  saveCurrentSession: () => void
  setAskUserData: (data: AskUserPayload | null) => void
  openSession: (sessionId: string) => Promise<void>
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  messagesBySession: {},
  activeSessionId: null,
  streaming: false,
  streamingSessionId: null,
  pendingToolCalls: new Map(),
  askUserData: null,
  tokenUsed: 0,
  tokenMax: 200000,
  setTokenUsage: (used, max) => set({ tokenUsed: used, tokenMax: max }),
  addMessage: (msg) =>
    set((state) => ({ messages: [...state.messages, msg] })),
  addMessageToSession: (sessionId, msg) => {
    const state = get()
    const sessionMsgs = state.messagesBySession[sessionId] || []
    const updated = [...sessionMsgs, msg]
    set({
      messagesBySession: { ...state.messagesBySession, [sessionId]: updated },
      // If this session is currently active, update messages too
      ...(state.activeSessionId === sessionId ? { messages: updated } : {}),
    })
  },
  mergeThinking: (text) =>
    set((state) => {
      const msgs = [...state.messages]
      const last = msgs[msgs.length - 1]
      if (last && last.type === 'thinking' && last.role === 'assistant') {
        msgs[msgs.length - 1] = { ...last, text: (last.text || '') + text }
      } else {
        msgs.push({
          id: Date.now().toString() + Math.random().toString(36).slice(2),
          type: 'thinking',
          text,
          role: 'assistant',
          timestamp: new Date().toISOString(),
        })
      }
      return { messages: msgs }
    }),
  mergeThinkingToSession: (sessionId, text) => {
    const state = get()
    const sessionMsgs = [...(state.messagesBySession[sessionId] || [])]
    const last = sessionMsgs[sessionMsgs.length - 1]
    if (last && last.type === 'thinking' && last.role === 'assistant') {
      sessionMsgs[sessionMsgs.length - 1] = { ...last, text: (last.text || '') + text }
    } else {
      sessionMsgs.push({
        id: Date.now().toString() + Math.random().toString(36).slice(2),
        type: 'thinking',
        text,
        role: 'assistant',
        timestamp: new Date().toISOString(),
      })
    }
    set({
      messagesBySession: { ...state.messagesBySession, [sessionId]: sessionMsgs },
      ...(state.activeSessionId === sessionId ? { messages: sessionMsgs } : {}),
    })
  },
  updateLastMessage: (text) =>
    set((state) => {
      const msgs = [...state.messages]
      const last = msgs[msgs.length - 1]
      if (last && last.role === 'assistant') {
        msgs[msgs.length - 1] = { ...last, text: (last.text || '') + text }
      }
      return { messages: msgs }
    }),
  setStreaming: (streaming) => set({ streaming }),
  setStreamingSession: (sessionId) => set({ streamingSessionId: sessionId }),
  clearMessages: () => set({ messages: [], pendingToolCalls: new Map() }),
  loadMessages: (msgs) => set({ messages: msgs }),

  // Per-session message storage
  switchSession: (sessionId) => {
    const state = get()
    // Save current messages to their session
    if (state.activeSessionId && state.messages.length > 0) {
      state.messagesBySession[state.activeSessionId] = [...state.messages]
    }
    // Load messages for the new session (or empty)
    const sessionMsgs = state.messagesBySession[sessionId] || []
    // Check if this session is currently streaming
    const isStreaming = state.streamingSessionId === sessionId && state.streaming
    set({
      activeSessionId: sessionId,
      messages: sessionMsgs,
      streaming: isStreaming,
      pendingToolCalls: new Map(),
    })
  },

  saveCurrentSession: () => {
    const state = get()
    if (state.activeSessionId && state.messages.length > 0) {
      set({
        messagesBySession: {
          ...state.messagesBySession,
          [state.activeSessionId]: [...state.messages],
        },
      })
    }
  },

  setAskUserData: (askUserData) => set({ askUserData }),

  openSession: async (sessionId) => {
    const state = get()
    // Already cached — just switch
    if (state.messagesBySession[sessionId]) {
      useSessionStore.getState().setActive(sessionId)
      state.switchSession(sessionId)
      return
    }
    // Fetch from backend
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}`)
      if (!res.ok) throw new Error('Not found')
      const data = await res.json()
      const msgs: Message[] = (data.messages || []).map((m: Record<string, unknown>) => {
        const rawContent = (m.content as string) || ''
        let text = rawContent
        let tool: string | undefined
        let input: Record<string, unknown> | undefined
        let output: string | undefined
        let costUsd: number | undefined
        let toolUseId: string | undefined

        // The backend stores tool_call / tool_result / assistant / thinking
        // messages as JSON-encoded strings in the `content` column
        // (see ws.py _drain_stream: json.dumps(ui_msg.model_dump())). Parse
        // them back into structured fields. User messages stay raw text.
        //
        // The DB schema's messages.type CHECK constraint allows
        // ('text','thinking','tool_call','tool_result','error') — there is
        // no 'assistant' type. The backend saves assistant text messages
        // with type='text' (ws.py: `db_type = "text" if ui_msg.type == "assistant" else ui_msg.type`).
        // The frontend Message union uses 'assistant', so normalize:
        //   role='assistant' + db_type='text'  →  Message.type='assistant'
        const role = m.role as 'user' | 'assistant'
        const rawType = m.type as string
        let msgType: Message['type']
        if (rawType === 'text' && role === 'assistant') {
          msgType = 'assistant'
        } else if (rawType === 'text' || rawType === 'thinking' || rawType === 'tool_call' || rawType === 'tool_result' || rawType === 'error') {
          msgType = rawType as Message['type']
        } else {
          msgType = 'assistant' // unknown types default to assistant text
        }

        if (
          msgType === 'tool_call' ||
          msgType === 'tool_result' ||
          msgType === 'assistant' ||
          msgType === 'thinking'
        ) {
          try {
            const parsed = JSON.parse(rawContent) as Record<string, unknown>
            text = (parsed.text as string) || ''
            tool = parsed.tool as string | undefined
            input = parsed.input as Record<string, unknown> | undefined
            output = parsed.output as string | undefined
            costUsd = parsed.cost_usd as number | undefined
            toolUseId = parsed.tool_use_id as string | undefined
          } catch {
            // Not JSON — fall back to raw content
          }
        }

        return {
          id: String(m.id),
          type: msgType,
          text,
          tool,
          input,
          output,
          toolUseId,
          role,
          timestamp: (m.created_at as string) || new Date().toISOString(),
          costUsd,
        }
      })

      const s = get()
      useSessionStore.getState().setActive(sessionId)
      set({
        messagesBySession: { ...s.messagesBySession, [sessionId]: msgs },
        activeSessionId: sessionId,
        messages: msgs,
        streaming: false,
        pendingToolCalls: new Map(),
      })
    } catch {
      // Session not found or fetch error — still switch (empty)
      useSessionStore.getState().setActive(sessionId)
      get().switchSession(sessionId)
    }
  },
}))
