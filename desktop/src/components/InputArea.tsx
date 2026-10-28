import { useState, useCallback, useEffect, useRef } from 'react'
import { ArrowUp, Brain, Zap, Mic, CircleStop, Paperclip, X, FileText, Sparkles, EyeOff, Wand2, Image } from 'lucide-react'
import { useChatStore, useConnectionStore, useConfigStore, useSessionStore } from '../store'
import type { Message } from '../types'
import { showToast } from './Toast'
import { useWebSocket } from '../hooks/useWebSocket'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'
import { useStt } from '../hooks/useStt'
import TextInput from './TextInput'
import StopButton from './StopButton'
import ModelSwitcher from './ModelSwitcher'
import SkillSuggest from './SkillSuggest'
import AskUserModal from './AskUserModal'
import ContextIndicator from './ContextIndicator'

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:8000/ws/chat'
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

// Session that owns the currently displayed ask_user question.  The ask_user
// frame now carries a session_id (backend P3 · 2.3) and the answer must carry
// it back (2.6) so the backend can route it to the waiting session's queue.
// Held module-level because the WS callback is hoisted (stale-closure guard).
let askUserSessionId: string | null = null

// These are hoisted outside the component so the WS callback never sees stale closures
function handleIncomingMessage(data: Record<string, unknown>) {
  const state = useChatStore.getState()
  const msg = data
  const msgSessionId = (msg.session_id as string) || state.streamingSessionId
  // Diagnostic: log every incoming frame's session_id to trace routing
  if (msg.type !== 'thinking' && msg.type !== 'reasoning_delta' && msg.type !== 'done') {
    console.debug('[WS route] type=%s msg.sid=%s fallback=%s → routed to=%s', msg.type, msg.session_id, state.streamingSessionId, msgSessionId)
  }

  // The prompt was accepted: the user row now exists and its id is the turn
  // id.  Only now may the user bubble be rendered — the previous optimistic
  // insert left rejected prompts on screen as if they had been sent.
  if (msg.type === 'prompt_accepted') {
    const sid = (msg.session_id as string) || ''
    const turnId = typeof msg.turn_id === 'number' ? msg.turn_id : null
    if (sid && turnId != null) {
      state.acceptPrompt(sid, turnId, msg.client_msg_id as string | undefined)
      state.setSessionRunning(sid, true)
    }
    return
  }

  // The prompt was refused (session busy / stopped).  Nothing was written to
  // the database; hand the draft back to the composer so the user can resend.
  if (msg.type === 'prompt_rejected' || msg.type === 'busy') {
    const sid = (msg.session_id as string) || state.activeSessionId
      || state.streamingSessionId || ''
    const reason = msg.type === 'busy' ? 'busy' : ((msg.reason as string) || 'busy')
    state.rejectPrompt(
      sid,
      (msg.client_msg_id as string) || null,
      (msg.prompt_text as string) || null,
      reason,
    )
    if (sid) state.setSessionRunning(sid, false)
    if (!state.streamingSessionId || state.streamingSessionId === sid) {
      state.setStreaming(false)
      state.setStreamingSession(null)
    }
    showToast(
      reason === 'busy'
        ? '该会话仍在生成，消息未发送，已恢复到输入框'
        : '消息未发送，已恢复到输入框',
      'info',
    )
    return
  }

  if (msg.type === 'done') {
    console.debug('[WS] received done session=%s active=%s streaming=%s', msg.session_id, state.activeSessionId, state.streamingSessionId)
    const finishedId = (msg.session_id as string) || state.streamingSessionId
    if (finishedId && state.activeSessionId === finishedId) {
      state.saveCurrentSession()
    }
    if (finishedId) state.setSessionRunning(finishedId, false)
    state.setStreaming(false)
    state.setStreamingSession(null)
    return
  }

  // Backend per-session running/idle heartbeat — lets the UI show which
  // back-grounded sessions are still working (and keep "thinking" on return).
  if (msg.type === 'status') {
    const sid = msg.session_id as string
    if (sid && typeof msg.running === 'boolean') {
      useChatStore.getState().setSessionRunning(sid, Boolean(msg.running))
    }
    return
  }

  // Backend summarized the first user message into a chat title — update
  // the sidebar entry live.
  if (msg.type === 'session_title') {
    const sid = msg.session_id as string
    const title = msg.title as string
    if (sid && title) {
      useSessionStore.getState().renameSession(sid, title)
    }
    return
  }

  // Token usage — updated after each stream turn.
  if (msg.type === 'token_usage') {
    const text = msg.text as string
    const msgSid = (msg.session_id as string) || ''
    if (text) {
      try {
        const stats = JSON.parse(text)
        useChatStore.getState().setTokenStats(msgSid, stats)
      } catch { /* ignore parse errors */ }
    }
    return
  }

  if (msg.type === 'ask_user') {
    const opts = msg.options as Array<{ label: string; description: string }> | undefined
    // Session gate (P3 · 2.5): a question belongs to exactly one session.
    // When the user is looking at a different conversation (background
    // session still streaming, or another window's session), popping the
    // modal would show the wrong thread's question and route the answer
    // into the wrong session.  An absent session_id (older backend) is
    // tolerated and degrades to the current session.
    const askSid = (msg.session_id as string) || ''
    const currentSid = state.activeSessionId || state.streamingSessionId || ''
    if (askSid && currentSid && askSid !== currentSid) {
      console.warn('[WS] ask_user for session %s ignored — current session is %s', askSid, currentSid)
      return
    }
    askUserSessionId = askSid || currentSid || null
    console.debug('[WS] ask_user received:', msg.question, 'options:', opts?.length)
    state.setAskUserData({
      question: (msg.question as string) || '',
      options: (msg.options as Array<{ label: string; description: string }>) || [],
      multi_select: Boolean(msg.multi_select),
    })
    return
  }

  if (msg.type === 'error') {
    state.setStreaming(false)
    state.setStreamingSession(null)
    const errorMsg = {
      id: Date.now().toString() + Math.random().toString(36).slice(2),
      type: 'error' as const,
      text: (msg.message as string) || 'Unknown error',
      message: (msg.message as string) || 'Unknown error',
      costUsd: msg.cost_usd as number | undefined,
      role: 'assistant' as const,
      timestamp: new Date().toISOString(),
      turnId: typeof msg.turn_id === 'number' ? msg.turn_id : null,
    }
    if (msgSessionId) {
      state.addMessageToSession(msgSessionId, errorMsg)
    } else {
      state.addMessage(errorMsg)
    }
    showToast((msg.message as string) || 'Error', 'error')
    return
  }

  // Coalesced reasoning.  The frame is either full text (client opted in) or
// just `chars` + `preview`; both land in the turn's trailing thinking block.
if (msg.type === 'reasoning_delta') {
    const sid = (msg.session_id as string) || state.streamingSessionId || ''
    const turnId = typeof msg.turn_id === 'number' ? msg.turn_id : null
    if (sid) {
      state.applyReasoningDelta(sid, {
        text: (msg.text as string) || undefined,
        chars: typeof msg.chars === 'number' ? msg.chars : undefined,
        preview: (msg.preview as string) || undefined,
      }, turnId)
    }
    return
  }

  if (msg.type === 'thinking') {
    const thinkingText = (msg.text as string) || ''
    const thinkingTurn = typeof msg.turn_id === 'number' ? msg.turn_id : null
    if (msgSessionId) {
      state.mergeThinkingToSession(msgSessionId, thinkingText, thinkingTurn)
    } else {
      state.mergeThinking(thinkingText, thinkingTurn)
    }
    return
  }

  const newMsg = {
    id: Date.now().toString() + Math.random().toString(36).slice(2),
    type: msg.type as string as 'thinking' | 'tool_call' | 'tool_result' | 'assistant',
    text: (msg.text as string) || '',
    tool: msg.tool as string | undefined,
    input: msg.input as Record<string, unknown> | undefined,
    output: msg.output as string | undefined,
    toolUseId: msg.tool_use_id as string | undefined,
    role: 'assistant' as const,
    timestamp: new Date().toISOString(),
    turnId: typeof msg.turn_id === 'number' ? msg.turn_id : null,
  }

  if (msgSessionId) {
    state.addMessageToSession(msgSessionId, newMsg)
  } else {
    state.addMessage(newMsg)
  }
  // Detect files written by the agent → show in preview sidebar
  if (msg.type === 'tool_call' && msg.tool === 'Write' && msg.input) {
    const fp = (msg.input as any).file_path as string | undefined
    if (fp) {
      const sid = (msg.session_id as string) || useChatStore.getState().activeSessionId
      useChatStore.getState().addPreviewFile({ path: fp, name: fp.split(/[/\\]/).pop() || fp, sessionId: sid || '' })
    }
  }
}

