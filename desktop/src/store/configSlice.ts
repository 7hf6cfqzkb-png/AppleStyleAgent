import { create } from 'zustand'
import type { ModelProfile, AppSettings, PermissionMode, ThinkingMode, ThemeVariant, ThemeMode } from '../types'
import { presets as defaultPresets } from '../data/providerPresets'
import type { ProviderPreset } from '../data/providerPresets'

const STORAGE_KEY_PROFILES = 'model_profiles'
const STORAGE_KEY_ACTIVE = 'active_profile_id'

// Built-in profiles are now built dynamically from backend /config (env).
// localStorage stores everything; on first launch profiles is empty until
// /config returns the env-configured defaults.  If env has no models,
// the user sees an empty list and adds profiles via Settings.
const EMPTY_PROFILES: ModelProfile[] = []

function loadProfiles(): ModelProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROFILES)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Strip stale built-in profiles (__ prefix) — they get rebuilt
        // from /config on every launch. Only keep user-created profiles.
        const cleaned = parsed.filter((p: ModelProfile) => !p.id.startsWith('__'))
        if (cleaned.length > 0) return cleaned
      }
    }
  } catch {}
  return EMPTY_PROFILES
}

function loadActiveProfileId(profiles: ModelProfile[]): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY_ACTIVE)
    if (stored && profiles.some((p) => p.id === stored)) return stored
  } catch {}
  return profiles[0]?.id || ''
}

function persistProfiles(profiles: ModelProfile[], activeProfileId: string) {
  try {
    localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(profiles))
    localStorage.setItem(STORAGE_KEY_ACTIVE, activeProfileId)
  } catch {}
}

function humanizeModelId(id: string): string {
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

interface BackendConfig {
  anthropic_model?: string | null
  anthropic_fast_model?: string | null
  anthropic_base_url?: string | null
  permission_mode?: string | null
  thinking_mode?: string | null
  project_root?: string | null
}

interface ConfigState {
  profiles: ModelProfile[]
  activeProfileId: string
  settings: AppSettings
  settingsOpen: boolean
  projectRoot: string
  setActiveProfile: (id: string) => void
  addProfile: (profile: ModelProfile) => void
  updateProfile: (id: string, patch: Partial<ModelProfile>) => void
  removeProfile: (id: string) => void
  initFromConfig: (cfg: BackendConfig) => void
  setPermissionMode: (mode: PermissionMode) => void
  setThinkingMode: (mode: ThinkingMode) => void
  setTheme: (theme: 'light' | 'dark') => void
  setThemeId: (themeId: string) => void
  setCustomBackgroundImage: (dataUrl: string) => void
  setCustomBackgroundVideo: (dataUrl: string) => void
  setThemeMode: (mode: ThemeMode) => void
  setSlideshowInterval: (seconds: number) => void
  setSlideshowCategory: (category: ThemeVariant) => void
  setFavoriteIds: (ids: string[]) => void
  setGlassAlpha: (glassAlpha: number) => void
  addWorkspace: (ws: string) => void
  removeWorkspace: (ws: string) => void
  updateSettings: (patch: Partial<AppSettings>) => void
  openSettings: () => void
  closeSettings: () => void
  presets: ProviderPreset[]
  fetchPresets: () => Promise<void>
  fetchBackendWorkspaces: () => Promise<void>
}

function getInitialTheme(): 'light' | 'dark' {
  try {
    const stored = localStorage.getItem('theme')
    if (stored === 'dark' || stored === 'light') return stored
  } catch {}
  return 'light'
}

function getInitialThemeId(): string {
  try {
    const stored = localStorage.getItem('themeId')
    if (stored) return stored
  } catch {}
  return 'landscape-mountain'
}

function getInitialCustomBg(): string | undefined {
  try {
    return localStorage.getItem('customBgImage') || undefined
  } catch {
    return undefined
  }
}

function getInitialCustomVideo(): string | undefined {
  try {
    return localStorage.getItem('customBgVideo') || undefined
  } catch {
    return undefined
  }
}

function getInitialThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem('themeMode')
    if (stored === 'slideshow') return 'slideshow'
  } catch {}
  return 'static'
}

function getInitialSlideshowInterval(): number {
  try {
    const stored = localStorage.getItem('slideshowInterval')
    if (stored) { const n = parseInt(stored); if (n >= 10 && n <= 600) return n }
  } catch {}
  return 60
}

