import { useState, useRef, useEffect } from 'react'
import type { ChangeEvent } from 'react'
import { motion } from 'framer-motion'
import { MessageSquare, FolderOpen, FolderPlus, X, MessageSquarePlus } from 'lucide-react'
import NewChatButton from './NewChatButton'
import SessionList from './SessionList'
import SidebarFooter from './SidebarFooter'
import { useGlassShine } from '../hooks/useGlassShine'
import { useCardControls } from '../hooks/useCardControls'
import { useLayout } from '../hooks/useLayout'
import { useSessionStore } from '../store/sessionSlice'
import { useChatStore } from '../store/chatSlice'
import { useConfigStore } from '../store'

interface Props {
  onOpenSettings: () => void
  overlayOpen?: boolean
  onOverlayLeave?: () => void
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

function getNextNum(list: { title: string }[]): number {
  let max = 0
  for (const s of list) {
    const m = s.title.match(/^New Chat \[(\d+)\]$/)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return max + 1
}

export default function Sidebar({ onOpenSettings, overlayOpen, onOverlayLeave }: Props) {
  const shineRef = useGlassShine()
  const { breakpoint, sidebarCompact, sidebarOverlay } = useLayout()
  const [compactHover, setCompactHover] = useState(false)
  const [wsDialogOpen, setWsDialogOpen] = useState(false)
  const [wsDialogPath, setWsDialogPath] = useState('')
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sessions = useSessionStore((s) => s.list)
  const activeId = useSessionStore((s) => s.activeId)
  const setActive = useSessionStore((s) => s.setActive)
  const addSession = useSessionStore((s) => s.addSession)
  const persistSession = useSessionStore((s) => s.persistSession)
  const removeSession = useSessionStore((s) => s.removeSession)
  const switchSession = useChatStore((s) => s.switchSession)
  const workspaces = useConfigStore((s) => s.settings.workspaces)
  const addWorkspace = useConfigStore((s) => s.addWorkspace)
  const removeWorkspace = useConfigStore((s) => s.removeWorkspace)
  const profiles = useConfigStore((s) => s.profiles)
  const activeProfileId = useConfigStore((s) => s.activeProfileId)
  const activeProfile = profiles.find((p) => p.id === activeProfileId)
  const currentModel = activeProfile?.modelId || 'deepseek-v4-pro'

  const newChatInWorkspace = (ws: string) => {
    const num = getNextNum(sessions)
    const id = `sess_${Date.now().toString(36)}`
    const title = `New Chat [${num}]`
    addSession({ id, title, model: currentModel, workspace: ws, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    setActive(id)
    switchSession(id)
    persistSession(id, title, currentModel, ws)
  }

  const confirmWorkspace = () => {
    const p = wsDialogPath.trim()
    if (p) addWorkspace(p)
    setWsDialogOpen(false)
    setWsDialogPath('')
  }

  const controlsRef = useCardControls({
    resizeEdges: ['left', 'right', 'top', 'bottom'],
    minWidth: breakpoint === 'narrow' ? 220 : sidebarCompact ? 56 : 180,
    maxWidth: 400,
    minHeight: 200,
    maxHeight: 2000,
    storageKey: `sidebar-v2-${breakpoint}`,
    defaultW: sidebarCompact ? 56 : 220,
    defaultH: 700,
  })

  const workspaceGroups = workspaces.map((ws) => ({
    path: ws,
    name: ws.replace(/\\/g, '/').split('/').pop() || ws,
    sessions: sessions.filter((s) => s.workspace === ws),
  }))

  const content = (
    <div className="relative z-10 flex flex-col h-full overflow-hidden">
      {/* ── Top zone: independent chats ── */}
      <div className="px-3 pt-4 pb-1"><NewChatButton /></div>
      <div className="flex-1 overflow-y-auto px-1"><SessionList /></div>

      {/* ── Fixed divider: New Workspace ── */}
      <div className="px-3 pt-2 pb-1 flex-shrink-0" style={{ borderTop: '0.5px solid rgba(128,128,128,0.15)' }}>
        <button
          onClick={() => { setWsDialogPath(''); setWsDialogOpen(true) }}
          className="flex items-center gap-2 w-full px-3 py-2.5 rounded-xl text-ui-body
                     glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all duration-150"
        >
          <FolderPlus size={15} strokeWidth={1.5} />
          New Workspace
        </button>
      </div>

      {/* ── Bottom zone: workspace items (smaller, indented) ── */}
      <div className="flex-1 overflow-y-auto px-1">
        {workspaceGroups.length > 0 && (
          <div className="py-2 space-y-0.5">
            {workspaceGroups.map((wsg) => (
              <div key={wsg.path}>
                {/* Workspace header — smaller card, indented under New Workspace */}
                <div className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] ml-2 mr-5 glass-item text-ios-text-primary">
                  <FolderOpen size={11} strokeWidth={1.5} className="flex-shrink-0 text-ios-text-secondary" />
                  <span className="truncate flex-1">{wsg.name}</span>
                  <button onClick={() => newChatInWorkspace(wsg.path)}
                    className="text-ios-text-secondary hover:text-ios-text-primary transition-colors flex-shrink-0" title="在此工作空间内创建新聊天">
                    <MessageSquarePlus size={11} strokeWidth={1.5} />
                  </button>
                  <button onClick={() => { removeWorkspace(wsg.path); wsg.sessions.forEach((s) => removeSession(s.id)) }}
                    className="text-ios-text-secondary hover:text-red-500 transition-colors flex-shrink-0" title="移除工作空间">
                    <X size={10} strokeWidth={2} />
                  </button>
                </div>
                {wsg.sessions.length > 0 && (
                  <div className="ml-3 space-y-0.5 pt-0.5">
                    <SessionList sessionIds={wsg.sessions.map((s) => s.id)} compact />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <SidebarFooter />
    </div>
  )

  // Narrow: overlay drawer
  if (sidebarOverlay) {
    const handleMouseLeave = () => {
      if (onOverlayLeave) {
        leaveTimerRef.current = setTimeout(() => onOverlayLeave(), 150)
      }
    }
    const handleMouseEnter = () => {
      if (leaveTimerRef.current) {
        clearTimeout(leaveTimerRef.current)
        leaveTimerRef.current = null
      }
    }
    return (
      <>
        <aside
          ref={shineRef}
          className={`sidebar-overlay-panel glass-card flex flex-col select-none ${overlayOpen ? 'open' : ''}`}
          onMouseLeave={handleMouseLeave}
          onMouseEnter={handleMouseEnter}
        >
          {content}
        </aside>
        {wsDialogOpen && <WorkspaceDialog path={wsDialogPath} setPath={setWsDialogPath} onConfirm={confirmWorkspace} onCancel={() => setWsDialogOpen(false)} />}
      </>
    )
  }

  // Medium: compact icon strip + expand
  if (sidebarCompact) {
    return (
      <>
        <div ref={controlsRef} className="self-center ml-[clamp(12px,2vw,20px)] flex-shrink-0 z-30 layout-spring"
          style={{ height: 'clamp(200px, 28vh, 280px)' }}>
          <motion.aside ref={shineRef} initial={false}
            animate={{ width: compactHover ? 220 : 56 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onMouseEnter={() => setCompactHover(true)} onMouseLeave={() => setCompactHover(false)}
            className="glass-card h-full flex flex-col select-none overflow-hidden">
            {compactHover ? content : (
              <div className="relative z-10 flex flex-col h-full items-center py-3 gap-2">
                <NewChatButton compact />
                <div className="w-6 h-px bg-ios-border/60 my-0.5" />
                <div className="flex-1 flex flex-col items-center gap-1 overflow-y-auto w-full px-2">
                  {sessions.map((s) => (
                    <button key={s.id} onClick={() => { setActive(s.id); switchSession(s.id) }} title={s.title}
                      className={`w-9 h-9 rounded-xl flex-shrink-0 flex items-center justify-center transition-all ${
                        s.id === activeId ? 'glass-item-active text-ios-text-primary' : 'glass-item text-ios-text-secondary hover:text-ios-text-primary'
                      }`}>
                      <MessageSquare size={15} strokeWidth={1.5} />
                    </button>
                  ))}
                </div>
                {workspaces.length > 0 && (
                  <button title={workspaces[0]} className="w-9 h-9 rounded-xl flex-shrink-0 flex items-center justify-center glass-item text-ios-text-secondary">
                    <FolderOpen size={15} strokeWidth={1.5} />
                  </button>
                )}
                <button onClick={onOpenSettings} title="Settings"
                  className="glass-item w-9 h-9 rounded-xl flex items-center justify-center text-ios-text-secondary hover:text-ios-text-primary">
                  <GearIcon />
                </button>
              </div>
            )}
          </motion.aside>
        </div>
        {wsDialogOpen && <WorkspaceDialog path={wsDialogPath} setPath={setWsDialogPath} onConfirm={confirmWorkspace} onCancel={() => setWsDialogOpen(false)} />}
      </>
    )
  }

  // Wide
  return (
    <>
      <div ref={controlsRef} className="self-center ml-[clamp(12px,2vw,20px)] flex-shrink-0 z-30 layout-spring"
        style={{ width: 'clamp(200px, 22vw, 280px)', height: 'clamp(480px, 70vh, 92vh)' }}>
        <aside ref={shineRef} className="glass-card w-full h-full flex flex-col select-none">
          {content}
        </aside>
      </div>
      {wsDialogOpen && <WorkspaceDialog path={wsDialogPath} setPath={setWsDialogPath} onConfirm={confirmWorkspace} onCancel={() => setWsDialogOpen(false)} />}
    </>
  )
}

/** Custom glass-panel dialog for selecting a workspace folder path.
 *  A "Browse" button opens the OS native folder picker; the path fills
 *  the text input, then the user clicks "确认" to commit. */
function WorkspaceDialog({ path, setPath, onConfirm, onCancel }: {
  path: string
  setPath: (v: string) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const pickerRef = useRef<HTMLInputElement | null>(null)

  // Listen for the folder path returned by the VSCode extension's native
  // folder picker (or the browser fallback's webkitRelativePath hint).
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; path?: string } | null
      if (d?.type === 'folderPicked' && d.path) {
        setPath(d.path)
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [setPath])

  const handlePickerChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (files && files.length > 0) {
      const rel = ((files[0] as any).webkitRelativePath || files[0].name) as string
      const hint = rel.split(/[/\\]/)[0] || rel
      setPath(path || hint)
    }
    if (pickerRef.current) pickerRef.current.value = ''
  }

  const browseFolder = async () => {
    const w = window as any
    if (w.__TAURI__) {
      // Tauri native dialog — gets the real absolute path
      try {
        const { open } = await import('@tauri-apps/plugin-dialog')
        const selected = await open({ directory: true, multiple: false, title: '选择工作空间文件夹' })
        if (selected && typeof selected === 'string') {
          setPath(selected)
        }
      } catch {
        pickerRef.current?.click()
      }
    } else if (window.parent !== window) {
      // VSCode webview: ask the extension for a native folder picker.
      // The browser <input webkitdirectory> only gives relative paths
      // (folder names), which are useless for workspace resolution.
      window.parent.postMessage({ type: 'pickFolder' }, '*')
    } else {
      // Standalone browser fallback — user must type the path manually
      pickerRef.current?.click()
    }
  }

  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/30 backdrop-blur-sm"
         onClick={onCancel}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94, y: 10 }}
        transition={{ type: 'spring', stiffness: 380, damping: 30 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-panel rounded-2xl p-5 max-w-sm w-[90%] shadow-2xl"
      >
        <div className="flex items-center gap-2 mb-3">
          <FolderPlus size={16} strokeWidth={1.5} className="text-ios-text-secondary" />
          <h3 className="text-ui-body font-semibold text-ios-text-primary">New Workspace</h3>
        </div>
        <p className="text-[11px] text-ios-text-secondary mb-3">Select a workspace folder or enter its path.</p>

        {/* Hidden native folder picker */}
        <input
          ref={pickerRef}
          type="file"
          /* @ts-expect-error webkitdirectory */
          webkitdirectory=""
          className="hidden"
          onChange={handlePickerChange}
        />

        <div className="flex items-center gap-2 mb-3">
          <input
            type="text"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') onCancel() }}
            placeholder="D:\Projects"
            autoFocus
            className="flex-1 bg-white/5 rounded-lg px-3 py-2 text-ui-caption text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
          />
          <button onClick={browseFolder}
            className="px-3 py-2 rounded-lg text-[11px] glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all flex-shrink-0">
            浏览…
          </button>
        </div>

        <div className="flex justify-end gap-2">
          <button onClick={onCancel}
            className="px-4 py-2 rounded-xl text-ui-caption glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all">
            取消
          </button>
          <button onClick={onConfirm}
            disabled={!path.trim()}
            className="px-4 py-2 rounded-xl text-ui-caption glass-item-active text-ios-text-primary transition-all disabled:opacity-30">
            确认
          </button>
        </div>
      </motion.div>
    </div>
  )
}
