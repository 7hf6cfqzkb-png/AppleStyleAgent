import { useState, useEffect } from 'react'
import { AnimatePresence } from 'framer-motion'
import SplashScreen from './components/SplashScreen'
import BrandCard from './components/BrandCard'
import Sidebar from './components/Sidebar'
import ChatView from './components/ChatView'
import SettingsPanel from './components/SettingsPanel'
import TitleBar from './components/TitleBar'
import Toast from './components/Toast'
import { useConfigStore } from './store'

function useIsTauri() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true)
  const settingsOpen = useConfigStore((s) => s.settingsOpen)
  const closeSettings = useConfigStore((s) => s.closeSettings)
  const theme = useConfigStore((s) => s.settings.theme)
  const glassAlpha = useConfigStore((s) => s.settings.glassAlpha)
  const isTauri = useIsTauri()

  // Sync dark class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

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

  if (showSplash) {
    return <SplashScreen onComplete={() => setShowSplash(false)} />
  }

  return (
    <div className={`h-screen w-screen flex overflow-hidden min-w-0 app-surface relative ${isTauri ? 'pt-9' : ''}`}>
      <TitleBar />
      <BrandCard />
      <Sidebar onOpenSettings={useConfigStore.getState().openSettings} />
      <ChatView />
      <AnimatePresence>
        {settingsOpen && <SettingsPanel open={settingsOpen} onClose={closeSettings} />}
      </AnimatePresence>
      <Toast />
    </div>
  )
}
