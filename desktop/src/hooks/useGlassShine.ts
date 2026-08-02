import { useEffect, useRef } from 'react'

const MAX_TILT = 2.2 // degrees — subtle, physical glass rotation

/**
 * Tracks mouse position on a glass card and sets CSS custom properties
 * for 3D perspective tilt, specular sweep, and dynamic edge highlights.
 *
 * CSS vars set on the element:
 *   --mouse-x, --mouse-y    → cursor position as % (for light positioning)
 *   --tilt-x, --tilt-y       → rotation angles in deg (for perspective tilt)
 */
export function useGlassShine() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const onMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect()
      const xPct = ((e.clientX - rect.left) / rect.width) * 100
      const yPct = ((e.clientY - rect.top) / rect.height) * 100

      // Normalized offset from center (-1 to 1)
      const nx = (xPct / 100) * 2 - 1
      const ny = (yPct / 100) * 2 - 1

      // Tilt: card surface leans toward the cursor
      // rotateY: left/right tilt; rotateX: forward/back tilt
      const tiltX = nx * MAX_TILT
      const tiltY = -ny * MAX_TILT

      el.style.setProperty('--mouse-x', `${xPct}%`)
      el.style.setProperty('--mouse-y', `${yPct}%`)
      el.style.setProperty('--glare-x', `${xPct}%`)
      el.style.setProperty('--glare-y', `${yPct}%`)
      el.style.setProperty('--tilt-x', `${tiltX}deg`)
      el.style.setProperty('--tilt-y', `${tiltY}deg`)
    }

    const onLeave = () => {
      // Remove vars so CSS fallbacks + transitions handle the snap-back
      el.style.removeProperty('--mouse-x')
      el.style.removeProperty('--mouse-y')
      el.style.removeProperty('--glare-x')
      el.style.removeProperty('--glare-y')
      el.style.removeProperty('--tilt-x')
      el.style.removeProperty('--tilt-y')
    }

    el.addEventListener('mousemove', onMove)
    el.addEventListener('mouseleave', onLeave)
    return () => {
      el.removeEventListener('mousemove', onMove)
      el.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  return ref
}
