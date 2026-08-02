import { useChatStore } from '../store'
import MessageList from './MessageList'
import InputArea from './InputArea'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'

export default function ChatView() {
  const messages = useChatStore((s) => s.messages)
  const shineRef = useGlassShine()
  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: 320,
    maxWidth: 960,
    minHeight: 200,
    maxHeight: 900,
    storageKey: 'messages',
    defaultW: 720,
    defaultH: 460,
  })

  return (
    <main className="flex-1 flex flex-col items-center h-full min-w-0 relative">
      <div className="flex-1 flex items-center justify-center w-full">
        <div
          ref={controlsRef}
          className="flex-shrink-0"
          style={{ width: '720px', height: '460px' }}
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
