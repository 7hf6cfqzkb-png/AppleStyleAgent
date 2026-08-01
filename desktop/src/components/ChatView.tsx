import { useChatStore } from '../store'
import MessageList from './MessageList'
import InputArea from './InputArea'

export default function ChatView() {
  const messages = useChatStore((s) => s.messages)

  return (
    <main className="flex-1 flex flex-col h-full bg-[#1C1C1E]">
      {messages.length === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <h2 className="text-2xl font-semibold text-ios-text-primary mb-2">Your Agent</h2>
            <p className="text-ui-body text-ios-text-secondary">Ask anything to get started.</p>
          </div>
        </div>
      ) : (
        <MessageList />
      )}
      <InputArea />
    </main>
  )
}
