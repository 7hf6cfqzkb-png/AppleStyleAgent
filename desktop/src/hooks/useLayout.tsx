import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Breakpoint = 'wide' | 'medium' | 'narrow'

export interface LayoutInfo {
  breakpoint: Breakpoint
  vw: number
  vh: number
  /** Whether sidebar is visible as a persistent panel (wide) */
  sidebarPersistent: boolean
  /** Whether sidebar is in compact icon-strip mode (medium) */
  sidebarCompact: boolean
  /** Whether sidebar is in overlay/drawer mode (narrow) */
  sidebarOverlay: boolean
}

const LayoutContext = createContext<LayoutInfo>({
  breakpoint: 'wide',
  vw: 1200,
  vh: 800,
  sidebarPersistent: true,
  sidebarCompact: false,
  sidebarOverlay: false,
})

function derive(vw: number, vh: number): LayoutInfo {
  const breakpoint: Breakpoint = vw >= 900 ? 'wide' : vw >= 600 ? 'medium' : 'narrow'
  return {
    breakpoint,
    vw,
    vh,
    sidebarPersistent: breakpoint === 'wide',
    sidebarCompact: breakpoint === 'medium',
    sidebarOverlay: breakpoint === 'narrow',
  }
}

export function LayoutProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<LayoutInfo>(() =>
    typeof window !== 'undefined'
      ? derive(window.innerWidth, window.innerHeight)
      : derive(1200, 800),
  )

  useEffect(() => {
    let raf = 0
    const onResize = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        setInfo(derive(window.innerWidth, window.innerHeight))
      })
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      cancelAnimationFrame(raf)
    }
  }, [])

  return <LayoutContext.Provider value={info}>{children}</LayoutContext.Provider>
}

export function useLayout() {
  return useContext(LayoutContext)
}
