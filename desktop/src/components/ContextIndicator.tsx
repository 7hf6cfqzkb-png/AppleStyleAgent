interface TokenStats {
  last_request: { input: number; output: number; cache_read: number; cache_write: number }
  session_total: { input: number; output: number; cache_read: number; cache_write: number }
  daily: { input: number; output: number }
  weekly: { input: number; output: number }
  monthly: { input: number; output: number }
  cache_hit_rate: number
  // Scope marker from the backend: "session" vs "all_sessions" per field.
  scope?: Record<string, string>
}

interface Props {
  tokenStats: TokenStats | null
}

function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

export default function ContextIndicator({ tokenStats }: Props) {
  const s = tokenStats
  if (!s) return null

  const sessionTotal = s.session_total.input + s.session_total.output
  const lastTotal = s.last_request.input + s.last_request.output
  const hitPct = s.cache_hit_rate ? `${(s.cache_hit_rate * 100).toFixed(0)}%` : '—'

  return (
    <div className="flex items-center gap-2 text-ui-caption text-ios-text-secondary" title={
      `最近请求: ${fmt(lastTotal)} tokens\n` +
      `本会话: ${fmt(sessionTotal)} tokens\n` +
      `缓存命中: ${hitPct}\n` +
      `今日（全部会话）: ${fmt(s.daily.input + s.daily.output)}\n` +
      `本周（全部会话）: ${fmt(s.weekly.input + s.weekly.output)}\n` +
      `本月（全部会话）: ${fmt(s.monthly.input + s.monthly.output)}`
    }>
      <span className="tabular-nums">{fmt(sessionTotal)}</span>
    </div>
  )
}
