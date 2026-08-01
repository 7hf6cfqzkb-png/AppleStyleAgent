import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'

interface ToastData {
  id: string
  message: string
  type: 'info' | 'error' | 'success'
}

let addToastFn: ((t: ToastData) => void) | null = null

export function showToast(message: string, type: ToastData['type'] = 'info') {
  addToastFn?.({ id: Date.now().toString(), message, type })
}

export default function Toast() {
  const [toasts, setToasts] = useState<ToastData[]>([])

  useEffect(() => {
    addToastFn = (t) => {
      setToasts((prev) => [...prev, t])
      setTimeout(() => {
        setToasts((prev) => prev.filter((x) => x.id !== t.id))
      }, 4000)
    }
    return () => { addToastFn = null }
  }, [])

  return (
    <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            className={`glass-panel px-4 py-2.5 rounded-ios flex items-center gap-3 text-ui-body ${
              t.type === 'error' ? 'text-red-300' : t.type === 'success' ? 'text-green-300' : 'text-ios-text-primary'
            }`}
          >
            <span>{t.message}</span>
            <button onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}>
              <X size={14} strokeWidth={1.5} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
