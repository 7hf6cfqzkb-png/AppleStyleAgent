import { Square } from 'lucide-react'

interface Props {
  onClick: () => void
}

export default function StopButton({ onClick }: Props) {
  return (
    <button
      onClick={onClick}
      className="flex items-center justify-center w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 transition-colors"
      aria-label="Stop generation"
    >
      <Square size={12} strokeWidth={1.5} fill="currentColor" />
    </button>
  )
}
