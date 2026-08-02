import { Settings, Sun, Moon, RotateCcw } from 'lucide-react'
import { useConfigStore } from '../store'
import { resetAllLayouts } from '../hooks/useCardControls'

interface Props {
  onOpenSettings: () => void
}

export default function SidebarFooter({ onOpenSettings }: Props) {
  const theme = useConfigStore((s) => s.settings.theme)
  const setTheme = useConfigStore((s) => s.setTheme)

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')

  return (
    <div className="p-2 pt-3 space-y-1.5" style={{ borderTop: '0.5px solid rgba(128,128,128,0.15)' }}>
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
