import { useState, useCallback, useEffect } from 'react'
import { ArrowUp } from 'lucide-react'
import { useChatStore, useConnectionStore } from '../store'
import { showToast } from './Toast'
import { useWebSocket } from '../hooks/useWebSocket'
import TextInput from './TextInput'
import StopButton from './StopButton'
import ModelSwitcher from './ModelSwitcher'
import ContextIndicator from './ContextIndicator'

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:8000/ws/chat'

export default function InputArea() {
  const [value, setValue] = useState('')
  const streaming = useChatStore((s) => s.streaming)
  const addMessage = useChatStore((s) => s.addMessage)
  const setStreaming = useChatStore((s) => s.setStreaming)
  const status = useConnectionStore((s) => s.status)

  const { send, lastMessage } = useWebSocket(WS_URL)

  // Process incoming WebSocket messages into chat state
  useEffect(() => {
    if (!lastMessage) return
    const msg = lastMessage as Record<string, unknown>

    if (msg.type === 'done') {
      setStreaming(false)
      return
    }

    if (msg.type === 'error') {
      setStreaming(false)
      addMessage({
        id: Date.now().toString() + Math.random().toString(36).slice(2),
        type: 'error',
        text: (msg.message as string) || 'Unknown error',
        message: (msg.message as string) || 'Unknown error',
        costUsd: msg.cost_usd as number | undefined,
        role: 'assistant',
        timestamp: new Date().toISOString(),
      })
      showToast((msg.message as string) || 'Error', 'error')
      return
    }

    addMessage({
      id: Date.now().toString() + Math.random().toString(36).slice(2),
      type: msg.type as string as 'thinking' | 'tool_call' | 'tool_result' | 'assistant',
      text: (msg.text as string) || '',
      tool: msg.tool as string | undefined,
      input: msg.input as Record<string, unknown> | undefined,
      output: msg.output as string | undefined,
      toolUseId: msg.tool_use_id as string | undefined,
      role: 'assistant',
      timestamp: new Date().toISOString(),
    })
  }, [lastMessage, addMessage, setStreaming])

  const handleSubmit = useCallback(() => {
    const text = value.trim()
    if (!text || streaming) return

    addMessage({
      id: Date.now().toString() + Math.random().toString(36).slice(2),
      type: 'assistant',
      text,
      role: 'user',
      timestamp: new Date().toISOString(),
    })
    setValue('')
    setStreaming(true)

    send({ type: 'prompt', text })
  }, [value, streaming, addMessage, send, setStreaming])

  const handleStop = useCallback(() => {
    send({ type: 'stop' })
    setStreaming(false)
  }, [send, setStreaming])

  return (
    <div className="border-t border-ios-border px-4 py-3">
      {/* Connection banner */}
      {status === 'disconnected' && (
        <div className="text-ui-caption text-amber-400 mb-2 text-center">
          Reconnecting...
        </div>
      )}
      <div className="flex items-center gap-2 mb-2">
        <ModelSwitcher />
        <div className="flex-1" />
        <ContextIndicator usedTokens={0} maxTokens={200000} />
      </div>
      <div className="flex items-end gap-2 glass-bubble px-3 py-1">
        <TextInput value={value} onChange={setValue} onSubmit={handleSubmit} disabled={streaming} />
        {streaming ? (
          <StopButton onClick={handleStop} />
        ) : (
          <button
            onClick={handleSubmit}
            disabled={!value.trim()}
            className="flex items-center justify-center w-8 h-8 rounded-full
                       bg-white/90 text-black disabled:opacity-30 transition-opacity"
          >
            <ArrowUp size={16} strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  )
}
