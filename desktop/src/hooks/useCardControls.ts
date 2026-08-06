import { useEffect, useRef } from 'react'

interface CardControlsOptions {
  resizeEdges?: ('left' | 'right' | 'top' | 'bottom')[]
  minWidth?: number
  maxWidth?: number
  minHeight?: number
  maxHeight?: number
  /** localStorage key for auto-save. Also used for one-click reset. */
  storageKey?: string
  /** Default position/size for reset */
  defaultX?: number
  defaultY?: number
  defaultW?: number
  defaultH?: number
}

const EDGE = 7

type Edge = 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

function detectEdge(
  e: MouseEvent, el: HTMLElement,
  edges: ('left' | 'right' | 'top' | 'bottom')[],
): Edge | null {
  const r = el.getBoundingClientRect()
  const L = e.clientX - r.left < EDGE && edges.includes('left')
  const R = r.right - e.clientX < EDGE && edges.includes('right')
  const T = e.clientY - r.top < EDGE && edges.includes('top')
  const B = r.bottom - e.clientY < EDGE && edges.includes('bottom')
  if (L && T) return 'top-left'
  if (R && T) return 'top-right'
  if (L && B) return 'bottom-left'
  if (R && B) return 'bottom-right'
  if (L) return 'left'
  if (R) return 'right'
  if (T) return 'top'
  if (B) return 'bottom'
  return null
}

function cursorFor(edge: Edge | null, dragging: boolean): string {
  if (edge) {
    if (edge === 'left' || edge === 'right') return 'ew-resize'
    if (edge === 'top' || edge === 'bottom') return 'ns-resize'
    if (edge === 'top-left' || edge === 'bottom-right') return 'nwse-resize'
    return 'nesw-resize'
  }
  return dragging ? 'grabbing' : 'grab'
}

function loadLayout(key: string) {
  try {
    const raw = localStorage.getItem(`layout:${key}`)
    if (raw) return JSON.parse(raw)
  } catch {}
  return null
}

function saveLayout(key: string, data: { x: number; y: number; w: number; h: number }) {
  try {
    localStorage.setItem(`layout:${key}`, JSON.stringify(data))
  } catch {}
}

