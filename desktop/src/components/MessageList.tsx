import { useEffect, useRef, useState, useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useChatStore } from '../store'
import type { Message } from '../types'
import { messagePreview } from '../utils/messageText'
import UserMessage from './UserMessage'
import AssistantMessage from './AssistantMessage'

/**
 * Order by turn identity, then by backend sequence within the turn.
 *
 * Legacy rows (written before turn identity existed) keep their arrival order
 * and stay ahead of every turn — they are never reordered or backfilled.
 * A frame for an older turn can arrive after a newer question was accepted;
 * without this the previous turn's tail would render *below* the new question.
 */
export function orderMessages(messages: Message[]): Message[] {
  if (messages.length < 2) return messages

  // Phase 1: stable sort by turn, legacy (null) rows first in arrival order.
  // Live frames are appended in arrival order, so within a turn this is
  // already the truth.
  const ordered = messages
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const at = a.m.turnId ?? -1
      const bt = b.m.turnId ?? -1
      return at === bt ? a.i - b.i : at - bt
    })
    .map(({ m }) => m)

  // Phase 2: a turn read back from the backend carries `seq`; honour it for
  // that run only. Runs with any live (seq-less) message keep arrival order —
  // mixing the two keys is not a consistent ordering.
  let start = 0
  for (let end = 1; end <= ordered.length; end++) {
    const boundary = end === ordered.length
      || ordered[end].turnId !== ordered[start].turnId
    if (!boundary) continue
    const run = ordered.slice(start, end)
    if (run.length > 1 && run.every((m) => m.seq != null)) {
      run.sort((a, b) => (a.seq as number) - (b.seq as number))
      for (let k = 0; k < run.length; k++) ordered[start + k] = run[k]
    }
    start = end
  }
  return ordered
}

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

/** Distance from the bottom (px) that still counts as "following the tail". */
const STICK_BOTTOM_PX = 80

export default function MessageList() {
  const messages = useChatStore((s) => s.messages)
  const streaming = useChatStore((s) => s.streaming)
  const containerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  // Kept in a ref so the "new message" effect does not depend on scroll
  // state (a dependency would mark every scroll-up as new content).
  const atBottomRef = useRef(true)
  const [hasNew, setHasNew] = useState(false)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = () => {
      const near =
        el.scrollHeight - el.scrollTop - el.clientHeight < STICK_BOTTOM_PX
      atBottomRef.current = near
      if (near) setHasNew(false)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (atBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    } else {
      // The user is reading earlier output — never yank the viewport.
      setHasNew(true)
    }
  }, [messages])

  const scrollToBottom = () => {
    atBottomRef.current = true
    setHasNew(false)
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  // Turner ordering first, then collapse consecutive thinking lines into
  // foldable groups.
  const ordered = useMemo(() => orderMessages(messages), [messages])
  const grouped = useMemo(() => groupMessages(ordered), [ordered])

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-y-auto py-4 px-2 space-y-0 min-w-0 message-list-container"
    >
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
      {/* Float above the tail when output arrived while the user was
          reading earlier messages; the viewport is never yanked back. */}
      {hasNew && (
        <div className="sticky bottom-2 z-10 flex justify-center pointer-events-none">
          <button
            onClick={scrollToBottom}
            className="pointer-events-auto px-3 py-1 rounded-full text-[11px] glass-item text-ios-text-primary shadow"
          >
            ↓ 新消息
          </button>
        </div>
      )}
      <div ref={bottomRef} className="h-4" />
      {/* Show a thinking indicator immediately when streaming starts,
          before the first thinking block arrives from the backend.
          Bridges the 2s agent-creation gap so the UI never looks frozen. */}
      {streaming && ordered.length > 0 && ordered[ordered.length - 1].role === 'user' && (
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
  // Keep the last thinking content visible as a preview (prefix only — the
  // full chunk list is not joined while collapsed)
  const lastThinking = group.length > 0
    ? messagePreview(group[group.length - 1], 61)
    : ''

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
