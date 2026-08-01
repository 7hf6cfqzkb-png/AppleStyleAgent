import { PenSquare } from 'lucide-react'
import { useSessionStore, useChatStore } from '../store'

export default function NewChatButton() {
  const addSession = useSessionStore((s) => s.addSession)
  const setActive = useSessionStore((s) => s.setActive)
  const clearMessages = useChatStore((s) => s.clearMessages)

  const handleNew = () => {
    clearMessages()
    const id = `sess_${Date.now().toString(36)}`
    addSession({
      id,
      title: 'New Chat',
      model: 'claude-fable-5',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    setActive(id)
  }

  return (
    <button
      onClick={handleNew}
      className="flex items-center gap-2 w-full px-3 py-2 rounded-lg text-ui-body
                 bg-white/8 hover:bg-white/12 text-ios-text-primary transition-colors"
    >
      <PenSquare size={14} strokeWidth={1.5} />
      New Chat
    </button>
  )
}
