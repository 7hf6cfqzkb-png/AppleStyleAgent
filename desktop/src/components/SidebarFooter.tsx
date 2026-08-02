import { Settings, Sun, Moon, RotateCcw, Droplets } from 'lucide-react'
import { useConfigStore } from '../store'
import { resetAllLayouts } from '../hooks/useCardControls'

interface Props {
  onOpenSettings: () => void
}

export default function SidebarFooter({ onOpenSettings }: Props) {
  const theme = useConfigStore((s) => s.settings.theme)
  const setTheme = useConfigStore((s) => s.setTheme)
  const glassAlpha = useConfigStore((s) => s.settings.glassAlpha)
  const setGlassAlpha = useConfigStore((s) => s.setGlassAlpha)

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')

  return (
    <div className="p-2 pt-3 space-y-1.5" style={{ borderTop: '0.5px solid rgba(128,128,128,0.15)' }}>
      {/* Glass transparency slider */}
      <div className="px-3 py-2 rounded-xl glass-item">
        <div className="flex items-center gap-2 text-ui-caption text-ios-text-secondary mb-1.5">
          <Droplets size={13} strokeWidth={1.5} />
          <span>Frost</span>
          <span className="ml-auto text-[10px] opacity-60">{glassAlpha}%</span>
        </div>
        <input
          type="range"
          min={25}
          max={100}
          value={glassAlpha}
          onChange={(e) => setGlassAlpha(Number(e.target.value))}
          className="w-full h-1 appearance-none rounded-full
                     bg-black/10 dark:bg-white/10
                     [&::-webkit-slider-thumb]:appearance-none
                     [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5
                     [&::-webkit-slider-thumb]:rounded-full
                     [&::-webkit-slider-thumb]:bg-white
                     [&::-webkit-slider-thumb]:shadow-md
                     [&::-webkit-slider-thumb]:cursor-pointer
                     outline-none"
        />
      </div>

      <button
        onClick={toggleTheme}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-xl text-ui-caption
                   glass-item text-ios-text-secondary transition-all duration-150"
      >
        {theme === 'dark' ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}
        {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
      </button>
      <button
        onClick={resetAllLayouts}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-xl text-ui-caption
                   glass-item text-ios-text-secondary transition-all duration-150"
      >
        <RotateCcw size={14} strokeWidth={1.5} />
        Reset Layout
      </button>
      <button
        onClick={onOpenSettings}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-xl text-ui-caption
                   glass-item text-ios-text-secondary transition-all duration-150"
      >
        <Settings size={14} strokeWidth={1.5} />
        Settings
      </button>
    </div>
  )
}
