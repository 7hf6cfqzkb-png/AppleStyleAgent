import NewChatButton from './NewChatButton'
import SessionList from './SessionList'
import SidebarFooter from './SidebarFooter'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'

interface Props {
  onOpenSettings: () => void
  overlayOpen?: boolean
}

export default function Sidebar({ onOpenSettings, overlayOpen }: Props) {
  const shineRef = useGlassShine()
  const { breakpoint, sidebarCompact, sidebarOverlay } = useLayout()
  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: breakpoint === 'narrow' ? 220 : sidebarCompact ? 56 : 180,
    maxWidth: 360,
    minHeight: 200,
    maxHeight: 700,
    storageKey: `sidebar-${breakpoint}`,
    defaultW: sidebarCompact ? 56 : 220,
    defaultH: 480,
  })

  // Narrow: overlay drawer
  if (sidebarOverlay) {
    return (
      <aside
        className={`sidebar-overlay-panel glass-card flex flex-col select-none ${overlayOpen ? 'open' : ''}`}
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
    )
  }

  // Medium: compact icon strip
  if (sidebarCompact) {
    return (
      <div
        ref={controlsRef}
        className="self-center ml-3 flex-shrink-0 z-30 layout-spring"
        style={{ width: '56px', height: 'clamp(300px, 55vh, 600px)' }}
      >
        <aside
          ref={shineRef}
          className="glass-card w-full h-full flex flex-col select-none sidebar-compact"
        >
          <div className="relative z-10 flex flex-col h-full overflow-hidden items-center py-3 gap-2">
            <button
              onClick={onOpenSettings}
              className="glass-item w-9 h-9 rounded-xl flex items-center justify-center text-ios-text-secondary hover:text-ios-text-primary"
              title="Settings"
            >
              <svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" strokeWidth="1.3">
                <circle cx="7.5" cy="7.5" r="2.5" />
                <path d="M7.5 1a1.5 1.5 0 0 1 1.5 1.5v.5a1 1 0 0 0 .8 1l.4.2a1 1 0 0 0 1.2-.2l.4-.4a1.5 1.5 0 0 1 2.1 2.1l-.4.4a1 1 0 0 0-.2 1.2l.2.4a1 1 0 0 0 1 .8h.5a1.5 1.5 0 0 1 0 3h-.5a1 1 0 0 0-1 .8l-.2.4a1 1 0 0 0 .2 1.2l.4.4a1.5 1.5 0 0 1-2.1 2.1l-.4-.4a1 1 0 0 0-1.2-.2l-.4.2a1 1 0 0 0-.8 1v.5a1.5 1.5 0 0 1-3 0v-.5a1 1 0 0 0-.8-1l-.4-.2a1 1 0 0 0-1.2.2l-.4.4a1.5 1.5 0 0 1-2.1-2.1l.4-.4a1 1 0 0 0 .2-1.2l-.2-.4a1 1 0 0 0-1-.8H1.5a1.5 1.5 0 0 1 0-3h.5a1 1 0 0 0 1-.8l.2-.4a1 1 0 0 0-.2-1.2l-.4-.4a1.5 1.5 0 0 1 2.1-2.1l.4.4a1 1 0 0 0 1.2.2l.4-.2a1 1 0 0 0 .8-1v-.5A1.5 1.5 0 0 1 7.5 1Z" />
              </svg>
            </button>
          </div>
        </aside>
      </div>
    )
  }

  // Wide: standard sidebar
  return (
    <div
      ref={controlsRef}
      className="self-center ml-4 flex-shrink-0 z-30 layout-spring"
      style={{ width: 'clamp(200px, 22vw, 280px)', height: 'clamp(360px, 60vh, 560px)' }}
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
