import { useEffect, useRef, useState, useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useChatStore } from '../store'
import type { Message } from '../types'
import UserMessage from './UserMessage'
import AssistantMessage from './AssistantMessage'

/** Group consecutive thinking messages so they render as one foldable block. */
function groupMessages(messages: Message[]): (Message | Message[])[] {
  const result: (Message | Message[])[] = []
  let i = 0
  while (i < messages.length) {
    if (messages[i].type === 'thinking') {
      const group: Message[] = []
      while (i < messages.length && messages[i].type === 'thinking') {
        group.push(messages[i])
        i++
      }
      result.push(group)
    } else {
      result.push(messages[i])
      i++
    }
  }
  return result
}

export default function MessageList() {
  const messages = useChatStore((s) => s.messages)
  const streaming = useChatStore((s) => s.streaming)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Collapse consecutive thinking lines into foldable groups
  const grouped = useMemo(() => groupMessages(messages), [messages])

  return (
    <div className="flex-1 overflow-y-auto py-4 px-2 space-y-0 min-w-0 message-list-container">
      <AnimatePresence initial={false}>
        {grouped.map((item) => {
          if (Array.isArray(item)) {
            // Consecutive thinking group — render as one foldable block
            const group = item as Message[]
            return (
              <ThinkingGroup key={group[0].id} group={group} />
            )
          }
          const msg = item as Message
          if (msg.type === 'thinking') {
            return (
              <div key={msg.id} className="px-4">
                <AssistantMessage message={msg} />
              </div>
            )
          }
          return (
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
        })}
      </AnimatePresence>
      <div ref={bottomRef} className="h-4" />
      {/* Show a thinking indicator immediately when streaming starts,
          before the first thinking block arrives from the backend.
          Bridges the 2s agent-creation gap so the UI never looks frozen. */}
      {streaming && messages.length > 0 && messages[messages.length - 1].role === 'user' && (
        <div className="px-4 py-0.5">
          <span className="text-[10px] italic text-ios-text-secondary opacity-40">thinking…</span>
        </div>
      )}
    </div>
  )
}

/** Foldable wrapper for 2+ consecutive thinking messages. */
function ThinkingGroup({ group }: { group: Message[] }) {
  const [expanded, setExpanded] = useState(false)
  // Keep the last thinking content visible as a preview
  const lastThinking = group[group.length - 1]?.text || ''

  return (
    <div className="px-4 py-0.5">
      <button
        onClick={() => setExpanded(!expanded)}
        className="inline-flex items-center gap-1 text-[10px] italic text-ios-text-secondary opacity-40 hover:opacity-70 transition-opacity"
      >
        <span className="select-none">
          {expanded ? '▾' : '▸'}
        </span>
        <span>
          {group.length} thinking blocks
          {!expanded && lastThinking && (
            <span className="ml-1 opacity-60 truncate max-w-[200px] inline-block align-bottom">
              — {lastThinking.slice(0, 60)}{lastThinking.length > 60 ? '…' : ''}
            </span>
          )}
        </span>
      </button>
      {expanded && (
        <div className="mt-1 space-y-0">
          {group.map((msg) => (
            <div key={msg.id}>
              <AssistantMessage message={msg} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
