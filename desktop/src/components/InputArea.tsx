import { useState, useCallback, useEffect, useRef } from 'react'
import { ArrowUp, Brain, Zap, Mic, CircleStop } from 'lucide-react'
import { useChatStore, useConnectionStore, useConfigStore, useSessionStore } from '../store'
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

// These are hoisted outside the component so the WS callback never sees stale closures
function handleIncomingMessage(data: Record<string, unknown>) {
  const state = useChatStore.getState()
  const msg = data
  const msgSessionId = (msg.session_id as string) || state.streamingSessionId

  if (msg.type === 'done') {
    const finishedId = (msg.session_id as string) || state.streamingSessionId
    if (finishedId && state.activeSessionId === finishedId) {
      state.saveCurrentSession()
    }
    state.setStreaming(false)
    state.setStreamingSession(null)
    return
  }

  if (msg.type === 'ask_user') {
    const opts = msg.options as Array<{ label: string; description: string }> | undefined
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
    }
    if (msgSessionId) {
      state.addMessageToSession(msgSessionId, errorMsg)
    } else {
      state.addMessage(errorMsg)
    }
    showToast((msg.message as string) || 'Error', 'error')
    return
  }

  if (msg.type === 'thinking') {
    const thinkingText = (msg.text as string) || ''
    if (msgSessionId) {
      state.mergeThinkingToSession(msgSessionId, thinkingText)
    } else {
      state.mergeThinking(thinkingText)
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
  }

  if (msgSessionId) {
    state.addMessageToSession(msgSessionId, newMsg)
  } else {
    state.addMessage(newMsg)
  }
}

export default function InputArea() {
  const [value, setValue] = useState('')
  const streaming = useChatStore((s) => s.streaming)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const streamingSessionId = useChatStore((s) => s.streamingSessionId)
  const addMessage = useChatStore((s) => s.addMessageToSession)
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
  const sessionList = useSessionStore((s) => s.list)
  const addSession = useSessionStore((s) => s.addSession)
  const setActive = useSessionStore((s) => s.setActive)
  const persistSession = useSessionStore((s) => s.persistSession)

  const { send, status: wsStatus } = useWebSocket(WS_URL, handleIncomingMessage)
  const sendRef = useRef(send)
  sendRef.current = send
  const askUserData = useChatStore((s) => s.askUserData)
  const setAskUserData = useChatStore((s) => s.setAskUserData)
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
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: 320,
    maxWidth: 800,
    minHeight: 80,
    maxHeight: 400,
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

  const handleSubmit = useCallback(() => {
    const text = value.trim()
    // Block if any session is currently streaming
    if (!text || streaming || streamingSessionId) return

    // Auto-create session if none active, or if active session was deleted
    let sid = activeSessionId
    if (sid && !sessionList.some(s => s.id === sid)) {
      sid = null
    }
    if (!sid) {
      let max = 0
      for (const s of sessionList) {
        const m = s.title.match(/^New Chat \[(\d+)\]$/)
        if (m) max = Math.max(max, parseInt(m[1], 10))
      }
      const title = `New Chat [${max + 1}]`
      sid = `sess_${Date.now().toString(36)}`
      addSession({
        id: sid,
        title,
        model: currentModel,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      setActive(sid)
      switchSession(sid)
      persistSession(sid, title, currentModel)
    }

    addMessage(sid, {
      id: Date.now().toString() + Math.random().toString(36).slice(2),
      type: 'assistant',
      text,
      role: 'user',
      timestamp: new Date().toISOString(),
    })
    setValue('')
    // Reset STT accumulation buffer so the next utterance starts fresh —
    // the user is still recording (we don't stop the mic on send per their
    // preference), but the already-sent text shouldn't be prepended to
    // the next recognized sentence.
    sttResetBuffer()
    setStreaming(true)
    setStreamingSession(sid)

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
    })
    send({
      type: 'prompt',
      text,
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
    })
  }, [value, streaming, activeSessionId, addMessage, send, setStreaming, setStreamingSession, currentModel, currentBaseUrl, currentAuthToken, currentHaikuModel, currentSonnetModel, currentOpusModel, currentSubagentModel, currentMaxContextTokens, permissionMode, thinkingMode, sessionList, addSession, setActive, switchSession, persistSession, sttResetBuffer])

  const handleStop = useCallback(() => {
    send({ type: 'stop' })
    const sid = streamingSessionId || activeSessionId
    fetch(`${API_BASE}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sid || '' }),
    }).catch(() => {})
    setStreaming(false)
    setStreamingSession(null)
    // Dismiss any open AskUser modal so the UI doesn't appear stuck
    useChatStore.getState().setAskUserData(null)
  }, [send, setStreaming, setStreamingSession, activeSessionId, streamingSessionId])

  const handleAskUserAnswer = useCallback((selected: string[]) => {
    console.debug('[WS] send ask_user_response:', selected)
    sendRef.current({ type: 'ask_user_response', selected })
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
      <div className="relative z-10">
        {/* Connection banner */}
        {status === 'disconnected' && (
          <div className="text-ui-caption text-amber-400 mb-1.5 text-center">
            Reconnecting...
          </div>
        )}
        <div className="flex items-center gap-2 mb-2">
        <ModelSwitcher onOpenSettings={useConfigStore.getState().openSettings} />
        {/* Thinking mode toggle */}
        <button
          onClick={() => setThinkingMode(thinkingMode === 'fast' ? 'pro' : 'fast')}
          title={thinkingMode === 'pro' ? 'Pro Thinking' : 'Fast Thinking'}
          className={`px-1.5 py-0.5 rounded-lg text-[10px] font-medium transition-all flex items-center gap-0.5 glass-item ${
            thinkingMode === 'pro'
              ? '!bg-purple-400/25 text-purple-600'
              : 'text-ios-text-secondary'
          }`}
        >
          {thinkingMode === 'pro' ? <Brain size={10} strokeWidth={2} /> : <Zap size={10} strokeWidth={2} />}
          {thinkingMode === 'pro' ? 'PRO' : 'FAST'}
        </button>
        <div className="flex-1" />
        <ContextIndicator usedTokens={0} maxTokens={200000} />
      </div>
      <div className="flex items-end gap-2 px-2 py-0.5">
        <TextInput ref={textInputRef} value={value} onChange={setValue} onSubmit={handleSubmit} disabled={streaming} />
        <SkillSuggest value={value} onSelect={handleSkillSelect} anchorEl={textInputRef.current} />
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
        {streaming ? (
          <StopButton onClick={handleStop} />
        ) : (
          <button
            onClick={handleSubmit}
            disabled={!value.trim()}
            className="flex items-center justify-center w-8 h-8 rounded-full
                       glass-item text-ios-text-primary disabled:opacity-30 transition-all"
          >
            <ArrowUp size={16} strokeWidth={2} />
          </button>
        )}
      </div>
      </div>
      </div>
    </div>
    <AskUserModal key={askUserData?.question || 'no-data'} data={askUserData} onAnswer={handleAskUserAnswer} />
    </>
  )
}
