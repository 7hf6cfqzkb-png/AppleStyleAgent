import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Check } from 'lucide-react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'

export interface GlassSelectOption {
  value: string
  label: string
  hint?: string
}

type Variant = 'input' | 'item'
type Size = 'sm' | 'md'

interface Props {
  value: string
  onChange: (value: string) => void
  options: GlassSelectOption[]
  placeholder?: string
  disabled?: boolean
  className?: string
  align?: 'left' | 'right'
  variant?: Variant
  size?: Size
  maxHeight?: number
}

export default function GlassSelect({
  value,
  onChange,
  options,
  placeholder = '— Select —',
  disabled = false,
  className = '',
  align = 'left',
  variant = 'input',
  size = 'md',
  maxHeight = 320,
}: Props) {
  const [open, setOpen] = useState(false)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const [highlightIdx, setHighlightIdx] = useState(-1)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion()

  const selected = options.find((o) => o.value === value)

  const openDropdown = useCallback(() => {
    if (btnRef.current) {
      setAnchorRect(btnRef.current.getBoundingClientRect())
    }
    setHighlightIdx(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }, [options, value])

  const handleToggle = useCallback(() => {
    // Use functional setState so the latest `open` is always read;
    // openDropdown is called after the toggle flips to true.
    setOpen((prev) => {
      if (prev) return false
      return true
    })
    // Trigger open logic only when transitioning from closed -> open.
    if (!open) {
      openDropdown()
    }
  }, [open, openDropdown])

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t)) return
      if (panelRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  useEffect(() => {
    if (!open) return
    const handler = () => {
      if (btnRef.current) setAnchorRect(btnRef.current.getBoundingClientRect())
    }
    window.addEventListener('resize', handler)
    window.addEventListener('scroll', handler, true)
    return () => {
      window.removeEventListener('resize', handler)
      window.removeEventListener('scroll', handler, true)
    }
  }, [open])

  useEffect(() => {
    if (!open || highlightIdx < 0) return
    const el = panelRef.current?.querySelector<HTMLElement>(`[data-idx="${highlightIdx}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, highlightIdx])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || (e.key === ' ' && !open)) {
      e.preventDefault()
      if (!open) openDropdown()
      else if (highlightIdx >= 0 && options[highlightIdx]) {
        onChange(options[highlightIdx].value)
        setOpen(false)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) openDropdown()
      else setHighlightIdx((i) => Math.min(i + 1, options.length - 1))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (open) setHighlightIdx((i) => Math.max(i - 1, 0))
      return
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
    }
  }

  const sizeCls = size === 'sm' ? 'text-[11px] px-2.5 py-1.5' : 'text-ui-caption px-3 py-2'
  const triggerCls =
    variant === 'item'
      ? `glass-item ${sizeCls}`
      : `bg-white/5 ${sizeCls} focus:ring-1 focus:ring-white/20`

  const posStyle = anchorRect
    ? {
        position: 'fixed' as const,
        top: Math.min(anchorRect.bottom + 6, window.innerHeight - maxHeight - 8),
        ...(align === 'right'
          ? { right: window.innerWidth - anchorRect.right }
          : { left: anchorRect.left }),
        zIndex: 9999,
        maxHeight,
        width: Math.max(anchorRect.width, 200),
      }
    : {}

  const dropdown = open && anchorRect ? (
    <motion.div
      ref={panelRef}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.97 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.97 }}
      transition={
        reducedMotion
          ? { duration: 0.15 }
          : { type: 'spring', stiffness: 360, damping: 30 }
      }
      style={posStyle}
      className="glass-panel rounded-xl p-1.5 flex flex-col"
    >
      <div className="overflow-y-auto flex-1 -mx-1 px-1">
        {options.length === 0 && (
          <div className="px-3 py-2 text-ui-caption text-ios-text-secondary">No options</div>
        )}
        {options.map((o, i) => {
          const isSelected = o.value === value
          const isHighlighted = i === highlightIdx
          return (
            <button
              key={o.value}
              type="button"
              data-idx={i}
              onMouseEnter={() => setHighlightIdx(i)}
              onClick={() => {
                onChange(o.value)
                setOpen(false)
              }}
              className={`flex items-center gap-2 w-full px-3 py-2 rounded-lg transition-colors text-left ${
                isSelected
                  ? 'bg-white/15 text-ios-text-primary'
                  : isHighlighted
                    ? 'bg-white/8 text-ios-text-primary'
                    : 'text-ios-text-secondary hover:bg-white/8'
              }`}
            >
              <div className="flex-1 min-w-0">
                <div className="truncate">{o.label}</div>
                {o.hint && (
                  <div className="text-[10px] text-ios-text-secondary opacity-50 truncate font-mono">
                    {o.hint}
                  </div>
                )}
              </div>
              {isSelected && <Check size={14} strokeWidth={1.5} className="flex-shrink-0" />}
            </button>
          )
        })}
      </div>
    </motion.div>
  ) : null

  return (
    <div className={`relative ${className}`}>
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        className={`w-full flex items-center justify-between gap-2 rounded-lg ${triggerCls} text-ios-text-primary disabled:opacity-30 transition-all outline-none`}
      >
        <span className={`truncate ${selected ? '' : 'text-ios-text-secondary'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          size={14}
          strokeWidth={1.5}
          className={`flex-shrink-0 text-ios-text-secondary transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {createPortal(
        <AnimatePresence>{dropdown}</AnimatePresence>,
        document.body,
      )}
    </div>
  )
}
