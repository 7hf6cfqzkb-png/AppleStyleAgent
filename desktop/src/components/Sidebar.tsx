import { useState } from 'react'
import { motion } from 'framer-motion'
import { MessageSquare } from 'lucide-react'
import NewChatButton from './NewChatButton'
import SessionList from './SessionList'
import SidebarFooter from './SidebarFooter'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'
import { useSessionStore } from '../store/sessionSlice'
import { useChatStore } from '../store/chatSlice'

interface Props {
  onOpenSettings: () => void
  overlayOpen?: boolean
}

const GEAR_PATH =
  'M7.5 1a1.5 1.5 0 0 1 1.5 1.5v.5a1 1 0 0 0 .8 1l.4.2a1 1 0 0 0 1.2-.2l.4-.4a1.5 1.5 0 0 1 2.1 2.1l-.4.4a1 1 0 0 0-.2 1.2l.2.4a1 1 0 0 0 1 .8h.5a1.5 1.5 0 0 1 0 3h-.5a1 1 0 0 0-1 .8l-.2.4a1 1 0 0 0 .2 1.2l.4.4a1.5 1.5 0 0 1-2.1 2.1l-.4-.4a1 1 0 0 0-1.2-.2l-.4.2a1 1 0 0 0-.8 1v.5a1.5 1.5 0 0 1-3 0v-.5a1 1 0 0 0-.8-1l-.4-.2a1 1 0 0 0-1.2.2l-.4.4a1.5 1.5 0 0 1-2.1-2.1l.4-.4a1 1 0 0 0 .2-1.2l-.2-.4a1 1 0 0 0-1-.8H1.5a1.5 1.5 0 0 1 0-3h.5a1 1 0 0 0 1-.8l.2-.4a1 1 0 0 0-.2-1.2l-.4-.4a1.5 1.5 0 0 1 2.1-2.1l.4.4a1 1 0 0 0 1.2.2l.4-.2a1 1 0 0 0 .8-1v-.5A1.5 1.5 0 0 1 7.5 1Z'

function GearIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" strokeWidth="1.3">
      <circle cx="7.5" cy="7.5" r="2.5" />
      <path d={GEAR_PATH} />
    </svg>
  )
}

export default function Sidebar({ onOpenSettings, overlayOpen }: Props) {
  const shineRef = useGlassShine()
  const { breakpoint, sidebarCompact, sidebarOverlay } = useLayout()
  const [compactHover, setCompactHover] = useState(false)
  const sessions = useSessionStore((s) => s.list)
  const activeId = useSessionStore((s) => s.activeId)
  const setActive = useSessionStore((s) => s.setActive)
  const switchSession = useChatStore((s) => s.switchSession)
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

  // Medium: compact icon strip that expands on hover. Every control stays
  // visible as an icon (New Chat, each session, Settings); hovering the
  // strip springs it open to the full list so titles are readable.
  if (sidebarCompact) {
    return (
      <div
        ref={controlsRef}
        className="self-center ml-3 flex-shrink-0 z-30 layout-spring"
        style={{ height: 'clamp(300px, 55vh, 600px)' }}
      >
        <motion.aside
          ref={shineRef}
          initial={false}
          animate={{ width: compactHover ? 220 : 56 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          onMouseEnter={() => setCompactHover(true)}
          onMouseLeave={() => setCompactHover(false)}
          className="glass-card h-full flex flex-col select-none overflow-hidden"
        >
          {compactHover ? (
            <div className="relative z-10 flex flex-col h-full overflow-hidden">
              <div className="px-3 pt-4 pb-1">
                <NewChatButton />
              </div>
              <div className="flex-1 overflow-y-auto px-1">
                <SessionList />
              </div>
              <SidebarFooter onOpenSettings={onOpenSettings} />
            </div>
          ) : (
            <div className="relative z-10 flex flex-col h-full items-center py-3 gap-2">
              <NewChatButton compact />
              <div className="w-6 h-px bg-ios-border/60 my-0.5" />
              <div className="flex-1 flex flex-col items-center gap-1 overflow-y-auto w-full px-2">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => {
                      setActive(s.id)
                      switchSession(s.id)
                    }}
                    title={s.title}
                    className={`w-9 h-9 rounded-xl flex-shrink-0 flex items-center justify-center transition-all ${
                      s.id === activeId
                        ? 'glass-item-active text-ios-text-primary'
                        : 'glass-item text-ios-text-secondary hover:text-ios-text-primary'
                    }`}
                  >
                    <MessageSquare size={15} strokeWidth={1.5} />
                  </button>
                ))}
              </div>
              <button
                onClick={onOpenSettings}
                title="Settings"
                className="glass-item w-9 h-9 rounded-xl flex items-center justify-center text-ios-text-secondary hover:text-ios-text-primary"
              >
                <GearIcon />
              </button>
            </div>
          )}
        </motion.aside>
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
