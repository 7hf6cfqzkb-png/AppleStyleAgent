import { X, Plus, Trash2, Edit3, Check, Globe, GitBranch, Upload } from 'lucide-react'
import { motion } from 'framer-motion'
import { useConfigStore } from '../store'
import { useState, useRef, useCallback } from 'react'
import type { ModelProfile } from '../types'
import { THEME_OPTIONS, THEME_CATEGORIES } from '../data/themes'

interface Props {
  open: boolean
  onClose: () => void
}

const PERMISSION_OPTIONS: { mode: string; label: string }[] = [
  { mode: 'default', label: 'Default' },
  { mode: 'acceptEdits', label: 'Accept Edits' },
  { mode: 'bypassPermissions', label: 'Super Power' },
  { mode: 'plan', label: 'Plan Only' },
]

export default function SettingsPanel({ open: _open, onClose }: Props) {
  const {
    profiles, activeProfileId, setActiveProfile,
    addProfile, updateProfile, removeProfile,
    settings, updateSettings, setPermissionMode, setThemeId, setCustomBackgroundImage,
  } = useConfigStore()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: '', modelId: '', apiKey: '', baseUrl: '' })

  const isDefault = (id: string) => id.startsWith('__')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const [activeCategory, setActiveCategory] = useState<string>(
    THEME_OPTIONS.find((t) => t.id === settings.themeId)?.category ?? 'landscape'
  )
  const [isUploading, setIsUploading] = useState(false)

  const resizeAndStoreImage = useCallback((file: File) => {
    setIsUploading(true)
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const maxW = 1920
        const scale = Math.min(1, maxW / img.width)
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.80)
        setCustomBackgroundImage(dataUrl)
        setThemeId('custom')
        setIsUploading(false)
      }
      img.onerror = () => setIsUploading(false)
      img.src = reader.result as string
    }
    reader.onerror = () => setIsUploading(false)
    reader.readAsDataURL(file)
  }, [setCustomBackgroundImage, setThemeId])

  const handleFilePick = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const startEdit = (p: ModelProfile) => {
    setForm({ name: p.name, modelId: p.modelId, apiKey: p.apiKey || '', baseUrl: p.baseUrl || '' })
    setEditingId(p.id)
    setAdding(false)
  }

  const startAdd = () => {
    setForm({ name: '', modelId: '', apiKey: '', baseUrl: '' })
    setAdding(true)
    setEditingId(null)
  }

  const handleSave = () => {
    if (!form.name.trim() || !form.modelId.trim()) return
    if (editingId) {
      updateProfile(editingId, {
        name: form.name.trim(),
        modelId: form.modelId.trim(),
        apiKey: form.apiKey.trim() || undefined,
        baseUrl: form.baseUrl.trim() || undefined,
      })
      setEditingId(null)
    } else {
      addProfile({
        id: `custom_${Date.now().toString(36)}`,
        name: form.name.trim(),
        modelId: form.modelId.trim(),
        apiKey: form.apiKey.trim() || undefined,
        baseUrl: form.baseUrl.trim() || undefined,
      })
      setAdding(false)
    }
    setForm({ name: '', modelId: '', apiKey: '', baseUrl: '' })
  }

  const handleCancel = () => {
    setEditingId(null)
    setAdding(false)
    setForm({ name: '', modelId: '', apiKey: '', baseUrl: '' })
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSave()
    if (e.key === 'Escape') handleCancel()
  }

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
        className="glass-panel rounded-2xl w-[480px] max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4" style={{ borderBottom: '0.5px solid rgba(0,0,0,0.08)' }}>
          <h2 className="text-ui-title">Settings</h2>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-white/10 transition-colors">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="px-6 py-4 space-y-6">
          {/* Model Profiles */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Model Profiles</h3>
            <div className="space-y-2">
              {profiles.map((p) => (
                <div key={p.id}>
                  {editingId === p.id ? (
                    <ProfileForm
                      form={form}
                      setForm={setForm}
                      onSave={handleSave}
                      onCancel={handleCancel}
                      onKeyDown={handleKeyDown}
                    />
                  ) : (
                    <div
                      onClick={() => setActiveProfile(p.id)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all glass-item ${
                        p.id === activeProfileId ? 'glass-item-active' : ''
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="text-ui-caption text-ios-text-primary truncate">{p.name}</div>
                        <div className="text-[10px] text-ios-text-secondary font-mono truncate">{p.modelId}</div>
                        {p.baseUrl && (
                          <div className="text-[9px] text-ios-text-secondary opacity-50 truncate mt-0.5">{p.baseUrl}</div>
                        )}
                      </div>
                      {!isDefault(p.id) && (
                        <>
                          <button
                            onClick={(e) => { e.stopPropagation(); startEdit(p) }}
                            className="p-1 text-ios-text-secondary hover:text-ios-text-primary transition-colors"
                          >
                            <Edit3 size={12} strokeWidth={1.5} />
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); removeProfile(p.id) }}
                            className="p-1 text-ios-text-secondary hover:text-red-400 transition-colors"
                          >
                            <Trash2 size={12} strokeWidth={1.5} />
                          </button>
                        </>
                      )}
                      {isDefault(p.id) && (
                        <span className="text-[9px] text-ios-text-secondary opacity-40">built-in</span>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {adding ? (
                <ProfileForm
                  form={form}
                  setForm={setForm}
                  onSave={handleSave}
                  onCancel={handleCancel}
                  onKeyDown={handleKeyDown}
                />
              ) : (
                <button
                  onClick={startAdd}
                  className="flex items-center gap-2 w-full px-3 py-2.5 rounded-xl text-ui-caption
                             glass-item text-ios-text-secondary transition-all duration-150"
                >
                  <Plus size={14} strokeWidth={1.5} />
                  Add Profile
                </button>
              )}
            </div>
          </section>

          {/* Permission Mode */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Permission</h3>
            <div className="flex gap-2">
              {PERMISSION_OPTIONS.map(({ mode, label }) => (
                <button
                  key={mode}
                  onClick={() => setPermissionMode(mode as typeof settings.permissionMode)}
                  className={`px-3 py-1.5 rounded-lg text-ui-caption transition-all ${
                    settings.permissionMode === mode
                      ? 'bg-white/20 text-ios-text-primary'
                      : 'glass-item text-ios-text-secondary'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          {/* Appearance — Image Theme Picker */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Appearance</h3>

            {/* Category tabs */}
            <div className="flex gap-1.5 mb-3">
              {THEME_CATEGORIES.map(({ id, label }) => (
                <button
                  key={id}
                  onClick={() => setActiveCategory(id)}
                  className={`px-3 py-1.5 rounded-lg text-ui-caption transition-all ${
                    activeCategory === id
                      ? 'bg-white/20 text-ios-text-primary'
                      : 'glass-item text-ios-text-secondary'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Theme thumbnails */}
            {activeCategory === 'custom' ? (
              <div className="space-y-3">
                {/* Hidden file input */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) resizeAndStoreImage(file)
                    e.target.value = ''
                  }}
                />

                <button
                  onClick={handleFilePick}
                  disabled={isUploading}
                  className="flex items-center gap-2 w-full px-4 py-3 rounded-xl glass-item
                             text-ui-body text-ios-text-secondary hover:text-ios-text-primary transition-all"
                >
                  {isUploading ? (
                    <>
                      <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                      Processing...
                    </>
                  ) : (
                    <>
                      <Upload size={15} strokeWidth={1.5} />
                      Choose Image from File Manager
                    </>
                  )}
                </button>

                {settings.customBackgroundImage && settings.themeId === 'custom' && (
                  <div className="relative rounded-xl overflow-hidden glass-item">
                    <img
                      src={settings.customBackgroundImage}
                      alt="Custom background"
                      className="w-full h-24 object-cover"
                    />
                    <div className="absolute bottom-2 left-2 text-[10px] text-white/70 bg-black/40 px-2 py-0.5 rounded-full">
                      Current custom image
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {THEME_OPTIONS.filter((t) => t.category === activeCategory).map((theme) => (
                  <button
                    key={theme.id}
                    onClick={() => setThemeId(theme.id)}
                    className={`relative rounded-xl overflow-hidden transition-all group ${
                      settings.themeId === theme.id
                        ? 'ring-2 ring-white/40 shadow-lg'
                        : 'ring-1 ring-white/10 hover:ring-white/25'
                    }`}
                  >
                    <img
                      src={theme.thumbnailUrl}
                      alt={theme.label}
                      className="w-full h-20 object-cover"
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-black/10 group-hover:bg-black/5 transition-colors" />
                    <div className="absolute bottom-1.5 left-2 text-[10px] text-white/90 bg-black/35 px-2 py-0.5 rounded-full">
                      {theme.label}
                    </div>
                    {settings.themeId === theme.id && (
                      <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-white/90 flex items-center justify-center">
                        <Check size={10} strokeWidth={2.5} className="text-black/70" />
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* Active theme indicator when custom image is in use */}
            {settings.themeId === 'custom' && activeCategory !== 'custom' && (
              <p className="text-[10px] text-ios-text-secondary mt-2">
                Custom image in use. Switch to Custom tab to change or remove it.
              </p>
            )}
          </section>

          {/* Tools */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Tools</h3>
            <div className="space-y-2">
              <label className="flex items-center gap-3 px-3 py-2 rounded-xl glass-item text-ui-body text-ios-text-primary">
                <input
                  type="checkbox"
                  checked={settings.gitlabEnabled}
                  onChange={(e) => updateSettings({ gitlabEnabled: e.target.checked })}
                  className="rounded"
                />
                <GitBranch size={14} strokeWidth={1.5} />
                GitLab
              </label>
              <label className="flex items-center gap-3 px-3 py-2 rounded-xl glass-item text-ui-body text-ios-text-primary">
                <input
                  type="checkbox"
                  checked={settings.browserEnabled}
                  onChange={(e) => updateSettings({ browserEnabled: e.target.checked })}
                  className="rounded"
                />
                <Globe size={14} strokeWidth={1.5} />
                Browser
              </label>
            </div>
          </section>

          {/* Budget */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Budget</h3>
            <div className="grid grid-cols-2 gap-3">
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
        </div>
      </motion.div>
    </motion.div>
  )
}

/** Inline form for adding/editing a model profile */
function ProfileForm({
  form, setForm, onSave, onCancel, onKeyDown,
}: {
  form: { name: string; modelId: string; apiKey: string; baseUrl: string }
  setForm: (f: typeof form) => void
  onSave: () => void
  onCancel: () => void
  onKeyDown: (e: React.KeyboardEvent) => void
}) {
  return (
    <div className="space-y-2 p-3 rounded-xl glass-item">
      <input
        type="text"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Display name (e.g. My DeepSeek)"
        className="w-full bg-white/5 rounded-lg px-3 py-2 text-ui-caption text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
        autoFocus
      />
      <input
        type="text"
        value={form.modelId}
        onChange={(e) => setForm({ ...form, modelId: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Model ID (e.g. deepseek-v4-pro)"
        className="w-full bg-white/5 rounded-lg px-3 py-2 text-ui-caption text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
      />
      <input
        type="password"
        value={form.apiKey}
        onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="API Key (optional, overrides global)"
        className="w-full bg-white/5 rounded-lg px-3 py-2 text-ui-caption text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
      />
      <input
        type="text"
        value={form.baseUrl}
        onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Base URL (optional, overrides global)"
        className="w-full bg-white/5 rounded-lg px-3 py-2 text-ui-caption text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20"
      />
      <div className="flex gap-2">
        <button
          onClick={onSave}
          disabled={!form.name.trim() || !form.modelId.trim()}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 text-ui-caption text-ios-text-primary hover:bg-white/25 disabled:opacity-30 transition-colors"
        >
          <Check size={14} strokeWidth={1.5} />
          Save
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-2 rounded-lg text-ui-caption text-ios-text-secondary hover:text-ios-text-primary transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
