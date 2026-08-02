import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useChatStore } from '../store'
import UserMessage from './UserMessage'
import AssistantMessage from './AssistantMessage'

export default function MessageList() {
  const messages = useChatStore((s) => s.messages)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  return (
    <div className="flex-1 overflow-y-auto py-4 px-2 space-y-0 min-w-0 message-list-container">
      <AnimatePresence initial={false}>
        {messages.map((msg) =>
          msg.type === 'thinking' ? (
            <div key={msg.id} className="px-4">
              <AssistantMessage message={msg} />
            </div>
          ) : (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 350, damping: 28, mass: 0.8 }}
            >
              {msg.role === 'user' ? (
                <UserMessage message={msg} />
              ) : (
                <AssistantMessage message={msg} />
              )}
            </motion.div>
          )
        )}
      </AnimatePresence>
      <div ref={bottomRef} className="h-4" />
    </div>
  )
}
