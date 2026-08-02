import { useState, useCallback } from 'react'
import { MessageSquare, Trash2 } from 'lucide-react'
import type { Session } from '../types'
import { useSessionStore, useChatStore } from '../store'

interface Props {
  session: Session
  isActive: boolean
}

export default function SessionItem({ session, isActive }: Props) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(session.title)
  const { setActive, removeSession, renameSession } = useSessionStore()
  const switchSession = useChatStore((s) => s.switchSession)

  const handleClick = useCallback(() => {
    setActive(session.id)
    switchSession(session.id)
  }, [session.id, setActive, switchSession])

  const handleDoubleClick = useCallback(() => {
    setEditing(true)
  }, [])

  const handleSubmit = useCallback(() => {
    const t = title.trim() || session.title
    renameSession(session.id, t)
    setTitle(t)
    setEditing(false)
  }, [title, session.id, session.title, renameSession])

  return (
    <div
      onClick={handleClick}
      className={`group flex items-center gap-2 px-3 py-2 rounded-xl cursor-pointer transition-all duration-150 glass-item ${
        isActive ? 'glass-item-active text-ios-text-primary' : 'text-ios-text-secondary'
      }`}
    >
      <MessageSquare size={14} strokeWidth={1.5} className="shrink-0" />
      {editing ? (
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={handleSubmit}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit() }}
          className="flex-1 bg-transparent outline-none text-ui-caption min-w-0"
          autoFocus
        />
      ) : (
        <span className="flex-1 truncate text-ui-caption" onDoubleClick={handleDoubleClick}>
          {session.title}
        </span>
      )}
      <button
        onClick={(e) => { e.stopPropagation(); removeSession(session.id) }}
        className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:text-red-400"
      >
        <Trash2 size={12} strokeWidth={1.5} />
      </button>
    </div>
  )
}
