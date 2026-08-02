import { useChatStore } from '../store'
import MessageList from './MessageList'
import InputArea from './InputArea'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'

export default function ChatView() {
  const messages = useChatStore((s) => s.messages)
  const shineRef = useGlassShine()
  const { breakpoint } = useLayout()

  const isNarrow = breakpoint === 'narrow'
  const chatWidth = isNarrow
    ? 'calc(100vw - 32px)'
    : `clamp(360px, 65vw, 760px)`
  const chatHeight = isNarrow
    ? 'clamp(280px, 50vh, 500px)'
    : 'clamp(300px, 55vh, 600px)'

  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: 320,
    maxWidth: 960,
    minHeight: 200,
    maxHeight: 900,
    storageKey: `messages-${breakpoint}`,
    defaultW: isNarrow ? 360 : 720,
    defaultH: isNarrow ? 360 : 460,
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
    </main>
  )
}
