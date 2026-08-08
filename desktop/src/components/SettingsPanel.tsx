import { X, Plus, Trash2, Edit3, Check, Globe, GitBranch, Upload, Film, Heart, Play, Pause, RefreshCw, FolderOpen, Cpu } from 'lucide-react'
import { motion } from 'framer-motion'
import { useConfigStore } from '../store'
import { useGlassShine } from '../hooks/useGlassShine'
import { useState, useRef, useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { EMPTY_PROFILE_FORM, type ModelProfile, type ProfileFormData, type ThemeVariant, type DiscoveredTheme } from '../types'
import GlassSelect, { type GlassSelectOption } from './GlassSelect'
import {
  THEME_OPTIONS, THEME_CATEGORIES, getCategoryThemes,
  fetchFromNetwork, loadDiscoveredThemes, saveDiscoveredThemes,
  toggleFavorite as toggleFav,
} from '../data/themes'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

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
  const shineRef = useGlassShine()
  const {
    profiles, activeProfileId, setActiveProfile,
    addProfile, updateProfile, removeProfile,
    settings, updateSettings, setPermissionMode, setThinkingMode, setThemeId,
    setCustomBackgroundImage, setCustomBackgroundVideo,
    setThemeMode, setSlideshowInterval, setSlideshowCategory, setFavoriteIds,
  } = useConfigStore()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<ProfileFormData>(EMPTY_PROFILE_FORM)
  const [logsStatus, setLogsStatus] = useState<string | null>(null)

  const openLogs = useCallback(async () => {
    setLogsStatus(null)
    try {
      const r = await fetch(`${API_BASE}/diagnostics/logs-path`)
      if (!r.ok) throw new Error('backend unavailable')
      const { path } = await r.json() as { path: string }
      await invoke('open_path', { path })
    } catch {
      setLogsStatus('无法打开日志目录（仅打包后可用；后端需已启动）')
    }
  }, [])

  const isDefault = (id: string) => id.startsWith('__')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const [activeCategory, setActiveCategory] = useState<string>(
    THEME_OPTIONS.find((t) => t.id === settings.themeId)?.category ?? 'landscape'
  )
  const [isUploading, setIsUploading] = useState(false)
  const [discoveredThemes, setDiscoveredThemes] = useState<DiscoveredTheme[]>(loadDiscoveredThemes)
  const [isFetching, setIsFetching] = useState(false)
  const [fetchMsg, setFetchMsg] = useState('')

  const isFav = useCallback((id: string) => settings.favoriteIds.includes(id), [settings.favoriteIds])

  const handleToggleFav = useCallback((id: string) => {
    const next = toggleFav(id)
    setFavoriteIds(next)
  }, [setFavoriteIds])

  const handleFetch = useCallback(async () => {
    setIsFetching(true)
    setFetchMsg('Searching for award-winning photos...')
    try {
      const newThemes = await fetchFromNetwork(12, setFetchMsg)
      const existing = loadDiscoveredThemes()
      const existingIds = new Set(existing.map((t) => t.id))
      const merged = [...existing, ...newThemes.filter((t) => !existingIds.has(t.id))]
      saveDiscoveredThemes(merged)
      setDiscoveredThemes(merged)
      setFetchMsg(`Added ${newThemes.length} photos from the web`)
    } catch {
      setFetchMsg('Network error — try again later')
    } finally {
      setTimeout(() => { setIsFetching(false); setFetchMsg('') }, 2000)
    }
  }, [])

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

  const handleVideoFile = useCallback((file: File) => {
    setIsUploading(true)
    // Use FileReader for small files (< 50 MB) — blob URLs don't survive page reload
    if (file.size < 50 * 1024 * 1024) {
      const reader = new FileReader()
      reader.onload = () => {
        setCustomBackgroundVideo(reader.result as string)
        setThemeId('custom')
        setIsUploading(false)
      }
      reader.onerror = () => setIsUploading(false)
      reader.readAsDataURL(file)
    } else {
      // Large video: use ephemeral blob URL (won't persist across reload)
      const url = URL.createObjectURL(file)
      setCustomBackgroundVideo(url)
      setThemeId('custom')
      setIsUploading(false)
    }
  }, [setCustomBackgroundVideo, setThemeId])

  const handleFilePick = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleVideoPick = useCallback(() => {
    videoInputRef.current?.click()
  }, [])

  const startEdit = (p: ModelProfile) => {
    setForm({
      name: p.name,
      modelId: p.modelId,
      authToken: p.authToken || '',
      baseUrl: p.baseUrl || '',
      haikuModel: p.haikuModel || '',
      sonnetModel: p.sonnetModel || '',
      opusModel: p.opusModel || '',
      subagentModel: p.subagentModel || '',
      maxContextTokens: p.maxContextTokens != null ? String(p.maxContextTokens) : '',
    })
    setEditingId(p.id)
    setAdding(false)
  }

  const startAdd = () => {
    setForm(EMPTY_PROFILE_FORM)
    setAdding(true)
    setEditingId(null)
  }

  // Build the ModelProfile data (minus id) from the current form values.
  const formToProfile = () => ({
    name: form.name.trim(),
    modelId: form.modelId.trim(),
    authToken: form.authToken.trim() || undefined,
    baseUrl: form.baseUrl.trim() || undefined,
    haikuModel: form.haikuModel.trim() || undefined,
    sonnetModel: form.sonnetModel.trim() || undefined,
    opusModel: form.opusModel.trim() || undefined,
    subagentModel: form.subagentModel.trim() || undefined,
    maxContextTokens: form.maxContextTokens.trim()
      ? Number(form.maxContextTokens.trim())
      : undefined,
  })

  const handleSave = () => {
    if (!form.name.trim() || !form.modelId.trim()) return
    if (editingId) {
      updateProfile(editingId, formToProfile())
      setEditingId(null)
    } else {
      addProfile({ id: `custom_${Date.now().toString(36)}`, ...formToProfile() })
      setAdding(false)
    }
    setForm(EMPTY_PROFILE_FORM)
  }

  const handleCancel = () => {
    setEditingId(null)
    setAdding(false)
    setForm(EMPTY_PROFILE_FORM)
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
        ref={shineRef}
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

          {/* Thinking Mode */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Thinking Mode</h3>
            <div className="flex gap-2">
              {(['fast', 'pro'] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setThinkingMode(mode)}
                  className={`px-3 py-1.5 rounded-lg text-ui-caption transition-all ${
                    settings.thinkingMode === mode
                      ? 'bg-white/20 text-ios-text-primary'
                      : 'glass-item text-ios-text-secondary'
                  }`}
                >
                  {mode === 'pro' ? 'Pro (Deep)' : 'Fast'}
                </button>
              ))}
            </div>
          </section>

          {/* Appearance — Themes + Slideshow */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider">Appearance</h3>
              <div className="flex items-center gap-1.5">
                {/* Slideshow toggle */}
                <button
                  onClick={() => {
                    const next = settings.themeMode === 'slideshow' ? 'static' : 'slideshow'
                    setThemeMode(next)
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] transition-all ${
                    settings.themeMode === 'slideshow'
                      ? 'bg-white/20 text-ios-text-primary'
                      : 'glass-item text-ios-text-secondary'
                  }`}
                  title={settings.themeMode === 'slideshow' ? 'Stop slideshow' : 'Start slideshow'}
                >
                  {settings.themeMode === 'slideshow' ? <Pause size={11} /> : <Play size={11} />}
                  Slideshow
                </button>
                {/* Fetch from network */}
                <button
                  onClick={handleFetch}
                  disabled={isFetching}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] glass-item text-ios-text-secondary hover:text-ios-text-primary transition-all"
                  title="Fetch award-winning photos from the web"
                >
                  <RefreshCw size={11} className={isFetching ? 'animate-spin' : ''} />
                  Fetch
                </button>
              </div>
            </div>

            {/* Slideshow interval (visible when slideshow is on) */}
            {settings.themeMode === 'slideshow' && (
              <div className="mb-3 p-3 rounded-xl glass-item space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-ios-text-secondary flex-shrink-0">Change every</span>
                  <GlassSelect
                    size="sm"
                    value={String(settings.slideshowInterval)}
                    onChange={(v) => setSlideshowInterval(Number(v))}
                    options={[
                      { value: '15', label: '15 sec' },
                      { value: '30', label: '30 sec' },
                      { value: '60', label: '60 sec' },
                      { value: '120', label: '2 min' },
                      { value: '300', label: '5 min' },
                      { value: '600', label: '10 min' },
                    ]}
                    align="right"
                    className="w-24"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-ios-text-secondary flex-shrink-0">Category</span>
                  <GlassSelect
                    size="sm"
                    value={settings.slideshowCategory}
                    onChange={(v) => setSlideshowCategory(v as ThemeVariant)}
                    options={THEME_CATEGORIES.filter((c) => c.id !== 'custom').map((c) => ({
                      value: c.id,
                      label: c.label,
                    }))}
                    align="right"
                    className="w-32"
                  />
                </div>
              </div>
            )}

            {/* Fetch status */}
            {fetchMsg && (
              <p className="text-[10px] text-ios-text-secondary mb-2">{fetchMsg}</p>
            )}

            {/* Category tabs */}
            <div className="flex gap-1.5 mb-3 flex-wrap">
              {THEME_CATEGORIES.map(({ id, label }) => (
                <button
                  key={id}
                  onClick={() => {
                    if (id === 'custom') {
                      // Load latest discovered
                      setDiscoveredThemes(loadDiscoveredThemes())
                    }
                    setActiveCategory(id)
                  }}
                  className={`px-3 py-1.5 rounded-lg text-ui-caption transition-all whitespace-nowrap ${
                    activeCategory === id
                      ? 'bg-white/20 text-ios-text-primary'
                      : 'glass-item text-ios-text-secondary'
                  }`}
                >
                  {label}
                </button>
              ))}
              {/* Favorites tab — show if there are any */}
              {settings.favoriteIds.length > 0 && (
                <button
                  key="favorites"
                  onClick={() => setActiveCategory('favorites')}
                  className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-ui-caption transition-all ${
                    activeCategory === 'favorites'
                      ? 'bg-white/20 text-ios-text-primary'
                      : 'glass-item text-ios-text-secondary'
                  }`}
                >
                  <Heart size={11} />
                  {settings.favoriteIds.length}
                </button>
              )}
            </div>

            {/* Theme grid */}
            {activeCategory === 'favorites' ? (
              <FavoritesGrid
                favIds={settings.favoriteIds}
                activeId={settings.themeId}
                isFav={isFav}
                onSelect={setThemeId}
                onToggleFav={handleToggleFav}
              />
            ) : activeCategory === 'custom' ? (
              <div className="space-y-3">
                <input ref={fileInputRef} type="file" accept="image/*" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) resizeAndStoreImage(f); e.target.value = '' }} />
                <input ref={videoInputRef} type="file" accept="video/*" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleVideoFile(f); e.target.value = '' }} />
                <button onClick={handleFilePick} disabled={isUploading}
                  className="flex items-center gap-2 w-full px-4 py-3 rounded-xl glass-item text-ui-body text-ios-text-secondary hover:text-ios-text-primary transition-all">
                  <Upload size={15} strokeWidth={1.5} /> Choose Image from File Manager
                </button>
                <button onClick={handleVideoPick} disabled={isUploading}
                  className="flex items-center gap-2 w-full px-4 py-3 rounded-xl glass-item text-ui-body text-ios-text-secondary hover:text-ios-text-primary transition-all">
                  <Film size={15} strokeWidth={1.5} /> Choose Video from File Manager
                </button>
                {(settings.customBackgroundImage || settings.customBackgroundVideo) && (
                  <div className="relative rounded-xl overflow-hidden glass-item">
                    {settings.customBackgroundVideo ? (
                      <video src={settings.customBackgroundVideo} className="w-full h-24 object-cover" muted autoPlay loop playsInline />
                    ) : (
                      <img src={settings.customBackgroundImage} alt="Custom" className="w-full h-24 object-cover" />
                    )}
                    <div className="absolute bottom-2 left-2 text-[10px] text-white/70 bg-black/40 px-2 py-0.5 rounded-full">
                      Current custom {settings.customBackgroundVideo ? 'video' : 'image'}
                    </div>
                  </div>
                )}
                {/* Discovered themes */}
                {discoveredThemes.length > 0 && (
                  <>
                    <p className="text-[10px] text-ios-text-secondary">Discovered ({discoveredThemes.length})</p>
                    <div className="grid grid-cols-2 gap-2">
                      {discoveredThemes.map((dt) => (
                        <ThemeCard
                          key={dt.id}
                          id={dt.id}
                          label={dt.label}
                          thumb={dt.thumbnailUrl}
                          isVideo={false}
                          isActive={settings.themeId === dt.id}
                          isFav={isFav(dt.id)}
                          onSelect={() => setThemeId(dt.id)}
                          onToggleFav={() => handleToggleFav(dt.id)}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {getCategoryThemes(activeCategory as ThemeVariant).map((theme) => (
                  <ThemeCard
                    key={theme.id}
                    id={theme.id}
                    label={theme.label}
                    thumb={theme.thumbnailUrl}
                    isVideo={theme.themeType === 'video'}
                    isActive={settings.themeId === theme.id}
                    isFav={isFav(theme.id)}
                    onSelect={() => setThemeId(theme.id)}
                    onToggleFav={() => handleToggleFav(theme.id)}
                  />
                ))}
              </div>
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
              <label className="flex items-center gap-3 px-3 py-2 rounded-xl glass-item text-ui-body text-ios-text-primary">
                <input
                  type="checkbox"
                  checked={settings.trace32Enabled ?? false}
                  onChange={(e) => updateSettings({ trace32Enabled: e.target.checked })}
                  className="rounded"
                />
                <Cpu size={14} strokeWidth={1.5} />
                TRACE32
              </label>
            </div>
          </section>

          {/* Diagnostics */}
          <section>
            <h3 className="text-ui-caption text-ios-text-secondary uppercase tracking-wider mb-3">Diagnostics</h3>
            <div className="space-y-2">
              <button onClick={openLogs}
                className="flex items-center gap-2 w-full px-4 py-3 rounded-xl glass-item text-ui-body text-ios-text-secondary hover:text-ios-text-primary transition-all">
                <FolderOpen size={15} strokeWidth={1.5} /> 打开日志目录
              </button>
              {logsStatus && (
                <p className="text-ui-caption text-ios-text-secondary px-3">{logsStatus}</p>
              )}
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

/** Theme card with favorite toggle */
function ThemeCard({
  id: _id, label, thumb, isVideo, isActive, isFav: _isFav, onSelect, onToggleFav,
}: {
  id: string
  label: string
  thumb: string
  isVideo: boolean
  isActive: boolean
  isFav: boolean
  onSelect: () => void
  onToggleFav: () => void
}) {
  return (
    <div
      className={`relative rounded-xl overflow-hidden transition-all group cursor-pointer ${
        isActive ? 'ring-2 ring-white/40 shadow-lg' : 'ring-1 ring-white/10 hover:ring-white/25'
      }`}
    >
      <div onClick={onSelect}>
        <img src={thumb} alt={label} className="w-full h-20 object-cover" loading="lazy" />
        {isVideo && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-7 h-7 rounded-full bg-white/25 backdrop-blur-sm flex items-center justify-center">
              <div className="w-0 h-0 border-l-[8px] border-l-white border-t-[5px] border-t-transparent border-b-[5px] border-b-transparent ml-0.5" />
            </div>
          </div>
        )}
        <div className="absolute inset-0 bg-black/10 group-hover:bg-black/5 transition-colors" />
        <div className="absolute bottom-1.5 left-2 text-[10px] text-white/90 bg-black/35 px-2 py-0.5 rounded-full">
          {label}
        </div>
        {isActive && (
          <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-white/90 flex items-center justify-center">
            <Check size={10} strokeWidth={2.5} className="text-black/70" />
          </div>
        )}
      </div>
      {/* Favorite heart */}
      <button
        onClick={(e) => { e.stopPropagation(); onToggleFav() }}
        className="absolute top-1.5 left-1.5 opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <Heart
          size={14}
          strokeWidth={2}
          className={_isFav ? 'fill-red-400 text-red-400' : 'text-white/70 hover:text-white'}
        />
      </button>
    </div>
  )
}

/** Grid showing all favorited themes */
function FavoritesGrid({
  favIds, activeId, isFav: _isFav, onSelect, onToggleFav,
}: {
  favIds: string[]
  activeId: string
  isFav: (id: string) => boolean
  onSelect: (id: string) => void
  onToggleFav: (id: string) => void
}) {
  // Collect all known themes (built-in + discovered)
  const allBuiltins = THEME_OPTIONS
  const allDiscovered = loadDiscoveredThemes().map((d) => ({
    id: d.id, label: d.label, thumb: d.thumbnailUrl, isVideo: false,
  }))
  const allKnown = [...allBuiltins.map((t) => ({ id: t.id, label: t.label, thumb: t.thumbnailUrl, isVideo: t.themeType === 'video' })), ...allDiscovered]

  const favThemes = allKnown.filter((t) => favIds.includes(t.id))

  if (favThemes.length === 0) {
    return <p className="text-[11px] text-ios-text-secondary">No favorites yet. Click the heart icon on any theme to save it.</p>
  }

  return (
    <div className="grid grid-cols-2 gap-2">
      {favThemes.map((t) => (
        <ThemeCard
          key={t.id}
          id={t.id}
          label={t.label}
          thumb={t.thumb}
          isVideo={t.isVideo}
          isActive={activeId === t.id}
          isFav={true}
          onSelect={() => onSelect(t.id)}
          onToggleFav={() => onToggleFav(t.id)}
        />
      ))}
    </div>
  )
}

/** Inline form for adding/editing a model profile */
function ProfileForm({
  form, setForm, onSave, onCancel, onKeyDown,
}: {
  form: ProfileFormData
  setForm: (f: ProfileFormData) => void
  onSave: () => void
  onCancel: () => void
  onKeyDown: (e: React.KeyboardEvent) => void
}) {
  const inputCls =
    'w-full bg-white/5 rounded-lg px-3 py-2 text-ui-caption text-ios-text-primary outline-none focus:ring-1 focus:ring-white/20'
  const set = (patch: Partial<ProfileFormData>) => setForm({ ...form, ...patch })
  const presets = useConfigStore((s) => s.presets)
  const [presetId, setPresetId] = useState('')
  const [useCustomModel, setUseCustomModel] = useState(false)
  const [customTier, setCustomTier] = useState<{ haiku: boolean; sonnet: boolean; opus: boolean; subagent: boolean }>({
    haiku: false, sonnet: false, opus: false, subagent: false,
  })
  const activePreset = presets.find((p) => p.id === presetId)

  const presetOptions: GlassSelectOption[] = [
    { value: '', label: '— 从供应商预设填充(可选)—' },
    ...presets.map((p) => ({ value: p.id, label: p.label })),
  ]

  const applyPreset = (id: string) => {
    setPresetId(id)
    setUseCustomModel(false)
    setCustomTier({ haiku: false, sonnet: false, opus: false, subagent: false })
    if (!id) return
    const preset = presets.find((p) => p.id === id)
    if (!preset) return
    set({
      name: preset.label,
      baseUrl: preset.baseUrl,
      modelId: preset.models[0],
    })
  }

  const allModels: string[] = [...new Set<string>(presets.flatMap((p) => p.models))]

  const modelOptions: GlassSelectOption[] = activePreset
    ? [
        { value: '__custom__', label: '✎ 自定义 Model ID…' },
        ...activePreset.models.map((m) => ({ value: m, label: m })),
      ]
    : [
        { value: '__custom__', label: '✎ 自定义 Model ID…' },
        ...allModels.map((m) => ({ value: m, label: m })),
      ]

  const tierOptions: GlassSelectOption[] = activePreset
    ? [
        { value: '__custom__', label: '✎ 自定义…' },
        { value: '', label: '— 不映射 —' },
        ...activePreset.models.map((m) => ({ value: m, label: m })),
      ]
    : [
        { value: '__custom__', label: '✎ 自定义…' },
        { value: '', label: '— 不映射 —' },
        ...allModels.map((m) => ({ value: m, label: m })),
      ]

  const handleModelChange = (v: string) => {
    if (v === '__custom__') {
      setUseCustomModel(true)
      set({ modelId: '' })
      return
    }
    setUseCustomModel(false)
    set({ modelId: v })
  }

  const tierFieldKey = (field: 'haikuModel' | 'sonnetModel' | 'opusModel' | 'subagentModel') =>
    field === 'haikuModel' ? 'haiku' : field === 'sonnetModel' ? 'sonnet' : field === 'opusModel' ? 'opus' : 'subagent'

  const handleTierChange = (
    field: 'haikuModel' | 'sonnetModel' | 'opusModel' | 'subagentModel',
    v: string,
    setCustom: (b: boolean) => void,
  ) => {
    if (v === '__custom__') {
      setCustom(true)
      set({ [field]: '' } as Partial<ProfileFormData>)
      return
    }
    setCustom(false)
    set({ [field]: v } as Partial<ProfileFormData>)
  }

  return (
    <div className="space-y-2 p-3 rounded-xl glass-item">
      <GlassSelect
        value={presetId}
        onChange={applyPreset}
        options={presetOptions}
        placeholder="— 从供应商预设填充(可选)—"
      />
      {activePreset?.notes && (
        <p className="text-[10px] text-ios-text-secondary leading-snug">{activePreset.notes}</p>
      )}
      {activePreset?.baseUrlInstructions && (
        <p className="text-[10px] text-amber-300 leading-snug">
          {activePreset.baseUrlInstructions}
        </p>
      )}
      {activePreset?.apiKeyUrl && (
        <a
          href={activePreset.apiKeyUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-block text-[10px] text-ios-text-secondary underline hover:text-ios-text-primary"
        >
          获取 API Key →
        </a>
      )}
      <input
        type="text"
        value={form.name}
        onChange={(e) => set({ name: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Display name (e.g. Aliyun Qwen)"
        className={inputCls}
        autoFocus
      />
      {!useCustomModel ? (
        <GlassSelect
          value={form.modelId && presets.flatMap(p => p.models).includes(form.modelId) ? form.modelId : '__custom__'}
          onChange={handleModelChange}
          options={modelOptions}
          placeholder="选择 Model ID"
        />
      ) : (
        <input
          type="text"
          value={form.modelId}
          onChange={(e) => set({ modelId: e.target.value })}
          onKeyDown={onKeyDown}
          placeholder="Model ID (e.g. qwen3.8-max)"
          className={inputCls}
        />
      )}
      <input
        type="text"
        value={form.baseUrl}
        onChange={(e) => set({ baseUrl: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Base URL (e.g. https://…/apps/anthropic)"
        className={inputCls}
      />
      <input
        type="password"
        value={form.authToken}
        onChange={(e) => set({ authToken: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Auth Token — Bearer (ANTHROPIC_AUTH_TOKEN)"
        className={inputCls}
      />

      <p className="text-ui-caption text-ios-text-secondary pt-1">
        Model tier mapping (optional)
      </p>
      <div className="grid grid-cols-2 gap-2">
        {(['haikuModel', 'sonnetModel', 'opusModel', 'subagentModel'] as const).map((field) => {
          const tierKey = tierFieldKey(field)
          const isCustom = customTier[tierKey]
          const setCustom = (b: boolean) => setCustomTier((s) => ({ ...s, [tierKey]: b }))
          const currentVal = form[field]
          const isInList = activePreset?.models.includes(currentVal)
          const shouldUseSelect = !isCustom && (isInList || currentVal === '')
          const selectValue = isInList ? currentVal : currentVal === '' ? '' : '__custom__'
          const placeholder =
            field === 'haikuModel' ? 'Haiku model'
            : field === 'sonnetModel' ? 'Sonnet model'
            : field === 'opusModel' ? 'Opus model'
            : 'Subagent model'
          const label =
            field === 'haikuModel' ? 'Haiku model'
            : field === 'sonnetModel' ? 'Sonnet model'
            : field === 'opusModel' ? 'Opus model'
            : 'Subagent model'
          return shouldUseSelect ? (
            <div key={field} className="flex flex-col gap-0.5">
              <span className="text-[10px] text-ios-text-secondary">{label}</span>
              <GlassSelect
                value={selectValue}
                onChange={(v) => handleTierChange(field, v, setCustom)}
                options={tierOptions}
                placeholder={placeholder}
                size="sm"
              />
            </div>
          ) : (
            <div key={field} className="flex flex-col gap-0.5">
              <span className="text-[10px] text-ios-text-secondary">{label}</span>
              <input
                type="text"
                value={currentVal}
                onChange={(e) => set({ [field]: e.target.value } as Partial<ProfileFormData>)}
                onKeyDown={onKeyDown}
                placeholder={placeholder}
                className={inputCls}
              />
            </div>
          )
        })}
      </div>
      <input
        type="number"
        value={form.maxContextTokens}
        onChange={(e) => set({ maxContextTokens: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="Max context tokens (e.g. 983616)"
        className={inputCls}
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
