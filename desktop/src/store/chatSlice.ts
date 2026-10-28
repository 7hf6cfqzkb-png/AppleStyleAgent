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

/**
 * A prompt that has been sent but not yet acknowledged by the backend.
 *
 * The user bubble is only rendered on `prompt_accepted` (which carries the
 * turn_id): rendering it optimistically meant a *rejected* prompt stayed on
 * screen as if it had been sent, and a reload could not tell it apart from a
 * real message.  The draft is kept here so `prompt_rejected` can restore it.
 */
export interface PendingPrompt {
  clientMsgId: string
  /** What the user typed (attachments stripped) — restored on rejection. */
  text: string
  /** What actually went over the wire, attachment notes included. */
  sentText: string
  attachments: { path: string; name: string }[]
  timestamp: string
}

let localIdSeq = 0
function nextLocalId(prefix: string): string {
  localIdSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${localIdSeq}`
}

/**
 * Insert a message at the end of its turn's block instead of blindly at the
 * end of the array.  Frames for an older turn can arrive after a newer turn
 * was accepted; appending would put them *below* the new question.
 */
function insertByTurn(msgs: Message[], msg: Message): Message[] {
  if (msg.turnId == null) return [...msgs, msg]
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].turnId === msg.turnId) {
      const next = msgs.slice()
      next.splice(i + 1, 0, msg)
      return next
    }
  }
  return [...msgs, msg]
}

/**
 * Index of the last message belonging to `turnId`.  Turns are contiguous, so
 * the first message of a *different* turn ends the search.
 * With `turnId == null` (legacy rows) the caller's last message is the tail.
 */
function findTurnTail(msgs: Message[], turnId: number | null): number {
  if (turnId == null) return msgs.length - 1
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].turnId === turnId) return i
    if (msgs[i].turnId != null) return -1
  }
  return -1
}

/**
 * Place a message inside its turn even when that turn is no longer the last
 * one (a late frame for an older turn).  `findTurnTail` returns -1 in that
 * case — appending there would drop the frame below a newer question.
 */
function appendToTurn(
  msgs: Message[], msg: Message, turnId: number | null,
): Message[] {
  if (turnId == null) return [...msgs, msg]
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].turnId === turnId) {
      const next = msgs.slice()
      next.splice(i + 1, 0, msg)
      return next
    }
  }
  return [...msgs, msg]
}

/**
 * Append a reasoning chunk to the turn's trailing thinking message.
 *
 * Chunks are kept as an array; joining happens at render time.  Concatenating
 * into `text` on every frame was O(n²) over a long turn and is what made the
 * UI crawl late in a conversation.
 */
function mergeThinkingInto(
  msgs: Message[], text: string, turnId: number | null,
): Message[] {
  const tail = findTurnTail(msgs, turnId)
  const last = tail >= 0 ? msgs[tail] : undefined
  if (last && last.type === 'thinking' && last.role === 'assistant') {
    const chunks = last.chunks ? [...last.chunks, text] : [last.text || '', text]
    const next = msgs.slice()
    // `text` is intentionally not grown: `messageText()` joins the chunks.
    next[tail] = { ...last, chunks, text: undefined }
    return next
  }
  const fresh: Message = {
    id: nextLocalId(`thinking-${turnId ?? 'legacy'}`),
    type: 'thinking',
    text,
    role: 'assistant',
    timestamp: new Date().toISOString(),
    turnId,
  }
  if (tail < 0) return appendToTurn(msgs, fresh, turnId)
  const next = msgs.slice()
  next.splice(tail + 1, 0, fresh)
  return next
}

/**
 * One coalesced reasoning frame.  `text` is only present when the client
 * opted into full reasoning; otherwise the frame is `chars` + `preview`.
 */
export interface ReasoningDelta {
  text?: string
  chars?: number
  preview?: string
}

/**
 * Merge a reasoning delta into the turn's trailing thinking message.
 *
 * Meta-only deltas (the default) update the length/preview in place without
 * ever growing an array — the reasoning itself stays on the server.  Text
 * deltas append to `chunks`, which is joined only at render time.
 */
function mergeReasoningInto(
  msgs: Message[], delta: ReasoningDelta, turnId: number | null,
): Message[] {
  const tail = findTurnTail(msgs, turnId)
  const last = tail >= 0 ? msgs[tail] : undefined
  if (last && last.type === 'thinking' && last.role === 'assistant') {
    const chunks = delta.text
      ? (last.chunks ? [...last.chunks, delta.text] : [last.text || '', delta.text])
      : last.chunks
    const next = msgs.slice()
    next[tail] = {
      ...last,
      chunks,
      // Chunks are the single source of truth for reasoning text; once a
      // text delta lands, `text` stays undefined so nothing joins twice.
      // A meta-only delta must not discard text already held (history row).
      text: delta.text ? undefined : last.text,
      chars: delta.chars ?? last.chars,
      preview: delta.text ? last.preview : (delta.preview ?? last.preview),
    }
    return next
  }
  const fresh: Message = {
    id: nextLocalId(`thinking-${turnId ?? 'legacy'}`),
    type: 'thinking',
    text: delta.text,
    chars: delta.chars,
    preview: delta.preview,
    role: 'assistant',
    timestamp: new Date().toISOString(),
    turnId,
  }
  if (tail < 0) return appendToTurn(msgs, fresh, turnId)
  const next = msgs.slice()
  next.splice(tail + 1, 0, fresh)
  return next
}

interface ChatState {
  messages: Message[]
  messagesBySession: Record<string, Message[]>
  activeSessionId: string | null
  streaming: boolean
  streamingSessionId: string | null
  pendingToolCalls: Map<string, ToolCall>
  /** One in-flight prompt per session, keyed by session id. */
  pendingPrompts: Record<string, PendingPrompt>
  /** Set by `prompt_rejected`; the composer consumes and clears it. */
  rejectedPrompt: { sessionId: string; prompt: PendingPrompt; reason: string } | null
  registerPendingPrompt: (sessionId: string, prompt: PendingPrompt) => void
  acceptPrompt: (sessionId: string, turnId: number, clientMsgId?: string | null) => boolean
  rejectPrompt: (
    sessionId: string,
    clientMsgId?: string | null,
    promptText?: string | null,
    reason?: string | null,
  ) => void
  clearRejectedPrompt: () => void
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
  mergeThinking: (text: string, turnId?: number | null) => void
  mergeThinkingToSession: (sessionId: string, text: string, turnId?: number | null) => void
  /** Coalesced reasoning frame (default: length + preview only). */
  applyReasoningDelta: (
    sessionId: string, delta: ReasoningDelta, turnId?: number | null,
  ) => void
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
  pendingPrompts: {} as Record<string, PendingPrompt>,
  rejectedPrompt: null,
  registerPendingPrompt: (sessionId, prompt) =>
    set((state) => ({
      pendingPrompts: { ...state.pendingPrompts, [sessionId]: prompt },
    })),
  acceptPrompt: (sessionId, turnId, clientMsgId) => {
    const state = get()
    const pending = state.pendingPrompts[sessionId]
    if (!pending) return false
    if (clientMsgId && pending.clientMsgId !== clientMsgId) return false

    const userMsg: Message = {
      id: `turn-${turnId}`,
      type: 'assistant', // user bubbles have always been stored under this type
      text: pending.sentText,
      role: 'user',
      timestamp: pending.timestamp,
      turnId,
    }
    const sessionMsgs = insertByTurn(state.messagesBySession[sessionId] || [], userMsg)
    const nextPending = { ...state.pendingPrompts }
    delete nextPending[sessionId]
    set({
      pendingPrompts: nextPending,
      messagesBySession: { ...state.messagesBySession, [sessionId]: sessionMsgs },
      ...(state.activeSessionId === sessionId ? { messages: sessionMsgs } : {}),
    })
    return true
  },
  rejectPrompt: (sessionId, clientMsgId, promptText, reason) => {
    const state = get()
    const pending = state.pendingPrompts[sessionId]
    // Tolerate a missing pending entry (e.g. a second window's prompt): fall
    // back to whatever text the backend echoed back.
    const prompt: PendingPrompt =
      pending && (!clientMsgId || pending.clientMsgId === clientMsgId)
        ? pending
        : {
            clientMsgId: clientMsgId || '',
            text: promptText || '',
            sentText: promptText || '',
            attachments: [],
            timestamp: new Date().toISOString(),
          }
    const nextPending = { ...state.pendingPrompts }
    delete nextPending[sessionId]
    set({
      pendingPrompts: nextPending,
      rejectedPrompt: { sessionId, prompt, reason: reason || 'busy' },
    })
  },
  clearRejectedPrompt: () => set({ rejectedPrompt: null }),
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
    const sessionMsgs = insertByTurn(state.messagesBySession[sessionId] || [], msg)
    set({
      messagesBySession: { ...state.messagesBySession, [sessionId]: sessionMsgs },
      // If this session is currently active, update messages too
      ...(state.activeSessionId === sessionId ? { messages: sessionMsgs } : {}),
    })
  },
  mergeThinking: (text, turnId = null) =>
    set((state) => ({ messages: mergeThinkingInto(state.messages, text, turnId) })),
  mergeThinkingToSession: (sessionId, text, turnId = null) => {
    const state = get()
    const sessionMsgs = mergeThinkingInto(
      state.messagesBySession[sessionId] || [], text, turnId ?? null,
    )
    set({
      messagesBySession: { ...state.messagesBySession, [sessionId]: sessionMsgs },
      ...(state.activeSessionId === sessionId ? { messages: sessionMsgs } : {}),
    })
  },
  applyReasoningDelta: (sessionId, delta, turnId = null) => {
    const state = get()
    const sessionMsgs = mergeReasoningInto(
      state.messagesBySession[sessionId] || [], delta, turnId ?? null,
    )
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
        let chars: number | undefined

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
            // Aggregated reasoning rows carry the true length; the stored
            // text may be capped well below it.
            chars = typeof parsed.chars === 'number' ? parsed.chars : undefined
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
          chars,
          // The backend already orders by (turn_id, seq) with legacy NULL
          // rows first; carry both so the list can re-order live inserts
          // without guessing.
          turnId: (m.turn_id as number | null | undefined) ?? null,
          seq: m.seq as number | undefined,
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
