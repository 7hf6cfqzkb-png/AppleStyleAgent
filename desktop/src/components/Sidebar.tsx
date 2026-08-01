import NewChatButton from './NewChatButton'
import SessionList from './SessionList'
import SidebarFooter from './SidebarFooter'

interface Props {
  onOpenSettings: () => void
}

export default function Sidebar({ onOpenSettings }: Props) {
  return (
    <aside className="glass-sidebar w-60 h-full flex flex-col border-r border-ios-border select-none">
      <div className="px-3 py-4">
        <h1 className="text-ui-title font-semibold tracking-tight">Your Agent</h1>
      </div>
      <div className="px-2 pb-2">
        <NewChatButton />
      </div>
      <SessionList />
      <SidebarFooter onOpenSettings={onOpenSettings} />
    </aside>
  )
}
