import { useState } from 'react'
import { Settings, Sun, Moon, RotateCcw, Droplets } from 'lucide-react'
import { motion } from 'framer-motion'
import { useConfigStore } from '../store'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'
import { resetAllLayouts } from '../hooks/useCardControls'

interface Props {
  onOpenSettings: () => void
}

function GearIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" strokeWidth="1.3">
      <circle cx="7.5" cy="7.5" r="2.5" />
      <path d="M7.5 1a1.5 1.5 0 0 1 1.5 1.5v.5a1 1 0 0 0 .8 1l.4.2a1 1 0 0 0 1.2-.2l.4-.4a1.5 1.5 0 0 1 2.1 2.1l-.4.4a1 1 0 0 0-.2 1.2l.2.4a1 1 0 0 0 1 .8h.5a1.5 1.5 0 0 1 0 3h-.5a1 1 0 0 0-1 .8l-.2.4a1 1 0 0 0 .2 1.2l.4.4a1.5 1.5 0 0 1-2.1 2.1l-.4-.4a1 1 0 0 0-1.2-.2l-.4.2a1 1 0 0 0-.8 1v.5a1.5 1.5 0 0 1-3 0v-.5a1 1 0 0 0-.8-1l-.4-.2a1 1 0 0 0-1.2.2l-.4.4a1.5 1.5 0 0 1-2.1-2.1l.4-.4a1 1 0 0 0 .2-1.2l-.2-.4a1 1 0 0 0-1-.8H1.5a1.5 1.5 0 0 1 0-3h.5a1 1 0 0 0 1-.8l.2-.4a1 1 0 0 0-.2-1.2l-.4-.4a1.5 1.5 0 0 1 2.1-2.1l.4.4a1 1 0 0 0 1.2.2l.4-.2a1 1 0 0 0 .8-1v-.5A1.5 1.5 0 0 1 7.5 1Z" />
    </svg>
  )
}

function SettingsContent({ theme, glassAlpha, setGlassAlpha, toggleTheme, onOpenSettings }: {
  theme: string
  glassAlpha: number
  setGlassAlpha: (v: number) => void
  toggleTheme: () => void
  onOpenSettings: () => void
}) {
  return (
    <div className="relative z-10 p-2 space-y-1.5">
      <div className="px-3 py-2 rounded-xl glass-item">
        <div className="flex items-center gap-2 text-ui-caption text-ios-text-secondary mb-1.5">
          <Droplets size={13} strokeWidth={1.5} />
          <span>Frost</span>
          <span className="ml-auto text-[10px] opacity-60">{glassAlpha}%</span>
        </div>
        <input
          type="range" min={25} max={100} value={glassAlpha}
          onChange={(e) => setGlassAlpha(Number(e.target.value))}
          className="w-full h-1 appearance-none rounded-full bg-black/10 dark:bg-white/10
                     [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3
                     [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full
                     [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md
                     [&::-webkit-slider-thumb]:cursor-pointer outline-none"
        />
      </div>
      <button onClick={toggleTheme}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-xl glass-item text-ui-caption
                   text-ios-text-secondary hover:text-ios-text-primary transition-all">
        {theme === 'dark' ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}
        {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
      </button>
      <button onClick={resetAllLayouts}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-xl glass-item text-ui-caption
                   text-ios-text-secondary hover:text-ios-text-primary transition-all">
        <RotateCcw size={14} strokeWidth={1.5} />
        Reset Layout
      </button>
      <button onClick={onOpenSettings}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-xl glass-item text-ui-caption
                   text-ios-text-secondary hover:text-ios-text-primary transition-all">
        <Settings size={14} strokeWidth={1.5} />
        Settings
      </button>
    </div>
  )
}

export default function QuickSettingsCard({ onOpenSettings }: Props) {
  const theme = useConfigStore((s) => s.settings.theme)
  const setTheme = useConfigStore((s) => s.setTheme)
  const glassAlpha = useConfigStore((s) => s.settings.glassAlpha)
  const setGlassAlpha = useConfigStore((s) => s.setGlassAlpha)
  const shineRef = useGlassShine()
  const { sidebarOverlay, sidebarCompact } = useLayout()
  const [compactHover, setCompactHover] = useState(false)

  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: 160,
    maxWidth: 360,
    minHeight: 100,
    maxHeight: 350,
    storageKey: 'quick-settings',
    defaultW: 200,
    defaultH: 180,
  })

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')

  if (sidebarOverlay) return null

  return (
    <div
      ref={controlsRef}
      className="absolute bottom-[clamp(12px,2.5vh,32px)] left-[clamp(12px,2vw,20px)] z-30 layout-spring"
      style={sidebarCompact && !compactHover
        ? { width: 40, height: 40 }
        : { width: 'clamp(200px, 22vw, 280px)', height: 'auto' }
      }
    >
      <motion.aside
        ref={shineRef}
        initial={false}
        animate={sidebarCompact ? { width: compactHover ? 200 : 40 } : { width: '100%', opacity: 1, x: 0 }}
        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        onMouseEnter={() => sidebarCompact && setCompactHover(true)}
        onMouseLeave={() => sidebarCompact && setCompactHover(false)}
        className="glass-card w-full flex flex-col select-none overflow-hidden"
      >
        {sidebarCompact && !compactHover ? (
          <div className="relative z-10 w-10 h-10 flex items-center justify-center">
            <GearIcon />
          </div>
        ) : (
          <SettingsContent
            theme={theme}
            glassAlpha={glassAlpha}
            setGlassAlpha={setGlassAlpha}
            toggleTheme={toggleTheme}
            onOpenSettings={onOpenSettings}
          />
        )}
      </motion.aside>
    </div>
  )
}