export function useCardControls(options: CardControlsOptions = {}) {
  const {
    resizeEdges = [],
    minWidth = 120, maxWidth = Infinity,
    minHeight = 60, maxHeight = Infinity,
    storageKey,
    defaultX = 0, defaultY = 0,
    defaultW = 0, defaultH = 0,
  } = options

  const ref = useRef<HTMLDivElement>(null)
  const state = useRef({
    offsetX: defaultX,
    offsetY: defaultY,
    dragging: false,
    resizing: null as Edge | null,
    startX: 0, startY: 0,
    startW: 0, startH: 0,
    startOX: 0, startOY: 0,
    saved: false,
    /** Pending drag — mousedown recorded but hasn't moved enough to commit yet */
    pendingDrag: false,
  })

  useEffect(() => {
    const el = ref.current
    if (!el) return

    // Restore saved drag position only (width/height controlled by React responsive styles)
    if (storageKey && !state.current.saved) {
      const saved = loadLayout(storageKey)
      if (saved) {
        state.current.offsetX = saved.x
        state.current.offsetY = saved.y
        state.current.saved = true
      }
    }

    const persist = () => {
      if (!storageKey) return
      const rect = el.getBoundingClientRect()
      saveLayout(storageKey, {
        x: state.current.offsetX,
        y: state.current.offsetY,
        w: rect.width,
        h: rect.height,
      })
    }

    const apply = () => {
      el.style.transform = `translate(${state.current.offsetX}px, ${state.current.offsetY}px)`
    }

    const onElMouseMove = (e: MouseEvent) => {
      if (state.current.dragging || state.current.resizing) return
      const target = e.target as HTMLElement
      // Text content areas — show text cursor, not grab
      if (target.closest('.prose, .glass-bubble, .break-words')) {
        el.style.cursor = 'auto'
        return
      }
      el.style.cursor = cursorFor(detectEdge(e, el, resizeEdges), false)
    }

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      // Never intercept clicks on interactive elements or their descendants
      if (target.closest('button, input, textarea, select, a, [role="button"]')) return

      // On text content areas, let the browser handle text selection / copy
      if (target.closest('.prose, .glass-bubble, .break-words')) return

      const edge = detectEdge(e, el, resizeEdges)

      if (edge) {
        e.preventDefault()
        e.stopPropagation()
        const s = state.current
        s.resizing = edge
        s.startX = e.clientX; s.startY = e.clientY
        s.startW = el.getBoundingClientRect().width
        s.startH = el.getBoundingClientRect().height
        s.startOX = s.offsetX; s.startOY = s.offsetY
        el.style.cursor = cursorFor(edge, false)
      } else {
        // Pending-drag: record hit point but don't prevent default yet.
        // This lets the browser perform text selection if the user doesn't
        // actually move the mouse (click vs drag).
        state.current.pendingDrag = true
        state.current.startX = e.clientX
        state.current.startY = e.clientY
        el.style.cursor = 'auto'
      }
    }

    const onWindowMouseMove = (e: MouseEvent) => {
      const s = state.current

      // Pending-drag → committed-drag: only start real dragging once the
      // pointer has moved 4+ px from the mousedown point.  This keeps
      // text-selection working on cards that use this hook.
      if (s.pendingDrag) {
        const dx = e.clientX - s.startX
        const dy = e.clientY - s.startY
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return
        s.pendingDrag = false
        s.dragging = true
        s.startX = e.clientX - s.offsetX
        s.startY = e.clientY - s.offsetY
        el.style.cursor = 'grabbing'
        return
      }

      if (s.resizing) {
        const dx = e.clientX - s.startX
        const dy = e.clientY - s.startY
        let w = s.startW, h = s.startH, ox = s.startOX, oy = s.startOY
        if (s.resizing.includes('right')) w = Math.min(maxWidth, Math.max(minWidth, s.startW + dx))
        if (s.resizing.includes('left')) {
          const clamped = Math.min(maxWidth, Math.max(minWidth, s.startW - dx))
          ox = s.startOX + (s.startW - clamped); w = clamped
        }
        if (s.resizing.includes('bottom')) h = Math.min(maxHeight, Math.max(minHeight, s.startH + dy))
        if (s.resizing.includes('top')) {
          const clamped = Math.min(maxHeight, Math.max(minHeight, s.startH - dy))
          oy = s.startOY + (s.startH - clamped); h = clamped
        }
        s.offsetX = ox; s.offsetY = oy
        el.style.width = `${w}px`; el.style.height = `${h}px`
        apply()
      } else if (s.dragging) {
        const newOX = e.clientX - s.startX
        const newOY = e.clientY - s.startY
        // Clamp to viewport: compute where the card would be after applying the offset delta
        const rect = el.getBoundingClientRect()
        const pad = 8
        const dx = newOX - s.offsetX // how much the card will move
        const dy = newOY - s.offsetY
        const clampedOX = newOX - Math.max(0, (rect.right + dx) - (window.innerWidth - pad)) + Math.max(0, pad - (rect.left + dx))
        const clampedOY = newOY - Math.max(0, (rect.bottom + dy) - (window.innerHeight - pad)) + Math.max(0, pad - (rect.top + dy))
        s.offsetX = clampedOX
        s.offsetY = clampedOY
        apply()
      }
    }

    const onWindowMouseUp = () => {
      const s = state.current
      if (s.dragging || s.resizing) persist()
      s.pendingDrag = false
      s.dragging = false
      s.resizing = null
      el.style.cursor = 'grab'
    }

    // One-click reset — clear saved position, let React handle size
    const onReset = () => {
      state.current.offsetX = defaultX
      state.current.offsetY = defaultY
      apply()
      if (storageKey) {
        try { localStorage.removeItem(`layout:${storageKey}`) } catch {}
      }
    }

    // Keep card within viewport bounds on window resize
    let resizeRaf = 0
    const onWindowResize = () => {
      cancelAnimationFrame(resizeRaf)
      resizeRaf = requestAnimationFrame(() => {
        const s = state.current
        const rect = el.getBoundingClientRect()
        const vw = window.innerWidth
        const vh = window.innerHeight
        let changed = false
        // Clamp right edge
        if (s.offsetX + rect.width > vw - 8) {
          s.offsetX = Math.max(0, vw - rect.width - 8)
          changed = true
        }
        // Clamp left edge
        if (s.offsetX < 0) { s.offsetX = 0; changed = true }
        // Clamp bottom
        if (s.offsetY + rect.height > vh - 8) {
          s.offsetY = Math.max(0, vh - rect.height - 8)
          changed = true
        }
        // Clamp top
        if (s.offsetY < 0) { s.offsetY = 0; changed = true }
        if (changed) {
          apply()
        }
      })
    }

    apply()
    el.style.cursor = 'grab'
    el.addEventListener('mousemove', onElMouseMove)
    el.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mousemove', onWindowMouseMove)
    window.addEventListener('mouseup', onWindowMouseUp)
    window.addEventListener('reset-layout', onReset)
    window.addEventListener('resize', onWindowResize)

    return () => {
      el.removeEventListener('mousemove', onElMouseMove)
      el.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mousemove', onWindowMouseMove)
      window.removeEventListener('mouseup', onWindowMouseUp)
      window.removeEventListener('reset-layout', onReset)
      window.removeEventListener('resize', onWindowResize)
      cancelAnimationFrame(resizeRaf)
    }
  }, [resizeEdges, minWidth, maxWidth, minHeight, maxHeight, storageKey, defaultX, defaultY, defaultW, defaultH])

  return ref
}

/** Dispatch to reset all cards to their default layout. */
export function resetAllLayouts() {
  window.dispatchEvent(new CustomEvent('reset-layout'))
}
