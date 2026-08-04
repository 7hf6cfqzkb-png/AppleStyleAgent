import { useEffect, useState, type ReactNode } from 'react'
import { KeyRound, Copy, Check } from 'lucide-react'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

interface Props {
  children: ReactNode
}

/**
 * Startup license gate. On mount it asks the backend whether this machine
 * is activated. While unactivated it renders a full-screen activation card
 * (machine code + license entry) and blocks the app; once activated the
 * children mount normally.
 */
export default function LicenseGate({ children }: Props) {
  const [status, setStatus] = useState<'loading' | 'active' | 'locked'>('loading')
  const [machineCode, setMachineCode] = useState('')
  const [licenseInput, setLicenseInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/license/status`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return
        setMachineCode(d.machine_code || '')
        setStatus(d.activated ? 'active' : 'locked')
      })
      .catch(() => {
        // Backend unreachable — don't brick the app on a network blip;
        // fall through to locked with a retryable message.
        if (!cancelled) setStatus('locked')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(machineCode)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // clipboard unavailable — user can select the text manually
    }
  }

  const activate = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch(`${API_BASE}/license/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ license: licenseInput }),
      })
      const d = await r.json()
      if (d.ok) {
        setStatus('active')
      } else {
        setError('授权码无效，请核对后重试')
      }
    } catch {
      setError('无法连接后端，请确认服务已启动')
    } finally {
      setBusy(false)
    }
  }

  if (status === 'loading') return null
  if (status === 'active') return <>{children}</>

  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50 backdrop-blur-md">
      <div className="glass-panel rounded-2xl p-8 max-w-md w-[92%] shadow-2xl">
        <div className="flex items-center gap-2 mb-1">
          <KeyRound size={18} strokeWidth={1.5} className="text-ios-text-secondary" />
          <h2 className="text-ui-title font-semibold text-ios-text-primary">软件授权</h2>
        </div>
        <p className="text-ui-caption text-ios-text-secondary mb-5">
          此副本尚未激活。请将下方机器码发送给管理员获取授权码。
        </p>

        <label className="block text-ui-caption text-ios-text-secondary mb-1">机器码</label>
        <div className="flex items-center gap-2 mb-5">
          <code className="flex-1 px-3 py-2 rounded-xl glass-item text-ui-body text-ios-text-primary font-mono tracking-wide select-all">
            {machineCode || '—'}
          </code>
          <button
            onClick={copyCode}
            title="复制机器码"
            className="flex items-center justify-center w-9 h-9 rounded-xl glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all"
          >
            {copied ? <Check size={15} strokeWidth={2} className="text-green-500" /> : <Copy size={15} strokeWidth={1.5} />}
          </button>
        </div>

        <label className="block text-ui-caption text-ios-text-secondary mb-1">授权码</label>
        <input
          value={licenseInput}
          onChange={(e) => setLicenseInput(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          className="w-full px-3 py-2 mb-2 rounded-xl glass-item text-ui-body text-ios-text-primary font-mono tracking-wide outline-none focus:ring-1 focus:ring-blue-400/40"
        />
        {error && <p className="text-ui-caption text-red-500 mb-2">{error}</p>}

        <button
          onClick={activate}
          disabled={busy || !licenseInput.trim()}
          className="w-full py-2.5 rounded-xl glass-item-active text-ui-body font-medium text-ios-text-primary
                     disabled:opacity-40 transition-all"
        >
          {busy ? '验证中…' : '激活'}
        </button>
      </div>
    </div>
  )
}
