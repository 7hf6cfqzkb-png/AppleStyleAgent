import { useState, useRef, useEffect } from 'react'
import { ChevronDown } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useConfigStore } from '../store'

export default function ModelSwitcher() {
  const { models, currentModel, setModel } = useConfigStore()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const current = models.find((m) => m.id === currentModel)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Keyboard shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === 'M') {
        e.preventDefault()
        setOpen(true)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [])

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-ui-caption
                   bg-white/8 hover:bg-white/12 text-ios-text-secondary transition-colors"
      >
        {current?.name || currentModel}
        <ChevronDown size={12} strokeWidth={1.5} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 300, damping: 25 }}
            className="absolute bottom-full mb-2 left-0 glass-panel rounded-lg py-1 min-w-[180px] z-10"
          >
            {models.map((m) => (
              <button
                key={m.id}
                onClick={() => { setModel(m.id); setOpen(false) }}
                className={`w-full text-left px-4 py-2 text-ui-caption transition-colors ${
                  m.id === currentModel
                    ? 'text-ios-text-primary bg-white/8'
                    : 'text-ios-text-secondary hover:text-ios-text-primary hover:bg-white/5'
                }`}
              >
                {m.id === currentModel && '● '}
                {m.name}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