function getInitialSlideshowCategory(): ThemeVariant {
  try {
    const stored = localStorage.getItem('slideshowCategory')
    if (stored && ['landscape','cyberpunk','hongkong','video','custom'].includes(stored)) {
      return stored as ThemeVariant
    }
  } catch {}
  return 'landscape'
}

function getInitialFavoriteIds(): string[] {
  try {
    const raw = localStorage.getItem('favoriteIds')
    if (raw) { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) return parsed }
  } catch {}
  return []
}

// Bump this when workspace handling changes — clears stale localStorage
// entries from old versions synchronously at module load time.
const WS_VERSION = 'v3'

function getInitialWorkspaces(): string[] {
  try {
    const storedVersion = localStorage.getItem('ws_version')
    if (storedVersion !== WS_VERSION) {
      localStorage.removeItem('workspaces')
      localStorage.setItem('ws_version', WS_VERSION)
      return []
    }
    const raw = localStorage.getItem('workspaces')
    if (raw) { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) return parsed }
  } catch {}
  return []
}

const initialProfiles = loadProfiles()
const initialActiveId = loadActiveProfileId(initialProfiles)

export const useConfigStore = create<ConfigState>((set) => ({
  profiles: initialProfiles,
  activeProfileId: initialActiveId,
  settings: {
    gitlabEnabled: true,
    browserEnabled: true,
    trace32Enabled: true,
    permissionMode: 'bypassPermissions',
    thinkingMode: 'auto' as ThinkingMode,
    theme: getInitialTheme(),
    themeId: getInitialThemeId(),
    customBackgroundImage: getInitialCustomBg(),
    customBackgroundVideo: getInitialCustomVideo(),
    themeMode: getInitialThemeMode(),
    slideshowInterval: getInitialSlideshowInterval(),
    slideshowCategory: getInitialSlideshowCategory(),
    favoriteIds: getInitialFavoriteIds(),
    glassAlpha: 100,
    workspaces: getInitialWorkspaces() as string[],
  },
  settingsOpen: false,
  projectRoot: '',

  initFromConfig: (cfg) =>
    set((state) => {
      // Remove ALL built-in profiles (__ prefix), keep only user's custom ones.
      // Then rebuild built-in profiles from the current env config.
      // This handles stale built-ins left over from old localStorage data.
      const customProfiles = state.profiles.filter((p) => !p.id.startsWith('__'))
      const baseUrl = cfg.anthropic_base_url || undefined
      const builtIns: ModelProfile[] = []
      if (cfg.anthropic_model) {
        builtIns.push({
          id: '__env_default__',
          name: humanizeModelId(cfg.anthropic_model),
          modelId: cfg.anthropic_model,
          baseUrl,
        })
      }
      if (cfg.anthropic_fast_model) {
        builtIns.push({
          id: '__env_fast__',
          name: humanizeModelId(cfg.anthropic_fast_model),
          modelId: cfg.anthropic_fast_model,
          baseUrl,
        })
      }
      const profiles = [...builtIns, ...customProfiles]
      const activeId =
        state.activeProfileId && profiles.length > 0 && profiles.some((p) => p.id === state.activeProfileId)
          ? state.activeProfileId
          : profiles[0]?.id || ""
      // Apply backend permission/thinking defaults if provided
      const permissionMode = (cfg.permission_mode as PermissionMode) || state.settings.permissionMode
      const thinkingMode = (cfg.thinking_mode as ThinkingMode) || state.settings.thinkingMode
      // Clean up stale auto-registered workspace from old version
      // (old initFromConfig used to unshift project_root into workspaces)
      const projectRoot = cfg.project_root || ''
      let workspaces = state.settings.workspaces
      if (projectRoot && workspaces.includes(projectRoot)) {
        workspaces = workspaces.filter((w) => w !== projectRoot)
        try { localStorage.setItem('workspaces', JSON.stringify(workspaces)) } catch {}
      }
      persistProfiles(profiles, activeId)
      return { profiles, activeProfileId: activeId, settings: { ...state.settings, permissionMode, thinkingMode, workspaces }, projectRoot }
    }),

  setActiveProfile: (activeProfileId) =>
    set((state) => {
      persistProfiles(state.profiles, activeProfileId)
      return { activeProfileId }
    }),

  addProfile: (profile) =>
    set((state) => {
      const profiles = [...state.profiles, profile]
      persistProfiles(profiles, profile.id)
      return { profiles, activeProfileId: profile.id }
    }),

  updateProfile: (id, patch) =>
    set((state) => {
      const profiles = state.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p))
      persistProfiles(profiles, state.activeProfileId)
      return { profiles }
    }),

  removeProfile: (id) =>
    set((state) => {
      const profiles = state.profiles.filter((p) => p.id.startsWith('__') || p.id !== id)
      const activeProfileId = state.activeProfileId === id ? profiles[0]?.id || '' : state.activeProfileId
      persistProfiles(profiles, activeProfileId)
      return { profiles, activeProfileId }
    }),

  setPermissionMode: (permissionMode) =>
    set((state) => ({ settings: { ...state.settings, permissionMode } })),

  setThinkingMode: (thinkingMode) =>
    set((state) => ({ settings: { ...state.settings, thinkingMode } })),

  setTheme: (theme) => {
    localStorage.setItem('theme', theme)
    set((state) => ({ settings: { ...state.settings, theme } }))
  },

  setThemeId: (themeId) => {
    localStorage.setItem('themeId', themeId)
    set((state) => ({ settings: { ...state.settings, themeId } }))
  },

  setCustomBackgroundImage: (dataUrl) => {
    try {
      localStorage.setItem('customBgImage', dataUrl)
    } catch {
      // data URL may exceed localStorage quota — stored best-effort
    }
    set((state) => ({ settings: { ...state.settings, customBackgroundImage: dataUrl } }))
  },

  setCustomBackgroundVideo: (dataUrl) => {
    try {
      localStorage.setItem('customBgVideo', dataUrl)
    } catch {
      // video data URL may exceed localStorage quota
    }
    set((state) => ({ settings: { ...state.settings, customBackgroundVideo: dataUrl } }))
  },

  setThemeMode: (themeMode) => {
    localStorage.setItem('themeMode', themeMode)
    set((state) => ({ settings: { ...state.settings, themeMode } }))
  },

  setSlideshowInterval: (slideshowInterval) => {
    localStorage.setItem('slideshowInterval', String(slideshowInterval))
    set((state) => ({ settings: { ...state.settings, slideshowInterval } }))
  },

  setSlideshowCategory: (slideshowCategory) => {
    localStorage.setItem('slideshowCategory', slideshowCategory)
    set((state) => ({ settings: { ...state.settings, slideshowCategory } }))
  },

  setFavoriteIds: (favoriteIds) => {
    try {
      localStorage.setItem('favoriteIds', JSON.stringify(favoriteIds))
    } catch {}
    set((state) => ({ settings: { ...state.settings, favoriteIds } }))
  },

  setGlassAlpha: (glassAlpha) =>
    set((state) => ({ settings: { ...state.settings, glassAlpha } })),

  addWorkspace: (ws) =>
    set((state) => {
      const next = state.settings.workspaces.includes(ws)
        ? state.settings.workspaces
        : [...state.settings.workspaces, ws]
      try { localStorage.setItem('workspaces', JSON.stringify(next)) } catch {}
      // Sync to backend so all clients see the same workspace list
      const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:8000'
      fetch(`${API_BASE}/workspaces`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaces: next }),
      }).catch(() => {})
      return { settings: { ...state.settings, workspaces: next } }
    }),

  removeWorkspace: (ws) =>
    set((state) => {
      const next = state.settings.workspaces.filter((w) => w !== ws)
      try { localStorage.setItem('workspaces', JSON.stringify(next)) } catch {}
      const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:8000'
      fetch(`${API_BASE}/workspaces`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaces: next }),
      }).catch(() => {})
      return { settings: { ...state.settings, workspaces: next } }
    }),

  updateSettings: (patch) =>
    set((state) => ({ settings: { ...state.settings, ...patch } })),

  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),

  presets: defaultPresets,

  fetchPresets: async () => {
    try {
      const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:8000'
      const r = await fetch(`${API_BASE}/presets`)
      const d = await r.json()
      if (Array.isArray(d) && d.length > 0) set({ presets: d })
    } catch { /* keep built-in defaults */ }
  },

  fetchBackendWorkspaces: async () => {
    try {
      const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:8000'
      const r = await fetch(`${API_BASE}/workspaces`)
      const d = await r.json() as { workspaces?: string[] }
      if (d.workspaces && Array.isArray(d.workspaces)) {
        // Backend is the source of truth for cross-client workspace sync
        try { localStorage.setItem('workspaces', JSON.stringify(d.workspaces)) } catch {}
        set((state) => ({ settings: { ...state.settings, workspaces: d.workspaces as string[] } }))
      }
    } catch { /* backend not available yet — keep local */ }
  },
}))
