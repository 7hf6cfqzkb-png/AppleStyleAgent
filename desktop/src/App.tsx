import { useState, useEffect } from 'react'
import { AnimatePresence } from 'framer-motion'
import SplashScreen from './components/SplashScreen'
import BrandCard from './components/BrandCard'
import Sidebar from './components/Sidebar'
import ChatView from './components/ChatView'
import SettingsPanel from './components/SettingsPanel'
import Toast from './components/Toast'
import { useConfigStore } from './store'

export default function App() {
  const [showSplash, setShowSplash] = useState(true)
  const settingsOpen = useConfigStore((s) => s.settingsOpen)
  const closeSettings = useConfigStore((s) => s.closeSettings)
  const theme = useConfigStore((s) => s.settings.theme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  if (showSplash) {
    return <SplashScreen onComplete={() => setShowSplash(false)} />
  }

  return (
    <div className="h-screen w-screen flex overflow-hidden min-w-0 app-surface relative">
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
