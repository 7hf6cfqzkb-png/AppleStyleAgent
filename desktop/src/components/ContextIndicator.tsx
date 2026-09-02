interface TokenStats {
  last_request: { input: number; output: number }
  session_total: { input: number; output: number }
  daily: { input: number; output: number }
  weekly: { input: number; output: number }
  monthly: { input: number; output: number }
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

  return (
    <div className="flex items-center gap-2 text-ui-caption text-ios-text-secondary" title={
      `最近请求: ${fmt(lastTotal)} tokens\n` +
      `本会话: ${fmt(sessionTotal)} tokens\n` +
      `今日: ${fmt(s.daily.input + s.daily.output)}\n` +
      `本周: ${fmt(s.weekly.input + s.weekly.output)}\n` +
      `本月: ${fmt(s.monthly.input + s.monthly.output)}`
    }>
      <span className="tabular-nums">{fmt(sessionTotal)}</span>
    </div>
  )
}
