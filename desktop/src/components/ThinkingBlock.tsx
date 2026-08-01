import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

interface Props {
  text: string
}

export default function ThinkingBlock({ text }: Props) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="my-1">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 text-ui-caption text-ios-text-secondary hover:text-ios-text-primary transition-colors"
      >
        {expanded ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
        Thinking
      </button>
      {expanded && (
        <div className="mt-1 pl-5 text-ui-caption text-ios-text-secondary whitespace-pre-wrap border-l border-ios-border">
          {text}
        </div>
      )}
    </div>
  )
}
