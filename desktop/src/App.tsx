import { useState, useEffect } from 'react'
import { AnimatePresence } from 'framer-motion'
import SplashScreen from './components/SplashScreen'
import Sidebar from './components/Sidebar'
import ChatView from './components/ChatView'
import SettingsPanel from './components/SettingsPanel'
import Toast from './components/Toast'
import { useConnectionStore } from './store'

export default function App() {
  const [showSplash, setShowSplash] = useState(true)
  const [showSettings, setShowSettings] = useState(false)
  const setStatus = useConnectionStore((s) => s.setStatus)

  // Simulate connecting state when app mounts (real connection in InputArea)
  useEffect(() => {
    setStatus('connected')
  }, [setStatus])

  if (showSplash) {
    return <SplashScreen onComplete={() => setShowSplash(false)} />
  }

  return (
    <div className="h-screen w-screen flex overflow-hidden">
      <Sidebar onOpenSettings={() => setShowSettings(true)} />
      <ChatView />
      <AnimatePresence>
        {showSettings && <SettingsPanel open={showSettings} onClose={() => setShowSettings(false)} />}
      </AnimatePresence>
      <Toast />
    </div>
  )
}
