import { memo } from 'react'
import { motion } from 'framer-motion'
import type { Message } from '../types'

interface Props {
  message: Message
}

// See AssistantMessage: default export is memoised so streaming frames only
// re-render the message they touch.
function UserMessage({ message }: Props) {
  return (
    <motion.div
      initial={{ opacity: 0, x: 20, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      className="flex justify-end px-4 py-1.5"
    >
      <div className="glass-bubble max-w-[75%] px-4 py-2.5 text-ui-body leading-relaxed text-ios-text-primary break-words">
        {message.text}
      </div>
    </motion.div>
  )
}

export default memo(UserMessage)
