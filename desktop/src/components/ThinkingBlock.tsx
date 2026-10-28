import { useState } from 'react'

interface Props {
  text?: string
  /**
   * Reasoning arrives as many small chunks. They are joined only when the
   * block is expanded — joining on every frame was the O(n²) hot path.
   */
  chunks?: string[]
}

export default function ThinkingBlock({ text, chunks }: Props) {
  const [expanded, setExpanded] = useState(false)

  const hasContent = Boolean(text) || Boolean(chunks && chunks.length > 0)
  if (!hasContent) return null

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
          {chunks && chunks.length > 0 ? chunks.join('') : text}
        </span>
      )}
    </span>
  )
}