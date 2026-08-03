import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Zap, Cpu } from 'lucide-react'
import { matchSkills, subscribeToSkills, getSkillsSnapshot } from '../data/skills'

interface Props {
  value: string
  onSelect: (skillName: string, tier: 'flash' | 'pro') => void
  anchorEl: HTMLElement | null
}

export default function SkillSuggest({ value, onSelect, anchorEl }: Props) {
  const [selectedIdx, setSelectedIdx] = useState(0)
  const panelRef = useRef<HTMLDivElement>(null)

  // Subscribe to dynamic skills — re-renders when fetchSkills completes
  useSyncExternalStore(subscribeToSkills, getSkillsSnapshot)

  // Detect / or $ at word start
  const match = value.match(/(?:^|\s)([/$])\S*$/)
  const trigger = match ? match[1] : null
  const query = match ? match[0].trim() : ''

  const suggestions = trigger ? matchSkills(query) : []
  const open = suggestions.length > 0

  useEffect(() => {
    setSelectedIdx(0)
  }, [query])

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!open) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIdx((i) => (i + 1) % suggestions.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length)
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        const s = suggestions[selectedIdx]
        if (s) onSelect(s.name, s.tier)
      } else if (e.key === 'Escape') {
        // Let parent handle by clearing
      }
    },
    [open, suggestions, selectedIdx, onSelect],
  )

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  if (!open || !anchorEl) return null

  const rect = anchorEl.getBoundingClientRect()

  return createPortal(
    <AnimatePresence>
      <motion.div
        ref={panelRef}
        initial={{ opacity: 0, y: 6, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 6, scale: 0.97 }}
        transition={{ type: 'spring', stiffness: 350, damping: 25 }}
        style={{
          position: 'fixed',
          left: rect.left,
          bottom: window.innerHeight - rect.top + 8,
          zIndex: 9998,
        }}
        className="glass-panel rounded-xl p-1.5 min-w-[280px] max-h-[320px] overflow-y-auto"
      >
        {suggestions.map((s, i) => (
          <button
            key={s.name}
            onMouseDown={(e) => {
              e.preventDefault()
              onSelect(s.name, s.tier)
            }}
            onMouseEnter={() => setSelectedIdx(i)}
            className={`flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-left transition-colors ${
              i === selectedIdx
                ? 'bg-white/15 text-ios-text-primary'
                : 'text-ios-text-secondary hover:bg-white/8'
            }`}
          >
            <span className="text-[10px] font-mono text-ios-text-secondary opacity-50 w-5 shrink-0">
              {s.tier === 'pro' ? <Cpu size={12} strokeWidth={2} className="text-amber-400" /> : <Zap size={12} strokeWidth={2} className="text-blue-400" />}
            </span>
            <div className="flex-1 min-w-0">
              <div className="text-ui-caption truncate">{s.name}</div>
              <div className="text-[10px] text-ios-text-secondary opacity-50 truncate">
                {s.description}
              </div>
            </div>
            <span className={`text-[9px] font-medium px-1.5 py-0.5 rounded ${
              s.tier === 'pro' ? 'bg-amber-400/15 text-amber-500' : 'bg-blue-400/15 text-blue-500'
            }`}>
              {s.tier === 'pro' ? 'PRO' : 'FAST'}
            </span>
          </button>
        ))}
      </motion.div>
    </AnimatePresence>,
    document.body,
  )
}
