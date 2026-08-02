import { useState, useRef, useEffect } from 'react'
import { ChevronDown, Zap, Shield, Check, Settings } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useConfigStore } from '../store'
import type { PermissionMode } from '../types'

const PERMISSION_OPTIONS: { mode: PermissionMode; label: string; icon: typeof Shield }[] = [
  { mode: 'default', label: 'Default', icon: Shield },
  { mode: 'acceptEdits', label: 'Accept Edits', icon: Shield },
  { mode: 'bypassPermissions', label: 'Super', icon: Zap },
  { mode: 'plan', label: 'Plan', icon: Shield },
]

interface Props {
  onOpenSettings?: () => void
}

export default function ModelSwitcher({ onOpenSettings }: Props) {
  const { profiles, activeProfileId, setActiveProfile, settings, setPermissionMode } = useConfigStore()
  const [open, setOpen] = useState(false)
  const [dropUp, setDropUp] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const activeProfile = profiles.find((p) => p.id === activeProfileId)
  const displayName = activeProfile?.name || 'Select Model'

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleToggle = () => {
    if (!open && ref.current) {
      const rect = ref.current.getBoundingClientRect()
      // Estimate dropdown height: ~45px per profile + 30px separator/footer
      const estHeight = profiles.length * 45 + 40
      setDropUp(rect.bottom + estHeight > window.innerHeight - 20)
    }
    setOpen(!open)
  }

  return (
    <div ref={ref} className="relative flex items-center gap-1.5">
      {/* Model selector */}
      <button
        onClick={handleToggle}
        className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-ui-caption
                   glass-item text-ios-text-primary transition-all duration-150"
      >
        <span className="max-w-[140px] truncate">{displayName}</span>
        <ChevronDown size={11} strokeWidth={1.5} />
      </button>

      {/* Permission mode selector */}
      {PERMISSION_OPTIONS.map(({ mode, label, icon: Icon }) => (
        <button
          key={mode}
          onClick={() => setPermissionMode(mode)}
          title={label}
          className={`px-1.5 py-0.5 rounded-lg text-[10px] font-medium transition-all flex items-center gap-0.5 glass-item ${
            settings.permissionMode === mode
              ? mode === 'bypassPermissions'
                ? '!bg-amber-400/25 text-amber-600'
                : '!bg-blue-400/25 text-blue-600'
              : 'text-ios-text-secondary'
          }`}
        >
          <Icon size={10} strokeWidth={2} />
          {mode === 'bypassPermissions' ? 'SUPER' : mode === 'default' ? 'DEF' : mode === 'acceptEdits' ? 'EDIT' : 'PLAN'}
        </button>
      ))}

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: dropUp ? 4 : -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: dropUp ? 4 : -4, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 300, damping: 25 }}
            className={`absolute left-0 glass-panel rounded-xl p-1.5 min-w-[260px] z-50 ${dropUp ? 'bottom-full mb-1' : 'top-full mt-1'}`}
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
        )}
      </AnimatePresence>
    </div>
  )
}
