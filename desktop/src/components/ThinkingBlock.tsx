import { useState } from 'react'

interface Props {
  text?: string
  /**
   * Reasoning arrives as many small chunks. They are joined only when the
   * block is expanded — joining on every frame was the O(n²) hot path.
   */
  chunks?: string[]
  /**
   * True reasoning length. Reasoning is persisted (and, by default,
   * streamed) as a length + preview rather than the whole text; the block
   * must still be able to say how much there was.
   */
  chars?: number
  /** Tail preview of the latest delta. */
  preview?: string
}

export default function ThinkingBlock({ text, chunks, chars, preview }: Props) {
  const [expanded, setExpanded] = useState(false)

  const content = chunks && chunks.length > 0 ? chunks.join('') : (text || '')
  const hasContent =
    Boolean(content) || Boolean(preview) || (typeof chars === 'number' && chars > 0)
  if (!hasContent) return null

  // Collapsed: the tail is the part the user just "saw" being produced.
  // When only meta frames arrive, `preview` is the only text we have.
  const tail = (content || preview || '').slice(-60)

  return (
    <span className="inline">
      <button
        onClick={() => setExpanded(!expanded)}
        className="inline text-[10px] italic text-ios-text-secondary opacity-40 hover:opacity-70 align-baseline"
      >
        thinking…
        {typeof chars === 'number' && chars > 0 && (
          <span className="ml-1 opacity-70">· {chars.toLocaleString()} 字符</span>
        )}
      </button>
      {!expanded && tail && (
        <span className="ml-1 text-[10px] italic text-ios-text-secondary opacity-30 truncate max-w-[200px] inline-block align-bottom">
          — {tail}
        </span>
      )}
      {expanded && (
        <span className="text-[10px] text-ios-text-secondary opacity-50 italic ml-1">
          {content || preview || ''}
        </span>
      )}
    </span>
  )
}