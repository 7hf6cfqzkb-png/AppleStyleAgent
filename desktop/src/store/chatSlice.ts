import { create } from 'zustand'
import type { Message, ToolCall } from '../types'
import { useSessionStore } from './sessionSlice'
import { showToast } from '../components/Toast'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

interface AskUserPayload {
  question: string
  options: { label: string; description: string }[]
  multi_select: boolean
}

interface TokenStats {
  last_request: { input: number; output: number; cache_read: number; cache_write: number }
  session_total: { input: number; output: number; cache_read: number; cache_write: number }
  daily: { input: number; output: number }
  weekly: { input: number; output: number }
  monthly: { input: number; output: number }
  cache_hit_rate: number  // 0.0–1.0
}

interface ChatState {
  messages: Message[]
  messagesBySession: Record<string, Message[]>
  activeSessionId: string | null
  streaming: boolean
  streamingSessionId: string | null
  pendingToolCalls: Map<string, ToolCall>
  askUserData: AskUserPayload | null
  tokenStats: TokenStats | null
  tokenStatsBySession: Record<string, TokenStats>
  setTokenStats: (sessionId: string, stats: TokenStats) => void
  htmlFiles: { path: string; name: string }[]
  addHtmlFile: (f: { path: string; name: string }) => void
  clearHtmlFiles: () => void
  previewFiles: { path: string; name: string; sessionId: string }[]
  addPreviewFile: (f: { path: string; name: string; sessionId: string }) => void
  clearPreviewFiles: () => void
  addMessage: (msg: Message) => void
  addMessageToSession: (sessionId: string, msg: Message) => void
  mergeThinking: (text: string) => void
  mergeThinkingToSession: (sessionId: string, text: string) => void
  updateLastMessage: (text: string) => void
  setStreaming: (v: boolean) => void
  setStreamingSession: (sessionId: string | null) => void
  sessionRunning: Record<string, boolean>
  setSessionRunning: (sessionId: string, running: boolean) => void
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
  sessionRunning: {} as Record<string, boolean>,
  pendingToolCalls: new Map(),
  askUserData: null,
  tokenStats: null as TokenStats | null,
  tokenStatsBySession: {} as Record<string, TokenStats>,
  setTokenStats: (sessionId, tokenStats) => set((state) => ({
    tokenStats: state.activeSessionId === sessionId ? tokenStats : state.tokenStats,
    tokenStatsBySession: sessionId
      ? { ...state.tokenStatsBySession, [sessionId]: tokenStats }
      : state.tokenStatsBySession,
  })),
  htmlFiles: [],
  addHtmlFile: (f) =>
    set((state) => ({
      htmlFiles: state.htmlFiles.some((x) => x.path === f.path)
        ? state.htmlFiles
        : [...state.htmlFiles, f],
    })),
  clearHtmlFiles: () => set({ htmlFiles: [] }),
  previewFiles: [],
  addPreviewFile: (f) =>
    set((state) => ({
      previewFiles: state.previewFiles.some((x) => x.path === f.path && x.sessionId === f.sessionId)
        ? state.previewFiles
        : [...state.previewFiles, f],
    })),
  clearPreviewFiles: () =>
    set((state) => ({
      previewFiles: state.previewFiles.filter((f) => f.sessionId !== state.activeSessionId),
    })),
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
  setSessionRunning: (sessionId, running) =>
    set((state) => ({ sessionRunning: { ...state.sessionRunning, [sessionId]: running } })),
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
    // Check if this session is currently streaming (single-active heuristic)
    // or back-grounded but still running per the backend status frames.
    const isStreaming = (state.streamingSessionId === sessionId && state.streaming)
      || state.sessionRunning[sessionId] === true
    set({
      activeSessionId: sessionId,
      messages: sessionMsgs,
      streaming: isStreaming,
      pendingToolCalls: new Map(),
      // Restore token stats for this session (or null if never recorded)
      tokenStats: state.tokenStatsBySession[sessionId] || null,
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
      // Load token stats from backend if not yet cached
      if (!state.tokenStatsBySession[sessionId]) {
        fetch(`${API_BASE}/token-stats?session_id=${encodeURIComponent(sessionId)}`)
          .then((r) => r.json())
          .then((stats) => {
            get().setTokenStats(sessionId, stats as TokenStats)
          })
          .catch(() => {})
      }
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

      // Rebuild previewFiles from historical Write tool calls
      const recoveredFiles: { path: string; name: string; sessionId: string }[] = []
      for (const m of msgs) {
        if (m.type === 'tool_call' && m.tool === 'Write' && m.input) {
          const fp = (m.input as any).file_path as string | undefined
          if (fp) {
            recoveredFiles.push({ path: fp, name: fp.split(/[/\\]/).pop() || fp, sessionId })
          }
        }
      }

      const s = get()
      // Merge recovered files into existing previewFiles, dedup by path+sessionId
      const existing = s.previewFiles
      const merged = [...existing]
      for (const f of recoveredFiles) {
        if (!merged.some((x) => x.path === f.path && x.sessionId === f.sessionId)) {
          merged.push(f)
        }
      }

      useSessionStore.getState().setActive(sessionId)
      set({
        messagesBySession: { ...s.messagesBySession, [sessionId]: msgs },
        activeSessionId: sessionId,
        messages: msgs,
        streaming: false,
        pendingToolCalls: new Map(),
        previewFiles: merged,
        tokenStats: s.tokenStatsBySession[sessionId] || null,
      })
      // Load token stats from backend if not yet cached
      if (!s.tokenStatsBySession[sessionId]) {
        fetch(`${API_BASE}/token-stats?session_id=${encodeURIComponent(sessionId)}`)
          .then((r) => r.json())
          .then((stats) => { get().setTokenStats(sessionId, stats as TokenStats) })
          .catch(() => {})
      }
    } catch {
      // Session not found or fetch error — still switch but warn the user
      showToast('会话历史加载失败，请检查网络连接或重启插件', 'error')
      useSessionStore.getState().setActive(sessionId)
      get().switchSession(sessionId)
    }
  },
}))
