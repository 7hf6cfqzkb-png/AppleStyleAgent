import { memo } from 'react'
import { motion } from 'framer-motion'
import type { Message } from '../types'
import ThinkingBlock from './ThinkingBlock'
import TextBlock from './TextBlock'

interface Props {
  message: Message
}

// Memoised: a streaming turn replaces one message object per frame, but the
// rest of the transcript keeps its identity.  Without this every reasoning
// frame re-rendered the entire conversation.
function AssistantMessage({ message }: Props) {
  const isThinking = message.type === 'thinking'

  if (isThinking) {
    return (
      <ThinkingBlock
        text={message.text}
        chunks={message.chunks}
        chars={message.chars}
        preview={message.preview}
      />
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, x: -16, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      className="flex justify-start px-4 py-0.5"
    >
      <div className="max-w-[85%] px-4 py-1.5 text-ios-text-primary min-w-0 break-words">
        {(message.type === 'assistant' || message.type === 'error') && (
          <TextBlock text={message.text || message.message || ''} />
        )}
        {message.type === 'error' && message.costUsd && (
          <p className="text-ui-caption text-red-400 mt-1">
            Cost: ${message.costUsd.toFixed(2)}
          </p>
        )}
      </div>
    </motion.div>
  )
}

export default memo(AssistantMessage)
