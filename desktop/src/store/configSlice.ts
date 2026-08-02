import { create } from 'zustand'
import type { ModelProfile, AppSettings, PermissionMode } from '../types'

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
}

interface ConfigState {
  profiles: ModelProfile[]
  activeProfileId: string
  settings: AppSettings
  settingsOpen: boolean
  setActiveProfile: (id: string) => void
  addProfile: (profile: ModelProfile) => void
  updateProfile: (id: string, patch: Partial<ModelProfile>) => void
  removeProfile: (id: string) => void
  initFromConfig: (cfg: BackendConfig) => void
  setPermissionMode: (mode: PermissionMode) => void
  setTheme: (theme: 'light' | 'dark') => void
  setThemeId: (themeId: string) => void
  setCustomBackgroundImage: (dataUrl: string) => void
  setGlassAlpha: (glassAlpha: number) => void
  updateSettings: (patch: Partial<AppSettings>) => void
  openSettings: () => void
  closeSettings: () => void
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
  return 'landscape-lake'
}

function getInitialCustomBg(): string | undefined {
  try {
    return localStorage.getItem('customBgImage') || undefined
  } catch {
    return undefined
  }
}

const initialProfiles = loadProfiles()
const initialActiveId = loadActiveProfileId(initialProfiles)

export const useConfigStore = create<ConfigState>((set) => ({
  profiles: initialProfiles,
  activeProfileId: initialActiveId,
  settings: { gitlabEnabled: false, browserEnabled: false, permissionMode: 'default', theme: getInitialTheme(), themeId: getInitialThemeId(), customBackgroundImage: getInitialCustomBg(), glassAlpha: 100 },
  settingsOpen: false,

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
      if (profiles.length === 0) return {}
      const activeId = state.activeProfileId && profiles.some((p) => p.id === state.activeProfileId)
        ? state.activeProfileId
        : profiles[0].id
      persistProfiles(profiles, activeId)
      return { profiles, activeProfileId: activeId }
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

  setGlassAlpha: (glassAlpha) =>
    set((state) => ({ settings: { ...state.settings, glassAlpha } })),

  updateSettings: (patch) =>
    set((state) => ({ settings: { ...state.settings, ...patch } })),

  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
}))
