import { useEffect, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { Copy, TextSelect } from 'lucide-react'

/**
 * iOS-style floating toolbar that appears automatically above a text
 * selection — no right-click needed. Spring-animated, glass-panel, positions
 * itself relative to the selection bounding rect so it stays near the
 * highlighted text.
 */
export default function ContextMenu() {
  const [open, setOpen] = useState(false)
  const [x, setX] = useState(0)
  const [y, setY] = useState(0)
  const reduce = useReducedMotion()

  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    let idle: ReturnType<typeof setTimeout> | undefined

    const onMouseUp = () => {
      clearTimeout(idle)
      // Wait a tick so the selection is populated (mouseup fires *before*
      // the browser finalises the range in some engines).
      idle = setTimeout(() => {
        const sel = window.getSelection()
        const text = sel?.toString().trim()
        if (!text) {
          close()
          return
        }
        const range = sel!.getRangeAt(0)
        const rect = range.getBoundingClientRect()
        if (!rect || (rect.width === 0 && rect.height === 0)) {
          close()
          return
        }
        // Center the toolbar above the selection, clamped to viewport.
        const cx = Math.min(
          Math.max(rect.left + rect.width / 2, 80),
          window.innerWidth - 80,
        )
        const cy = Math.max(rect.top - 12, 8)
        setX(cx)
        setY(cy)
        setOpen(true)
      }, 0)
    }

    const onClick = (e: MouseEvent) => {
      // Don't close when clicking the toolbar itself.
      const t = e.target as HTMLElement
      if (t.closest('[data-floating-toolbar]')) return
      close()
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }

    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
      clearTimeout(idle)
    }
  }, [close])

  const copy = () => {
    navigator.clipboard.writeText(window.getSelection()?.toString() ?? '').catch(() => {})
    close()
  }

  const selectAll = () => {
    const sel = window.getSelection()
    if (sel) {
      const r = document.createRange()
      r.selectNodeContents(document.body)
      sel.removeAllRanges()
      sel.addRange(r)
    }
    close()
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          data-floating-toolbar
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.94 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.94 }}
          transition={
            reduce
              ? { duration: 0.12 }
              : { type: 'spring', stiffness: 400, damping: 30 }
          }
          style={{
            position: 'fixed',
            left: x,
            top: y,
            transform: 'translate(-50%, -100%)',
            zIndex: 9999,
          }}
          className="glass-panel rounded-full px-1.5 py-1.5 flex items-center gap-0.5 shadow-xl"
        >
          <button
            onClick={copy}
            title="Copy"
            className="w-8 h-8 rounded-full flex items-center justify-center glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all"
          >
            <Copy size={15} strokeWidth={1.5} />
          </button>
          <button
            onClick={selectAll}
            title="Select All"
            className="w-8 h-8 rounded-full flex items-center justify-center glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all"
          >
            <TextSelect size={15} strokeWidth={1.5} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}