import { Settings } from 'lucide-react'

interface Props {
  onOpenSettings: () => void
}

export default function SidebarFooter({ onOpenSettings }: Props) {
  return (
    <div className="border-t border-ios-border p-2">
      <button
        onClick={onOpenSettings}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-lg text-ui-caption
                   text-ios-text-secondary hover:text-ios-text-primary hover:bg-white/5 transition-colors"
      >
        <Settings size={14} strokeWidth={1.5} />
        Settings
      </button>
    </div>
  )
}
