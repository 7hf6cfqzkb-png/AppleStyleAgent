import { useChatStore, useSessionStore } from '../store'
import MessageList from './MessageList'
import InputArea from './InputArea'
import TipsCarousel from './TipsCarousel'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'
import { FolderOpen } from 'lucide-react'

export default function ChatView() {
  const messages = useChatStore((s) => s.messages)
  const streaming = useChatStore((s) => s.streaming)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const sessionList = useSessionStore((s) => s.list)
  const shineRef = useGlassShine()
  const { breakpoint } = useLayout()

  const isNarrow = breakpoint === 'narrow'
  const chatWidth = isNarrow
    ? 'calc(100vw - 32px)'
    : `clamp(600px, 60vw, 80vw)`
  const chatHeight = isNarrow
    ? 'clamp(400px, 70vh, 90vh)'
    : 'clamp(500px, 78vh, 92vh)'

  // Workspace from the active session (set when creating a chat from a workspace item)
  const activeSession = sessionList.find((s) => s.id === activeSessionId)
  const sessionWorkspace = activeSession?.workspace
  const today = new Date().toISOString().slice(0, 10)
  const wsLabel = sessionWorkspace
    ? `${sessionWorkspace.replace(/\\/g, '/').replace(/\/$/, '')}/.AgentGrap/${today}-${activeSession?.title || 'Chat'}`
    : null

  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: 320,
    maxWidth: 3000,
    minHeight: 200,
    maxHeight: 3000,
    storageKey: `messages-v2-${breakpoint}`,
    defaultW: isNarrow ? 360 : 800,
    defaultH: isNarrow ? 420 : 600,
  })

  return (
    <main className="flex-1 flex flex-col items-center h-full min-w-0 relative">
      <div className="flex-1 flex items-center justify-center w-full">
        <div
          ref={controlsRef}
          className={`flex-shrink-0 layout-spring ${isNarrow ? 'chat-full' : ''}`}
          style={{ width: chatWidth, height: chatHeight }}
        >
          <div
            ref={shineRef}
            className="glass-card w-full h-full flex flex-col"
          >
            <div className="relative z-10 flex flex-col h-full overflow-hidden">
              {/* Workspace header — shows at top when a workspace is set */}
              {wsLabel && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 text-[10px] text-ios-text-secondary"
                     style={{ borderBottom: '0.5px solid rgba(128,128,128,0.12)' }}>
                  <FolderOpen size={11} strokeWidth={1.5} className="flex-shrink-0" />
                  <span className="truncate">{wsLabel}</span>
                </div>
              )}
              {messages.length === 0 ? (
                <div className="flex-1 flex items-center justify-center">
                  <div className="text-center">
                    <p className="text-ui-body text-ios-text-secondary">
                      Ask anything to get started.
                    </p>
                  </div>
                </div>
              ) : (
                <MessageList />
              )}
            </div>
          </div>
        </div>
      </div>
      <InputArea />
      <div className="flex-shrink-0 h-7 flex items-center justify-center">
        <TipsCarousel streaming={streaming} />
      </div>
    </main>
  )
}