export default function InputArea() {
  const [value, setValue] = useState('')
  const [attachments, setAttachments] = useState<{ path: string; name: string }[]>([])
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  // History navigation: up/down arrow fills previous user messages.
  // Read through a ref instead of subscribing to `messages`: every reasoning
  // chunk replaces that array, and re-rendering the whole composer per chunk
  // made typing stutter mid-stream.
  const messagesRef = useRef<Message[]>(useChatStore.getState().messages)
  useEffect(
    () => useChatStore.subscribe((s) => { messagesRef.current = s.messages }),
    [],
  )
  const [historyIdx, setHistoryIdx] = useState(-1)
  const historyDraft = useRef('')
  const historyEntries = useCallback(
    () => messagesRef.current.filter((m) => m.role === 'user' && m.text),
    [],
  )
  const onUp = useCallback(() => {
    const userMessages = historyEntries()
    if (userMessages.length === 0) return
    const next = historyIdx === -1 ? userMessages.length - 1 : Math.max(0, historyIdx - 1)
    if (historyIdx === -1) historyDraft.current = value
    setHistoryIdx(next)
    setValue(userMessages[next].text || '')
  }, [historyEntries, historyIdx, value])
  const onDown = useCallback(() => {
    if (historyIdx === -1) return
    const userMessages = historyEntries()
    const next = historyIdx + 1
    if (next >= userMessages.length) {
      setHistoryIdx(-1)
      setValue(historyDraft.current)
    } else {
      setHistoryIdx(next)
      setValue(userMessages[next].text || '')
    }
  }, [historyEntries, historyIdx])

  const pickFiles = () => fileInputRef.current?.click()

  // Accept pasted/dropped images and upload them as attachments.
  // The backend will detect image types and embed them as base64 in
  // the prompt so vision-capable models can see them.
  const uploadImageFiles = async (files: FileList | File[]) => {
    const imageFiles = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpg|jpeg|gif|webp|bmp)$/i.test(f.name)
    )
    if (imageFiles.length === 0) return
    setUploading(true)
    try {
      for (const f of imageFiles) {
        const fd = new FormData()
        fd.append('file', f)
        const r = await fetch(`${API_BASE}/upload`, { method: 'POST', body: fd })
        if (!r.ok) throw new Error(`upload failed ${r.status}`)
        const d = (await r.json()) as { path: string; name: string }
        setAttachments((prev) => [...prev, { path: d.path, name: d.name }])
      }
    } catch (e) {
      console.error('[image upload] failed:', e)
      showToast('图片上传失败', 'error')
    } finally {
      setUploading(false)
    }
  }

  const onFilesPicked = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    try {
      for (const f of Array.from(files)) {
        const fd = new FormData()
        fd.append('file', f)
        const r = await fetch(`${API_BASE}/upload`, { method: 'POST', body: fd })
        if (!r.ok) throw new Error(`upload failed ${r.status}`)
        const d = (await r.json()) as { path: string; name: string }
        setAttachments((prev) => [...prev, { path: d.path, name: d.name }])
      }
    } catch (e) {
      console.error('[upload] failed:', e)
      showToast('文件上传失败', 'error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const removeAttachment = (path: string) =>
    setAttachments((prev) => prev.filter((a) => a.path !== path))

  // VSCode extension posts the active editor's file; offer it as a default
  // attachment (included by default, toggled off via the EyeOff button).
  const [activeFile, setActiveFile] = useState<string | null>(null)
  const [activeFileIncluded, setActiveFileIncluded] = useState(true)
  // Cursor line attachment — when the user clicks a line in the editor,
  // the extension sends that line's content as an optional attachment.
  const [activeLine, setActiveLine] = useState<{ path: string; line: number; text: string } | null>(null)
  const [activeLineIncluded, setActiveLineIncluded] = useState(true)
  useEffect(() => {
    // Track VSCode workspace root for default workspace selection.
    // Read from the URL query param first (embedded by the extension at
    // iframe load time) — this is synchronous and never races.  The
    // async postMessage 'workspaceRoot' updates it when folders change.
    const urlParams = new URLSearchParams(window.location.search)
    let vscodeWsPath: string | null = urlParams.get('wsRoot') || null
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; path?: string | null; line?: number; text?: string } | null
      if (!d) return
      if (d.type === 'activeFile') {
        setActiveFile((prev) => {
          if (prev !== (d.path ?? null)) setActiveFileIncluded(true)
          return d.path ?? null
        })
      }
      if (d.type === 'activeLine' && d.path && d.line != null && d.text != null) {
        setActiveLine((prev) => {
          if (prev?.line !== d.line || prev?.path !== d.path) setActiveLineIncluded(true)
          return { path: d.path!, line: d.line!, text: d.text! }
        })
      }
      if (d.type === 'workspaceRoot' && d.path) {
        vscodeWsPath = d.path
      }
    }
    window.addEventListener('message', onMsg)
    // Expose for getDefaultWorkspace: VSCode root path takes priority as default
    ;(window as any).__vscodeWsPath = () => vscodeWsPath
    return () => {
      window.removeEventListener('message', onMsg)
      delete (window as any).__vscodeWsPath
    }
  }, [])
  const streaming = useChatStore((s) => s.streaming)
  const tokenStats = useChatStore((s) => s.tokenStats)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const streamingSessionId = useChatStore((s) => s.streamingSessionId)
  const registerPendingPrompt = useChatStore((s) => s.registerPendingPrompt)
  const rejectedPrompt = useChatStore((s) => s.rejectedPrompt)
  const clearRejectedPrompt = useChatStore((s) => s.clearRejectedPrompt)
  const switchSession = useChatStore((s) => s.switchSession)
  const setStreaming = useChatStore((s) => s.setStreaming)
  const setStreamingSession = useChatStore((s) => s.setStreamingSession)
  const saveCurrentSession = useChatStore((s) => s.saveCurrentSession)
  const status = useConnectionStore((s) => s.status)
  const setStatus = useConnectionStore((s) => s.setStatus)
  const profiles = useConfigStore((s) => s.profiles)
  const activeProfileId = useConfigStore((s) => s.activeProfileId)
  const setActiveProfile = useConfigStore((s) => s.setActiveProfile)
  const permissionMode = useConfigStore((s) => s.settings.permissionMode)
  const thinkingMode = useConfigStore((s) => s.settings.thinkingMode)
  const browserEnabled = useConfigStore((s) => s.settings.browserEnabled)
  const gitlabEnabled = useConfigStore((s) => s.settings.gitlabEnabled)
  const trace32Enabled = useConfigStore((s) => s.settings.trace32Enabled ?? false)
  const setThinkingMode = useConfigStore((s) => s.setThinkingMode)
  const activeProfile = profiles.find((p) => p.id === activeProfileId)
  const currentModel = activeProfile?.modelId || 'deepseek-v4-pro'
  const currentBaseUrl = activeProfile?.baseUrl
  const currentAuthToken = activeProfile?.authToken
  const currentHaikuModel = activeProfile?.haikuModel
  const currentSonnetModel = activeProfile?.sonnetModel
  const currentOpusModel = activeProfile?.opusModel
  const currentSubagentModel = activeProfile?.subagentModel
  const currentMaxContextTokens = activeProfile?.maxContextTokens
  const textInputRef = useRef<HTMLTextAreaElement>(null)
  const addSession = useSessionStore((s) => s.addSession)
  const setActive = useSessionStore((s) => s.setActive)
  const persistSession = useSessionStore((s) => s.persistSession)

  const { send, status: wsStatus } = useWebSocket(WS_URL, handleIncomingMessage)
  const sendRef = useRef(send)
  sendRef.current = send
  const askUserData = useChatStore((s) => s.askUserData)
  const setAskUserData = useChatStore((s) => s.setAskUserData)

  // A rejected prompt was never persisted and its bubble was never rendered.
  // Put the draft back where the user can resend it — without clobbering text
  // they may have typed while the rejection was in flight.
  useEffect(() => {
    if (!rejectedPrompt) return
    const { prompt } = rejectedPrompt
    setValue((cur) => (cur.trim() ? `${prompt.text}\n${cur}` : prompt.text))
    if (prompt.attachments.length > 0) {
      setAttachments((cur) => {
        const merged = [...cur]
        for (const a of prompt.attachments) {
          if (!merged.some((x) => x.path === a.path)) merged.push(a)
        }
        return merged
      })
    }
    setHistoryIdx(-1)
    clearRejectedPrompt()
  }, [rejectedPrompt, clearRejectedPrompt])
  const shineRef = useGlassShine()
  const { recording: sttRecording, partialText: sttText, error: sttError, start: sttStart, stop: sttStop, resetBuffer: sttResetBuffer } = useStt()
  // Live-paint STT partial/final into the input box so the user sees
  // transcription in real time and can edit before sending.
  useEffect(() => {
    if (sttText) setValue(sttText)
  }, [sttText, setValue])
  // Focus the input after recording stops so the user can edit + send.
  useEffect(() => {
    if (!sttRecording && sttText) {
      textInputRef.current?.focus()
    }
  }, [sttRecording, sttText])
  const { breakpoint } = useLayout()
  const isNarrow = breakpoint === 'narrow'
  const inputWidth = isNarrow
    ? 'calc(100vw - 32px)'
    : `clamp(340px, 55vw, 640px)`

  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right'],
    minWidth: 320,
    maxWidth: 800,
    storageKey: `input-${breakpoint}`,
    defaultW: isNarrow ? 360 : 576,
  })

  // Auto-save messages periodically
  const saveTimerRef = useRef<ReturnType<typeof setInterval>>()
  useEffect(() => {
    saveTimerRef.current = setInterval(() => {
      saveCurrentSession()
    }, 3000)
    return () => clearInterval(saveTimerRef.current)
  }, [saveCurrentSession])

  // Sync WebSocket connection status to the connection store
  useEffect(() => {
    setStatus(wsStatus)
  }, [wsStatus, setStatus])

  // On reconnect, restore the current session
  const prevWsStatus = useRef(wsStatus)
  useEffect(() => {
    if (prevWsStatus.current !== 'connected' && wsStatus === 'connected') {
      const sid = useChatStore.getState().activeSessionId
      if (sid) {
        useChatStore.getState().openSession(sid)
        showToast('连接已恢复，会话已同步', 'info')
      }
    }
    prevWsStatus.current = wsStatus
  }, [wsStatus])

  const handleSubmit = useCallback(() => {
    const text = value.trim()
    const hasActiveAttach = Boolean(activeFile && activeFileIncluded)
    const hasActiveLine = Boolean(activeLine && activeLineIncluded)
    // Allow sending attachments (incl. the VSCode active file) even
    // without text; otherwise require text.
    if (!text && attachments.length === 0 && !hasActiveAttach && !hasActiveLine) return

    // Don't silently drop messages when the WebSocket isn't ready —
    // tell the user so they can retry instead of wondering why nothing
    // happened.
    if (useConnectionStore.getState().status !== 'connected') {
      showToast('连接未就绪，请稍后再试', 'error')
      return
    }

    // Sending while *another* session is streaming is fine — turn state is
    // per session. Clear the stale single-active streaming lock so the UI
    // never looks stuck. Sending while *this* session is streaming is judged
    // by the backend and answered with `prompt_rejected` (nothing is queued).
    if (streamingSessionId && streamingSessionId !== useChatStore.getState().activeSessionId) {
      useChatStore.getState().setStreaming(false)
      useChatStore.getState().setStreamingSession(null)
    }

    // Append uploaded file paths so the agent can open them (its Read
    // tool handles text-based formats; binaries get the path for reference).
    // The VSCode active-editor file is included by default unless hidden.
    const activeAttach = activeFile && activeFileIncluded ? activeFile : null
    const allPaths = [
      ...attachments.map((a) => a.path),
      ...(activeAttach ? [activeAttach] : []),
    ]
    const attachNote = allPaths.length
      ? `\n\n[Attached files]\n${allPaths.join('\n')}`
      : ''
    const lineNote = activeLine && activeLineIncluded
      ? `\n\n[Active line from ${activeLine.path}:${activeLine.line}]\n${activeLine.text}`
      : ''
    const sentText = text + attachNote + lineNote

    // Auto-create session if none active, or if active session was deleted
    let sid = useChatStore.getState().activeSessionId
    if (sid && !useSessionStore.getState().list.some(s => s.id === sid)) {
      sid = null
    }
    if (!sid) {
      let max = 0
      for (const s of useSessionStore.getState().list) {
        const m = s.title.match(/^New Chat \[(\d+)\]$/)
        if (m) max = Math.max(max, parseInt(m[1], 10))
      }
      const title = `New Chat [${max + 1}]`
      sid = `sess_${Date.now().toString(36)}`
      // Default workspace: VSCode → VSCode root; standalone → install dir (projectRoot)
      const vsPath = (window as any).__vscodeWsPath?.()
      const projectRoot = useConfigStore.getState().projectRoot
      const defaultWs = vsPath || projectRoot || ''
      addSession({
        id: sid,
        title,
        model: currentModel,
        workspace: defaultWs,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      setActive(sid)
      switchSession(sid)
      persistSession(sid, title, currentModel, defaultWs)
    }

    // Do NOT render the bubble yet: the user row is written by the backend
    // (its id becomes the turn id) and acknowledged with `prompt_accepted`.
    // Rendering optimistically is what left *rejected* prompts on screen as
    // if they had been sent.  The draft is kept so a rejection can restore it.
    const clientMsgId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    registerPendingPrompt(sid, {
      clientMsgId,
      text,
      sentText,
      attachments: [...attachments],
      timestamp: new Date().toISOString(),
    })
    setValue('')
    setHistoryIdx(-1)
    setAttachments([])
    // Reset STT accumulation buffer so the next utterance starts fresh —
    // the user is still recording (we don't stop the mic on send per their
    // preference), but the already-sent text shouldn't be prepended to
    // the next recognized sentence.
    sttResetBuffer()

    // Pass permission mode via REST config
    fetch(`${API_BASE}/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permission_mode: permissionMode, thinking_mode: thinkingMode }),
    }).catch(() => {})
    console.log('[WS send]', {
      model: currentModel,
      base_url: currentBaseUrl,
      auth_token: currentAuthToken ? '***' + currentAuthToken.slice(-4) : undefined,
      haiku_model: currentHaikuModel,
      sonnet_model: currentSonnetModel,
      opus_model: currentOpusModel,
      subagent_model: currentSubagentModel,
      max_context_tokens: currentMaxContextTokens,
      session_id: sid,
      permission_mode: permissionMode,
      thinking_mode: thinkingMode,
      browser_enabled: browserEnabled,
      gitlab_enabled: gitlabEnabled,
      trace32_enabled: trace32Enabled,
      workspace: useSessionStore.getState().list.find((s) => s.id === sid)?.workspace || '',
    })
    send({
      type: 'prompt',
      text: sentText,
      client_msg_id: clientMsgId,
      model: currentModel,
      session_id: sid,
      base_url: currentBaseUrl,
      auth_token: currentAuthToken,
      haiku_model: currentHaikuModel,
      sonnet_model: currentSonnetModel,
      opus_model: currentOpusModel,
      subagent_model: currentSubagentModel,
      max_context_tokens: currentMaxContextTokens,
      permission_mode: permissionMode,
      thinking_mode: thinkingMode,
      browser_enabled: browserEnabled,
      gitlab_enabled: gitlabEnabled,
      trace32_enabled: trace32Enabled,
      workspace: useSessionStore.getState().list.find((s) => s.id === sid)?.workspace || '',
      image_paths: attachments.filter((a) => /\.(png|jpg|jpeg|gif|webp|bmp)$/i.test(a.name)).map((a) => a.path),
    })
    // Set streaming state AFTER send — if send dropped the message
    // (WebSocket not OPEN), the state won't be locked and the user
    // can retry.  The useWebSocket hook logs readyState for diagnosis.
    if (!streaming) setStreaming(true)
    setStreamingSession(sid)
  }, [value, attachments, activeFile, activeFileIncluded, activeLine, activeLineIncluded, streaming, registerPendingPrompt, send, setStreaming, setStreamingSession, currentModel, currentBaseUrl, currentAuthToken, currentHaikuModel, currentSonnetModel, currentOpusModel, currentSubagentModel, currentMaxContextTokens, permissionMode, thinkingMode, browserEnabled, gitlabEnabled, trace32Enabled, addSession, setActive, switchSession, persistSession, sttResetBuffer])

  const handleStop = useCallback(() => {
    // P5 · 2.7: ONE channel only. This used to fire a WS `stop` *and* a
    // duplicate REST stop request, each resolving its own target — the
    // backend's WS branch stopped "this connection's last active session"
    // while the REST call carried `streamingSessionId || activeSessionId`.
    // With parallel sessions the two could name *different* sessions, so one
    // click either stopped the wrong session or stopped two (defect S-6).
    // The WS frame is now the sole
    // path, and it carries the session_id explicitly (P5 · 2.5).
    const sid = streamingSessionId || activeSessionId
    send({ type: 'stop', session_id: sid || '' })
    setStreaming(false)
    setStreamingSession(null)
    // Dismiss any open AskUser modal so the UI doesn't appear stuck
    useChatStore.getState().setAskUserData(null)
    askUserSessionId = null
  }, [send, setStreaming, setStreamingSession, activeSessionId, streamingSessionId])

  const handleAskUserAnswer = useCallback((selected: string[]) => {
    console.debug('[WS] send ask_user_response:', selected, 'session:', askUserSessionId)
    // Carry the session_id back (P3 · 2.6) so the backend routes the answer
    // to the queue of the session that asked.  Without it the backend can
    // only fall back to the last-active session, which is wrong whenever the
    // question came from a background session.
    sendRef.current({ type: 'ask_user_response', selected, session_id: askUserSessionId })
    askUserSessionId = null
    setAskUserData(null)
  }, [setAskUserData])

  const handleSkillSelect = useCallback(
    (skillName: string, tier: 'flash' | 'pro') => {
      // Replace the trigger + partial text with the full skill name + space
      const newValue = value.replace(/(?:^|\s)([/$])\S*$/, skillName + ' ')
      setValue(newValue)
      // Auto-switch model tier
      const targetProfile = profiles.find(
        (p) => p.id.startsWith('__env_') && (tier === 'pro' ? p.modelId.includes('pro') : p.modelId.includes('flash')),
      )
      if (targetProfile && targetProfile.id !== activeProfileId) {
        setActiveProfile(targetProfile.id)
      }
      textInputRef.current?.focus()
    },
    [value, profiles, activeProfileId, setActiveProfile],
  )

  return (
    <>
    <div ref={controlsRef} className={`flex-shrink-0 mx-auto mb-[clamp(16px,3vh,40px)] layout-spring ${isNarrow ? 'input-full' : ''}`} style={{ width: inputWidth }}>
      <div ref={shineRef} className="glass-card glass-input-bar px-4 py-2.5 w-full h-full">
      <div
        className="relative z-10"
        onPaste={(e) => {
          const files = e.clipboardData?.files
          if (files && files.length > 0) {
            const hasImages = Array.from(files).some(f => f.type.startsWith('image/'))
            if (hasImages) {
              e.preventDefault()
              void uploadImageFiles(files)
            } else {
              e.preventDefault()
              void onFilesPicked(files)
            }
          }
        }}
        onDragOver={(e) => { e.preventDefault() }}
        onDrop={(e) => {
          e.preventDefault()
          const files = e.dataTransfer?.files
          if (files && files.length > 0) {
            const hasImages = Array.from(files).some(f => f.type.startsWith('image/'))
            if (hasImages) {
              void uploadImageFiles(files)
            } else {
              void onFilesPicked(files)
            }
          }
        }}
      >
        {/* Connection banner */}
        {status === 'disconnected' && (
          <div className="text-ui-caption text-amber-400 mb-1.5 text-center">
            Reconnecting...
          </div>
        )}
        <div className="flex items-center gap-2 mb-2">
        <ModelSwitcher onOpenSettings={useConfigStore.getState().openSettings} />
        {/* Thinking mode toggle — tiers map to model tiers:
            fast→haiku, pro→sonnet, promax→opus, auto→auto-pick by
            task complexity (backend registry / ws auto_select_model). */}
        {(() => {
          const NEXT: Record<string, 'fast' | 'pro' | 'promax' | 'auto'> = {
            fast: 'pro',
            pro: 'promax',
            promax: 'auto',
            auto: 'fast',
          }
          const META = {
            fast: { icon: <Zap size={10} strokeWidth={2} />, label: 'FAST', cls: 'text-ios-text-secondary', title: 'Fast Thinking (haiku)' },
            pro: { icon: <Brain size={10} strokeWidth={2} />, label: 'PRO', cls: '!bg-purple-400/25 text-purple-600', title: 'Pro Thinking (sonnet)' },
            promax: { icon: <Sparkles size={10} strokeWidth={2} />, label: 'PROMAX', cls: '!bg-amber-400/25 text-amber-600', title: 'ProMax Thinking (opus)' },
            auto: { icon: <Wand2 size={10} strokeWidth={2} />, label: 'AUTO', cls: '!bg-emerald-400/25 text-emerald-600', title: 'Auto — pick model by task complexity' },
          } as const
          const m = META[thinkingMode as 'fast' | 'pro' | 'promax' | 'auto'] ?? META.fast
          return (
            <button
              onClick={() => setThinkingMode(NEXT[thinkingMode] ?? 'fast')}
              title={m.title}
              className={`px-1.5 py-0.5 rounded-lg text-[10px] font-medium transition-all flex items-center gap-0.5 glass-item ${m.cls}`}
            >
              {m.icon}
              {m.label}
            </button>
          )
        })()}
        <div className="flex-1" />
        <ContextIndicator tokenStats={tokenStats} />
      </div>
      {/* Attached files chips */}
      {(attachments.length > 0 || uploading || activeFile || activeLine) && (
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5">
          {/* VSCode active-editor file — default attachment, hide via EyeOff */}
          {activeFile && (
            <span
              className={`flex items-center gap-1 px-2 py-1 rounded-lg glass-item text-[11px] ${
                activeFileIncluded ? 'text-ios-text-primary' : 'text-ios-text-secondary opacity-60'
              }`}
              title={activeFile}
            >
              <FileText size={11} strokeWidth={1.5} className="text-ios-text-secondary" />
              <span className="max-w-[140px] truncate">{activeFile.split(/[\\/]/).pop()}</span>
              <button
                onClick={() => setActiveFileIncluded((v) => !v)}
                className="text-ios-text-secondary hover:text-ios-text-primary transition-colors"
                title={activeFileIncluded ? '不作为附件发送' : '作为附件发送'}
              >
                <EyeOff size={11} strokeWidth={2} className={activeFileIncluded ? '' : 'text-red-400'} />
              </button>
            </span>
          )}
          {/* Cursor line — the line the user clicked in the editor */}
          {activeLine && (
            <span
              className={`flex items-center gap-1 px-2 py-1 rounded-lg glass-item text-[11px] ${
                activeLineIncluded ? 'text-ios-text-primary' : 'text-ios-text-secondary opacity-60'
              }`}
              title={`${activeLine.path}:${activeLine.line}\n${activeLine.text}`}
            >
              <FileText size={11} strokeWidth={1.5} className="text-ios-text-secondary" />
              <span className="max-w-[100px] truncate">{activeLine.path.split(/[\\/]/).pop()}:{activeLine.line}</span>
              <span className="text-ios-text-secondary truncate max-w-[100px]">{activeLine.text.slice(0, 40)}</span>
              <button
                onClick={() => setActiveLineIncluded((v) => !v)}
                className="text-ios-text-secondary hover:text-ios-text-primary transition-colors"
                title={activeLineIncluded ? '不作为附件发送' : '作为附件发送'}
              >
                <EyeOff size={11} strokeWidth={2} className={activeLineIncluded ? '' : 'text-red-400'} />
              </button>
            </span>
          )}
          {attachments.map((a) => {
            const isImage = /\.(png|jpg|jpeg|gif|webp|bmp)$/i.test(a.name)
            return (
              <span
                key={a.path}
                className="flex items-center gap-1 px-2 py-1 rounded-lg glass-item text-[11px] text-ios-text-primary"
              >
                {isImage ? (
                  <Image size={11} strokeWidth={1.5} className="text-ios-text-secondary" />
                ) : (
                  <FileText size={11} strokeWidth={1.5} className="text-ios-text-secondary" />
                )}
                <span className="max-w-[140px] truncate">{a.name}</span>
                <button
                  onClick={() => removeAttachment(a.path)}
                  className="text-ios-text-secondary hover:text-red-500 transition-colors"
                  title="移除"
                >
                  <X size={11} strokeWidth={2} />
                </button>
              </span>
            )
          })}
          {uploading && <span className="text-[11px] text-ios-text-secondary">上传中…</span>}
        </div>
      )}

      <div className="flex items-end gap-2 px-2 py-0.5">
        <TextInput ref={textInputRef} value={value} onChange={setValue} onSubmit={handleSubmit} disabled={false} onUp={onUp} onDown={onDown} />
        <SkillSuggest value={value} onSelect={handleSkillSelect} anchorEl={textInputRef.current} />
        {/* Attach any file */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => onFilesPicked(e.target.files)}
        />
        {/* Image upload — accept images from clipboard paste, drag-drop, or click */}
        <input
          ref={imageInputRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => uploadImageFiles(e.target.files!)}
        />
        <button
          onClick={pickFiles}
          disabled={streaming || uploading}
          title="上传文件"
          className="flex items-center justify-center w-8 h-8 rounded-full glass-item text-ios-text-primary transition-all disabled:opacity-30"
        >
          <Paperclip size={14} strokeWidth={2} />
        </button>
        <button
          onClick={() => imageInputRef.current?.click()}
          disabled={streaming || uploading}
          title="上传图片"
          className="flex items-center justify-center w-8 h-8 rounded-full glass-item text-ios-text-primary transition-all disabled:opacity-30"
        >
          <Image size={14} strokeWidth={2} />
        </button>
        <button
          onClick={() => (sttRecording ? sttStop() : sttStart())}
          disabled={streaming}
          title={sttRecording ? '停止录音' : '语音输入'}
          className={`flex items-center justify-center w-8 h-8 rounded-full glass-item transition-all disabled:opacity-30 ${
            sttRecording ? 'text-red-500' : 'text-ios-text-primary'
          }`}
        >
          {sttRecording ? <CircleStop size={14} strokeWidth={2} /> : <Mic size={14} strokeWidth={2} />}
        </button>
        {sttError && (
          <span className="text-[10px] text-red-500/80 self-center max-w-[40%] truncate">{sttError}</span>
        )}
        {streaming && (
          <StopButton onClick={handleStop} />
        )}
        <button
          onClick={handleSubmit}
          disabled={!value.trim()}
          className="flex items-center justify-center w-8 h-8 rounded-full
                     glass-item text-ios-text-primary disabled:opacity-30 transition-all"
        >
          <ArrowUp size={16} strokeWidth={2} />
        </button>
      </div>
      </div>
      </div>
    </div>
    <AskUserModal key={askUserData?.question || 'no-data'} data={askUserData} onAnswer={handleAskUserAnswer} />
    </>
  )
}
