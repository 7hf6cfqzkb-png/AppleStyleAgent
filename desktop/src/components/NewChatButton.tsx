import { PenSquare } from 'lucide-react'
import { useSessionStore, useChatStore } from '../store'

export default function NewChatButton() {
  const addSession = useSessionStore((s) => s.addSession)
  const setActive = useSessionStore((s) => s.setActive)
  const switchSession = useChatStore((s) => s.switchSession)

  const handleNew = () => {
    const id = `sess_${Date.now().toString(36)}`
    addSession({
      id,
      title: 'Create New Chat',
      model: 'claude-fable-5',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    setActive(id)
    switchSession(id)
  }

  return (
    <button
      onClick={handleNew}
      className="flex items-center gap-2 w-full px-3 py-2 rounded-xl text-ui-body
                 glass-item text-ios-text-primary transition-all duration-150"
    >
      <PenSquare size={14} strokeWidth={1.5} />
      Create New Chat
    </button>
  )
}
