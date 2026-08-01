import { X, FileText, RefreshCw } from 'lucide-react'
import { motion } from 'framer-motion'
import { useConfigStore } from '../store'
import ModelSwitcher from './ModelSwitcher'

interface Props {
  open: boolean
  onClose: () => void
}

export default function SettingsPanel({ open, onClose }: Props) {
  const { settings, updateSettings } = useConfigStore()

  if (!open) return null

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 300, damping: 25 }}
        className="glass-panel rounded-2xl w-[420px] max-h-[80vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-ios-border">
          <h2 className="text-ui-title">Settings</h2>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-white/10 transition-colors">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-4 space-y-6">
          {/* API Section */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">API</h3>
            <div className="space-y-3">
              <label className="block text-ui-caption text-ios-text-secondary">
                API Key
                <input
                  type="password"
                  value={settings.anthropicApiKey || ''}
                  onChange={(e) => updateSettings({ anthropicApiKey: e.target.value })}
                  className="mt-1 w-full bg-white/5 rounded-lg px-3 py-2 text-ui-body text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
                  placeholder="sk-..."
                />
              </label>
              <label className="block text-ui-caption text-ios-text-secondary">
                Base URL
                <input
                  type="text"
                  value={settings.anthropicBaseUrl || ''}
                  onChange={(e) => updateSettings({ anthropicBaseUrl: e.target.value })}
                  className="mt-1 w-full bg-white/5 rounded-lg px-3 py-2 text-ui-body text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
                  placeholder="https://api.anthropic.com"
                />
              </label>
              <div>
                <span className="text-ui-caption text-ios-text-secondary">Model</span>
                <div className="mt-1">
                  <ModelSwitcher />
                </div>
              </div>
            </div>
          </section>

          {/* Budget Section */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Budget</h3>
            <div className="space-y-3">
              <label className="block text-ui-caption text-ios-text-secondary">
                Max Budget (USD)
                <input
                  type="number"
                  value={settings.maxBudgetUsd || ''}
                  onChange={(e) => updateSettings({ maxBudgetUsd: parseFloat(e.target.value) || undefined })}
                  className="mt-1 w-full bg-white/5 rounded-lg px-3 py-2 text-ui-body text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
                  placeholder="10.00"
                />
              </label>
              <label className="block text-ui-caption text-ios-text-secondary">
                Max Turns
                <input
                  type="number"
                  value={settings.maxTurns || ''}
                  onChange={(e) => updateSettings({ maxTurns: parseInt(e.target.value) || undefined })}
                  className="mt-1 w-full bg-white/5 rounded-lg px-3 py-2 text-ui-body text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
                  placeholder="50"
                />
              </label>
            </div>
          </section>

          {/* Tools Section */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Tools</h3>
            <div className="space-y-2">
              <label className="flex items-center gap-3 text-ui-body text-ios-text-primary">
                <input
                  type="checkbox"
                  checked={settings.gitlabEnabled}
                  onChange={(e) => updateSettings({ gitlabEnabled: e.target.checked })}
                  className="rounded"
                />
                GitLab
              </label>
              <label className="flex items-center gap-3 text-ui-body text-ios-text-primary">
                <input
                  type="checkbox"
                  checked={settings.browserEnabled}
                  onChange={(e) => updateSettings({ browserEnabled: e.target.checked })}
                  className="rounded"
                />
                Browser
              </label>
            </div>
          </section>

          {/* Actions */}
          <section className="space-y-2 pt-2 border-t border-ios-border">
            <button className="flex items-center gap-2 w-full px-3 py-2.5 rounded-lg text-ui-body text-ios-text-primary hover:bg-white/5 transition-colors">
              <FileText size={16} strokeWidth={1.5} />
              Open Config File
            </button>
            <button className="flex items-center gap-2 w-full px-3 py-2.5 rounded-lg text-ui-body text-ios-text-primary hover:bg-white/5 transition-colors">
              <RefreshCw size={16} strokeWidth={1.5} />
              Reload Config
            </button>
          </section>
        </div>
      </motion.div>
    </motion.div>
  )
}
