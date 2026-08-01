import type { Message } from '../types'

interface Props {
  message: Message
}

export default function UserMessage({ message }: Props) {
  return (
    <div className="flex justify-end px-4 py-2">
      <div className="glass-bubble max-w-[75%] px-4 py-3 text-ui-body leading-relaxed text-white bg-white/15">
        {message.text}
      </div>
    </div>
  )
}
