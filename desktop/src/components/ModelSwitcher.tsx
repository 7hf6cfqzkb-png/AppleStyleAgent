import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Zap, Shield, Check, Settings, FileEdit, Map } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useConfigStore } from '../store'
import type { PermissionMode } from '../types'

const PERMISSION_OPTIONS: { mode: PermissionMode; label: string; short: string; icon: typeof Shield; activeCls: string }[] = [
  { mode: 'default', label: 'Default', short: 'DEF', icon: Shield, activeCls: '!bg-blue-400/25 text-blue-600' },
  { mode: 'acceptEdits', label: 'Accept Edits', short: 'EDIT', icon: FileEdit, activeCls: '!bg-blue-400/25 text-blue-600' },
  { mode: 'bypassPermissions', label: 'Super Power', short: 'SUPER', icon: Zap, activeCls: '!bg-amber-400/25 text-amber-600' },
  { mode: 'plan', label: 'Plan Only', short: 'PLAN', icon: Map, activeCls: '!bg-purple-400/25 text-purple-600' },
]

interface Props {
  onOpenSettings?: () => void
}

export default function ModelSwitcher({ onOpenSettings }: Props) {
  const { profiles, activeProfileId, setActiveProfile, settings, setPermissionMode } = useConfigStore()
  const [open, setOpen] = useState(false)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const activeProfile = profiles.find((p) => p.id === activeProfileId)
  const displayName = activeProfile?.name || 'Select Model'

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleToggle = () => {
    if (!open && btnRef.current) {
      setAnchorRect(btnRef.current.getBoundingClientRect())
    }
    setOpen(!open)
  }

  const dropdown = open && anchorRect ? (
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, y: 4, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 300, damping: 25 }}
      style={{
        position: 'fixed',
        left: anchorRect.left,
        bottom: window.innerHeight - anchorRect.top + 8,
        zIndex: 9999,
      }}
      className="glass-panel rounded-xl p-1.5 min-w-[260px]"
    >
      {profiles.map((p) => (
        <button
          key={p.id}
          onClick={() => { setActiveProfile(p.id); setOpen(false) }}
          className={`flex items-center gap-2 w-full px-3 py-2 rounded-lg text-ui-caption transition-colors ${
            p.id === activeProfileId ? 'bg-white/15 text-ios-text-primary' : 'text-ios-text-secondary hover:bg-white/8'
          }`}
        >
          <div className="flex-1 text-left min-w-0">
            <div className="truncate">{p.name}</div>
            <div className="text-[10px] text-ios-text-secondary font-mono opacity-50 truncate">
              {p.modelId}{p.baseUrl ? ` @ ${p.baseUrl}` : ''}
            </div>
          </div>
          {p.id === activeProfileId && <Check size={14} strokeWidth={1.5} />}
        </button>
      ))}
      <div className="my-1 mx-2" style={{ borderTop: '0.5px solid rgba(0,0,0,0.08)' }} />
      <button
        onClick={() => { setOpen(false); onOpenSettings?.() }}
        className="flex items-center gap-2 w-full px-3 py-2 rounded-lg text-ui-caption text-ios-text-secondary hover:bg-white/8 transition-colors"
      >
        <Settings size={14} strokeWidth={1.5} />
        Manage Profiles in Settings
      </button>
    </motion.div>
  ) : null

  return (
    <div className="relative flex items-center gap-1.5">
      {/* Model selector */}
      <button
        ref={btnRef}
        onClick={handleToggle}
        className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-ui-caption
                   glass-item text-ios-text-primary transition-all duration-150"
      >
        <span className="max-w-[140px] truncate">{displayName}</span>
        <ChevronDown size={11} strokeWidth={1.5} />
      </button>

      {/* Permission mode selector — single cycling toggle, matches thinking-mode style */}
      {(() => {
        const idx = PERMISSION_OPTIONS.findIndex((o) => o.mode === settings.permissionMode)
        const current = PERMISSION_OPTIONS[idx] ?? PERMISSION_OPTIONS[0]
        const next = PERMISSION_OPTIONS[(idx + 1) % PERMISSION_OPTIONS.length]
        const Icon = current.icon
        return (
          <button
            onClick={() => setPermissionMode(next.mode)}
            title={`Permission: ${current.label} (click → ${next.label})`}
            className={`px-1.5 py-0.5 rounded-lg text-[10px] font-medium transition-all flex items-center gap-0.5 glass-item ${current.activeCls}`}
          >
            <Icon size={10} strokeWidth={2} />
            {current.short}
          </button>
        )
      })()}

      {createPortal(
        <AnimatePresence>{dropdown}</AnimatePresence>,
        document.body,
      )}
    </div>
  )
}
