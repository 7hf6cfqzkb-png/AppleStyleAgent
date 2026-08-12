import { AnimatePresence } from 'framer-motion'
import { useSessionStore, useConfigStore } from '../store'
import SessionItem from './SessionItem'

interface Props {
  sessionIds?: string[]
  compact?: boolean
}

export default function SessionList({ sessionIds, compact }: Props) {
  const list = useSessionStore((s) => s.list)
  const activeId = useSessionStore((s) => s.activeId)
  const workspaces = useConfigStore((s) => s.settings.workspaces)

  // Show in standalone area if workspace is empty OR not in the manually
  // created workspaces list (e.g. projectRoot / vscode folder = implicit).
  const filtered = sessionIds
    ? list.filter((s) => sessionIds.includes(s.id))
    : list.filter((s) => !s.workspace || !workspaces.includes(s.workspace))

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
