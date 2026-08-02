import { useState, useEffect, useCallback } from 'react'
import { AnimatePresence } from 'framer-motion'
import BrandCard from './components/BrandCard'
import Sidebar from './components/Sidebar'
import ChatView from './components/ChatView'
import SettingsPanel from './components/SettingsPanel'
import Toast from './components/Toast'
import { useConfigStore, useSessionStore } from './store'
import { LayoutProvider, useLayout } from './hooks/useLayout'
import { getThemeImageUrl } from './data/themes'
import logoSrc from './assets/logo.png'

function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const settingsOpen = useConfigStore((s) => s.settingsOpen)
  const closeSettings = useConfigStore((s) => s.closeSettings)
  const theme = useConfigStore((s) => s.settings.theme)
  const themeId = useConfigStore((s) => s.settings.themeId)
  const customBg = useConfigStore((s) => s.settings.customBackgroundImage)
  const glassAlpha = useConfigStore((s) => s.settings.glassAlpha)
  const { sidebarOverlay } = useLayout()

  // Sync built-in profiles from backend /config (env) on every launch.
  // initFromConfig clears stale built-ins and rebuilds from current config.
  useEffect(() => {
    fetch('http://localhost:8000/config')
      .then((r) => r.json())
      .then((cfg) => { useConfigStore.getState().initFromConfig(cfg) })
      .catch(() => {})
    useSessionStore.getState().fetchSessions()
  }, [])

  // Sync dark class and background image
  useEffect(() => {
    const r = document.documentElement
    r.classList.toggle('dark', theme === 'dark')

    // Resolve background image URL
    let imageUrl: string | undefined
    if (themeId === 'custom' && customBg) {
      imageUrl = customBg
    } else {
      imageUrl = getThemeImageUrl(themeId)
    }

    if (imageUrl) {
      // Preload the image, then apply to avoid flash of missing image
      const img = new Image()
      img.onload = () => {
        r.style.setProperty('--bg-image', `url(${imageUrl})`)
        document.body.classList.remove('loading-bg')
      }
      img.onerror = () => {
        // Keep current background on error
        document.body.classList.remove('loading-bg')
      }
      document.body.classList.add('loading-bg')
      img.src = imageUrl
    } else {
      r.style.setProperty('--bg-image', 'none')
    }
  }, [theme, themeId, customBg])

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
    <div className="h-screen w-screen flex overflow-hidden min-w-0 app-surface relative">

      {/* Sidebar toggle button — visible on medium/narrow */}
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

      {/* Sidebar scrim — narrow overlay mode only */}
      {sidebarOverlay && (
        <div
          className={`sidebar-scrim ${sidebarOpen ? 'open' : ''}`}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <BrandCard logoSrc={logoSrc} />
      <Sidebar
        onOpenSettings={useConfigStore.getState().openSettings}
        overlayOpen={sidebarOpen}
      />
      <ChatView />
      <AnimatePresence>
        {settingsOpen && <SettingsPanel open={settingsOpen} onClose={closeSettings} />}
      </AnimatePresence>
      <Toast />
    </div>
  )
}

export default function App() {
  return (
    <LayoutProvider>
      <AppShell />
    </LayoutProvider>
  )
}
