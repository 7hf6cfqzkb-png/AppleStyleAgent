import { useState } from 'react'
import { Wrench, CheckCircle2, XCircle, Loader2, ChevronDown, ChevronRight } from 'lucide-react'
import type { ToolCall } from '../types'

interface Props {
  toolCall: ToolCall
}

const statusIcon = (status: ToolCall['status']) => {
  switch (status) {
    case 'running':
      return <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
    case 'success':
      return <CheckCircle2 size={14} strokeWidth={1.5} className="text-green-400" />
    case 'error':
      return <XCircle size={14} strokeWidth={1.5} className="text-red-400" />
    default:
      return <Wrench size={14} strokeWidth={1.5} />
  }
}

export default function ToolCallBlock({ toolCall }: Props) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="my-1">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 text-ui-caption text-ios-text-secondary hover:text-ios-text-primary transition-colors"
      >
        {expanded ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
        {statusIcon(toolCall.status)}
        <span className="font-mono text-ui-code">{toolCall.tool}</span>
      </button>
      {expanded && (
        <div className="mt-1 pl-7 text-ui-code text-ios-text-secondary whitespace-pre-wrap break-all">
          <div className="opacity-60">Input: {JSON.stringify(toolCall.input, null, 2)}</div>
          {toolCall.output && <div className="mt-1 opacity-80">Output: {toolCall.output}</div>}
        </div>
      )}
    </div>
  )
}
