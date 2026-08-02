import { useState } from 'react'

interface Props {
  text: string
}

export default function ThinkingBlock({ text }: Props) {
  const [expanded, setExpanded] = useState(false)

  if (!text) return null

  return (
    <span className="inline">
      <button
        onClick={() => setExpanded(!expanded)}
        className="inline text-[10px] italic text-ios-text-secondary opacity-40 hover:opacity-70 align-baseline"
      >
        thinking…
      </button>
      {expanded && (
        <span className="text-[10px] text-ios-text-secondary opacity-50 italic ml-1">
          {text}
        </span>
      )}
    </span>
  )
}
