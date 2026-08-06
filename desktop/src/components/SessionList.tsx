import { AnimatePresence } from 'framer-motion'
import { useSessionStore } from '../store'
import SessionItem from './SessionItem'

interface Props {
  sessionIds?: string[]
  compact?: boolean
}

export default function SessionList({ sessionIds, compact }: Props) {
  const list = useSessionStore((s) => s.list)
  const activeId = useSessionStore((s) => s.activeId)

  // Filter to independent (no workspace) sessions unless explicit IDs given
  const filtered = sessionIds
    ? list.filter((s) => sessionIds.includes(s.id))
    : list.filter((s) => !s.workspace)

  if (filtered.length === 0) return null

  return (
    <div className="py-2 space-y-0.5">
      <AnimatePresence initial={false}>
        {filtered.map((s) => (
          <SessionItem key={s.id} session={s} isActive={s.id === activeId} compact={compact} />
        ))}
      </AnimatePresence>
    </div>
  )
}
