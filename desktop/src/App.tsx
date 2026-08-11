import { useState, useEffect, useCallback, useRef } from 'react'
import { AnimatePresence } from 'framer-motion'
import BrandCard from './components/BrandCard'
import Sidebar from './components/Sidebar'
import ChatView from './components/ChatView'
import SettingsPanel from './components/SettingsPanel'
import Splash from './components/Splash'
import LicenseGate from './components/LicenseGate'
import QuickSettingsCard from './components/QuickSettingsCard'
import ContextMenu from './components/ContextMenu'
import SecondarySidebar from './components/SecondarySidebar'
import Toast from './components/Toast'
import { useConfigStore, useSessionStore } from './store'
import { LayoutProvider, useLayout } from './hooks/useLayout'
import { getThemeSrc, getThemeType, getCategoryThemes, loadDiscoveredThemes } from './data/themes'
import { fetchSkills } from './data/skills'
import logoSrc from './assets/logo.png'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [previewExpanded, setPreviewExpanded] = useState(false)

  // Ctrl + mouse wheel → zoom the entire UI
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom((z) => Math.min(2, Math.max(0.5, z - e.deltaY * 0.001)))
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [])
  const settingsOpen = useConfigStore((s) => s.settingsOpen)
  const closeSettings = useConfigStore((s) => s.closeSettings)
  const theme = useConfigStore((s) => s.settings.theme)
  const themeId = useConfigStore((s) => s.settings.themeId)
  const customBg = useConfigStore((s) => s.settings.customBackgroundImage)
  const customVideo = useConfigStore((s) => s.settings.customBackgroundVideo)
  const themeMode = useConfigStore((s) => s.settings.themeMode)
  const slideshowInterval = useConfigStore((s) => s.settings.slideshowInterval)
  const slideshowCategory = useConfigStore((s) => s.settings.slideshowCategory)
  const favoriteIds = useConfigStore((s) => s.settings.favoriteIds)
  const setThemeId = useConfigStore((s) => s.setThemeId)
  const glassAlpha = useConfigStore((s) => s.settings.glassAlpha)
  const { sidebarOverlay } = useLayout()
  const videoRef = useRef<HTMLVideoElement | null>(null)

  // Sync built-in profiles from backend /config (env) on every launch.
  useEffect(() => {
    fetch(`${API_BASE}/config`)
      .then((r) => r.json())
      .then((cfg) => { useConfigStore.getState().initFromConfig(cfg) })
      .catch(() => {})
    fetchSkills(API_BASE)
    useSessionStore.getState().fetchSessions()
    useConfigStore.getState().fetchPresets()
    // Load workspaces from backend so all clients (Tauri, VSCode, browser)
    // see the same workspace list regardless of origin.
    useConfigStore.getState().fetchBackendWorkspaces()
    // Notify the VSCode extension that the iframe is ready so it can
    // re-send the active editor file (the initial send races the load).
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'ready' }, '*')
    }
  }, [])

  // Sync background: image or video
  useEffect(() => {
    const r = document.documentElement
    r.classList.toggle('dark', theme === 'dark')

    // Cleanup previous video element
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.remove()
      videoRef.current = null
    }

    // Determine source
    const themeType = getThemeType(themeId)
    let src: string | undefined
    if (themeId === 'custom') {
      src = themeType === 'video' ? customVideo : customBg
    } else {
      src = getThemeSrc(themeId)
    }

    if (!src) {
      r.style.setProperty('--bg-image', 'none')
      return
    }

    if (themeType === 'video') {
      // Create video element for background
      r.style.setProperty('--bg-image', 'none')
      const video = document.createElement('video')
      video.src = src
      video.autoplay = true
      video.loop = true
      video.muted = true
      video.playsInline = true
      video.setAttribute('playsinline', '')
      video.className = 'bg-video'
      video.onloadeddata = () => {
        video.style.opacity = '1'
      }
      document.body.prepend(video)
      videoRef.current = video
      // Explicit play() — some browsers won't honor autoplay=true on a
      // dynamically-inserted element when switching src, even when muted.
      video.play().catch(() => { /* autoplay blocked; user can interact */ })
    } else {
      // Apply image immediately — browser loads progressively
      r.style.setProperty('--bg-image', `url(${src})`)
      // Track load completion for the loading class
      const img = new Image()
      img.onload = () => document.body.classList.remove('loading-bg')
      img.onerror = () => document.body.classList.remove('loading-bg')
      document.body.classList.add('loading-bg')
      img.src = src
    }

    return () => {
      if (videoRef.current) {
        videoRef.current.pause()
        videoRef.current.remove()
        videoRef.current = null
      }
    }
  }, [theme, themeId, customBg, customVideo])

  // Slideshow timer — cycles through themes
  useEffect(() => {
    if (themeMode !== 'slideshow') return

    // Build the pool of theme IDs to cycle through
    const pool = getCategoryThemes(slideshowCategory).map((t) => t.id)
    // Also include discovered themes
    const discovered = loadDiscoveredThemes().map((d) => d.id)
    const allPool = [...pool, ...discovered]
    // Add favorites
    const fullPool = [...new Set([...allPool, ...favoriteIds])]

    if (fullPool.length < 2) return // need at least 2 to cycle

    const preloadImg = (src: string) => {
      const img = new Image()
      img.src = src
    }

    const getNextIndex = (currentIdx: number) => (currentIdx + 1) % fullPool.length

    let currentIdx = fullPool.indexOf(themeId)
    if (currentIdx === -1) currentIdx = 0

    const interval = setInterval(() => {
      currentIdx = getNextIndex(currentIdx)
      const nextId = fullPool[currentIdx]
      // Preload next image
      const src = getThemeSrc(nextId)
      if (src && getThemeType(nextId) === 'image') preloadImg(src)
      // Crossfade: briefly fade body, swap, restore
      document.body.classList.add('crossfading')
      setTimeout(() => {
        setThemeId(nextId)
        document.body.classList.remove('crossfading')
      }, 400)
    }, slideshowInterval * 1000)

    return () => clearInterval(interval)
  }, [themeMode, slideshowInterval, slideshowCategory, favoriteIds, themeId, setThemeId])

  // Glass alpha: update key rgba values to control overall frost level
  useEffect(() => {
    const a = glassAlpha / 100
    const r = document.documentElement
    const isDark = theme === 'dark'

    if (isDark) {
      r.style.setProperty('--glass-bg-base', `rgba(18,18,24,${(0.54 * a).toFixed(2)})`)
      r.style.setProperty('--glass-bg-hover', `rgba(24,24,32,${(0.64 * a).toFixed(2)})`)
      r.style.setProperty('--gi-bg', `rgba(255,255,255,${(0.07 * a).toFixed(2)})`)
      r.style.setProperty('--gi-hover-bg', `rgba(255,255,255,${(0.13 * a).toFixed(2)})`)
      r.style.setProperty('--gi-active-bg', `rgba(255,255,255,${(0.18 * a).toFixed(2)})`)
      r.style.setProperty('--gp-bg', `rgba(20,20,28,${(0.78 * a).toFixed(2)})`)
      r.style.setProperty('--gpi-bg', `rgba(255,255,255,${(0.06 * a).toFixed(2)})`)
    } else {
      r.style.setProperty('--glass-bg-base', `rgba(255,255,255,${(0.22 * a).toFixed(2)})`)
      r.style.setProperty('--glass-bg-hover', `rgba(255,255,255,${(0.34 * a).toFixed(2)})`)
      r.style.setProperty('--gi-bg', `rgba(255,255,255,${(0.28 * a).toFixed(2)})`)
      r.style.setProperty('--gi-hover-bg', `rgba(255,255,255,${(0.48 * a).toFixed(2)})`)
      r.style.setProperty('--gi-active-bg', `rgba(255,255,255,${(0.55 * a).toFixed(2)})`)
      r.style.setProperty('--gp-bg', `rgba(255,255,255,${(0.55 * a).toFixed(2)})`)
      r.style.setProperty('--gpi-bg', `rgba(255,255,255,${(0.30 * a).toFixed(2)})`)
    }
  }, [glassAlpha, theme])

  // Close sidebar overlay on breakpoint change (e.g. resize to wide)
  useEffect(() => {
    if (!sidebarOverlay) setSidebarOpen(false)
  }, [sidebarOverlay])

  // Close sidebar overlay on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const toggleSidebar = useCallback(() => setSidebarOpen((v) => !v), [])

  return (
    <div className="h-screen w-screen flex overflow-hidden min-w-0 app-surface relative" style={{ zoom: zoom }}>

      {/* Sidebar toggle button — hidden in overlay mode (left-edge hotzone handles it) */}
      {!sidebarOverlay && (
        <button
          onClick={toggleSidebar}
          className="sidebar-toggle-btn hidden absolute top-4 left-4 z-50 w-9 h-9 rounded-full glass-item items-center justify-center text-ios-text-primary"
          aria-label="Toggle sidebar"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="1.5" y="2" width="13" height="12" rx="2" />
            <path d="M5.5 2v12" />
          </svg>
        </button>
      )}

      {/* Sidebar scrim */}
      {sidebarOverlay && (
        <div
          className={`sidebar-scrim ${sidebarOpen ? 'open' : ''}`}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left-edge hover hotzone: sliding the pointer to the left edge
          auto-opens the overlay drawer, no click needed. */}
      {sidebarOverlay && !sidebarOpen && (
        <div
          className="fixed left-0 top-0 bottom-0 w-2 z-40"
          onMouseEnter={() => setSidebarOpen(true)}
          aria-hidden
        />
      )}

      {!previewExpanded && <BrandCard logoSrc={logoSrc} />}
      <Sidebar
        onOpenSettings={useConfigStore.getState().openSettings}
        overlayOpen={sidebarOpen}
        onOverlayLeave={() => setSidebarOpen(false)}
      />
      <ChatView />
      <SecondarySidebar onExpandChange={setPreviewExpanded} />
      <AnimatePresence>
        {settingsOpen && <SettingsPanel open={settingsOpen} onClose={closeSettings} />}
      </AnimatePresence>
      {!previewExpanded && <QuickSettingsCard onOpenSettings={useConfigStore.getState().openSettings} />}
      <Toast />
      <ContextMenu />
    </div>
  )
}

export default function App() {
  return (
    <LayoutProvider>
      <LicenseGate>
        <Splash />
        <AppShell />
      </LicenseGate>
    </LayoutProvider>
  )
}
