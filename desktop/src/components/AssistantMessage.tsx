import type { Message } from '../types'
import ThinkingBlock from './ThinkingBlock'
import TextBlock from './TextBlock'

interface Props {
  message: Message
}

export default function AssistantMessage({ message }: Props) {
  return (
    <div className="flex justify-start px-4 py-2">
      <div className="max-w-[85%] px-4 py-3 text-white">
        {message.type === 'thinking' && <ThinkingBlock text={message.text || ''} />}
        {(message.type === 'assistant' || message.type === 'error') && (
          <TextBlock text={message.text || message.message || ''} />
        )}
        {message.type === 'error' && message.costUsd && (
          <p className="text-ui-caption text-red-400 mt-1">
            Cost: ${message.costUsd.toFixed(2)}
          </p>
        )}
      </div>
    </div>
  )
}
