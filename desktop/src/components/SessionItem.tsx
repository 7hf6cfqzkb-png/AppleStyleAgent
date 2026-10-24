import { useState, useCallback } from 'react'
import { MessageSquare, FolderOpen, Trash2 } from 'lucide-react'
import { motion } from 'framer-motion'
import type { Session } from '../types'
import { useSessionStore, useChatStore } from '../store'

interface Props {
  session: Session
  isActive: boolean
  compact?: boolean
}

export default function SessionItem({ session, isActive, compact }: Props) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(session.title)
  const { removeSession, renameSession } = useSessionStore()
  const openSession = useChatStore((s) => s.openSession)
  const isRunning = useChatStore((s) => s.sessionRunning[session.id] === true)

  const handleClick = useCallback(() => {
    openSession(session.id)
  }, [session.id, openSession])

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
    <motion.div
      initial={{ opacity: 0, scale: 0.92, y: -6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.90, y: -4 }}
      transition={{ type: 'spring', stiffness: 400, damping: 28, mass: 0.6 }}
      onClick={handleClick}
      className={`group flex items-center gap-1.5 px-2.5 py-1.5 ${compact ? '' : 'ml-3'} mr-5 rounded-[10px] cursor-pointer transition-all duration-150 glass-child-item ${
        isActive ? 'glass-item-active text-ios-text-primary' : 'text-ios-text-secondary'
      }`}
    >
      {session.workspace ? (
        <FolderOpen size={12} strokeWidth={1.5} className="shrink-0 text-ios-text-secondary" />
      ) : (
        <MessageSquare size={12} strokeWidth={1.5} className="shrink-0" />
      )}
      {editing ? (
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={handleSubmit}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit() }}
          className="flex-1 bg-transparent outline-none text-[11px] min-w-0"
          autoFocus
        />
      ) : (
        <span className="flex-1 truncate text-[11px]" onDoubleClick={handleDoubleClick}>
          {session.title}
        </span>
      )}
      {isRunning && (
        <span
          className="shrink-0 w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"
          title="该会话正在运行"
        />
      )}
      <button
        onClick={(e) => { e.stopPropagation(); removeSession(session.id) }}
        className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 hover:text-red-400"
      >
        <Trash2 size={11} strokeWidth={1.5} />
      </button>
    </motion.div>
  )
}
