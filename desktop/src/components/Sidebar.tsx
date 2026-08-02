import NewChatButton from './NewChatButton'
import SessionList from './SessionList'
import SidebarFooter from './SidebarFooter'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'

interface Props {
  onOpenSettings: () => void
}

export default function Sidebar({ onOpenSettings }: Props) {
  const shineRef = useGlassShine()
  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: 180,
    maxWidth: 360,
    minHeight: 200,
    maxHeight: 700,
    storageKey: 'sidebar',
    defaultW: 220,
    defaultH: 480,
  })

  return (
    <div
      ref={controlsRef}
      className="self-center ml-4 flex-shrink-0 z-30"
      style={{ width: '220px', height: '480px' }}
    >
      <aside
        ref={shineRef}
        className="glass-card w-full h-full flex flex-col select-none"
      >
        <div className="relative z-10 flex flex-col h-full overflow-hidden">
          <div className="px-3 pt-4 pb-1">
            <NewChatButton />
          </div>
          <div className="flex-1 overflow-y-auto px-1">
            <SessionList />
          </div>
          <SidebarFooter onOpenSettings={onOpenSettings} />
        </div>
      </aside>
    </div>
  )
}
