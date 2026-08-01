interface Props {
  usedTokens: number
  maxTokens: number
}

export default function ContextIndicator({ usedTokens, maxTokens }: Props) {
  const pct = maxTokens > 0 ? Math.min((usedTokens / maxTokens) * 100, 100) : 0

  return (
    <div className="flex items-center gap-2 text-ui-caption text-ios-text-secondary">
      <div className="w-24 h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div
          className="h-full bg-white/40 rounded-full transition-all duration-300 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span>{usedTokens.toLocaleString()} / {maxTokens.toLocaleString()}</span>
    </div>
  )
}
