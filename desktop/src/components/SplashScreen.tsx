import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import logoSrc from '../assets/logo.jpg'

interface Props {
  onComplete: () => void
}

export default function SplashScreen({ onComplete }: Props) {
  const [phase, setPhase] = useState<'logo' | 'brand' | 'expand' | 'done'>('logo')
  const [skip, setSkip] = useState(false)

  useEffect(() => {
    if (skip) { onComplete(); return }
    const t1 = setTimeout(() => setPhase('brand'), 400)
    const t2 = setTimeout(() => setPhase('expand'), 700)
    const t3 = setTimeout(() => setPhase('done'), 900)
    const t4 = setTimeout(() => onComplete(), 1200)
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); clearTimeout(t4) }
  }, [skip, onComplete])

  return (
    <motion.div
      onClick={() => setSkip(true)}
      className="fixed inset-0 z-[100] flex items-center justify-center chat-bg cursor-pointer"
      exit={{ opacity: 0 }}
    >
      <AnimatePresence>
        {phase !== 'done' && (
          <div className="text-center">
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 200, damping: 15 }}
              className="w-16 h-16 mx-auto mb-4 rounded-2xl overflow-hidden bg-gray-100 flex items-center justify-center shadow-sm"
            >
              <img src={logoSrc} alt="Logo" className="w-full h-full object-cover" />
            </motion.div>
            {phase !== 'logo' && (
              <motion.h1
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.3 }}
                className="text-xl font-semibold text-ios-text-primary"
              >
                Your Agent
              </motion.h1>
            )}
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
