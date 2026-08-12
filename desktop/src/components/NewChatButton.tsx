import { PenSquare } from 'lucide-react'
import { useSessionStore, useChatStore, useConfigStore } from '../store'

function getNextNum(list: { title: string }[]): number {
  let max = 0
  for (const s of list) {
    const m = s.title.match(/^New Chat \[(\d+)\]$/)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return max + 1
}

export default function NewChatButton({ compact = false }: { compact?: boolean }) {
  const list = useSessionStore((s) => s.list)
  const addSession = useSessionStore((s) => s.addSession)
  const setActive = useSessionStore((s) => s.setActive)
  const persistSession = useSessionStore((s) => s.persistSession)
  const switchSession = useChatStore((s) => s.switchSession)
  const profiles = useConfigStore((s) => s.profiles)
  const activeProfileId = useConfigStore((s) => s.activeProfileId)
  const activeProfile = profiles.find((p) => p.id === activeProfileId)
  const currentModel = activeProfile?.modelId || 'deepseek-v4-pro'

  const handleNew = () => {
    const num = getNextNum(list)
    const id = `sess_${Date.now().toString(36)}`
    const title = `New Chat [${num}]`
    const vsPath = (window as any).__vscodeWsPath?.()
    const projectRoot = useConfigStore.getState().projectRoot
    const defaultWs = vsPath || projectRoot || ''
    addSession({
      id,
      title,
      model: currentModel,
      workspace: defaultWs,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    setActive(id)
    switchSession(id)
    persistSession(id, title, currentModel, defaultWs)
  }

  if (compact) {
    return (
      <button
        onClick={handleNew}
        title="Create New Chat"
        className="w-9 h-9 rounded-xl flex items-center justify-center glass-item
                   text-ios-text-secondary hover:text-ios-text-primary transition-all"
      >
        <PenSquare size={15} strokeWidth={1.5} />
      </button>
    )
  }

  return (
    <button
      onClick={handleNew}
      className="flex items-center gap-2 w-full px-3 py-2.5 rounded-xl text-ui-body
                 glass-item text-ios-text-primary transition-all duration-150"
    >
      <PenSquare size={15} strokeWidth={1.5} />
      Create New Chat
    </button>
  )
}
