import { Square } from 'lucide-react'

interface Props {
  onClick: () => void
}

export default function StopButton({ onClick }: Props) {
  return (
    <button
      onClick={onClick}
      className="flex items-center justify-center w-8 h-8 rounded-full glass-item text-ios-text-primary hover:bg-red-100/40 transition-all"
      aria-label="Stop generation"
    >
      <Square size={12} strokeWidth={1.5} fill="currentColor" />
    </button>
  )
}
