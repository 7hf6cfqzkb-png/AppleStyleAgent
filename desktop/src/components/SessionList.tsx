import { AnimatePresence } from 'framer-motion'
import { useSessionStore } from '../store'
import SessionItem from './SessionItem'

export default function SessionList() {
  const list = useSessionStore((s) => s.list)
  const activeId = useSessionStore((s) => s.activeId)

  if (list.length === 0) return null

  return (
    <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-0.5">
      <AnimatePresence initial={false}>
        {list.map((s) => (
          <SessionItem key={s.id} session={s} isActive={s.id === activeId} />
        ))}
      </AnimatePresence>
    </div>
  )
}
