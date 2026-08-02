import { create } from 'zustand'
import type { ModelProfile, AppSettings, PermissionMode } from '../types'

const STORAGE_KEY_PROFILES = 'model_profiles'
const STORAGE_KEY_ACTIVE = 'active_profile_id'

const DEFAULT_PROFILES: ModelProfile[] = [
  { id: '__deepseek_pro__', name: 'DeepSeek V4 Pro', modelId: 'deepseek-v4-pro' },
  { id: '__deepseek_flash__', name: 'DeepSeek V4 Flash', modelId: 'deepseek-v4-flash' },
]

function loadProfiles(): ModelProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROFILES)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) return parsed
    }
  } catch {}
  return DEFAULT_PROFILES
}

function loadActiveProfileId(profiles: ModelProfile[]): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY_ACTIVE)
    if (stored && profiles.some((p) => p.id === stored)) return stored
  } catch {}
  return profiles[0]?.id || '__deepseek_pro__'
}

function persistProfiles(profiles: ModelProfile[], activeProfileId: string) {
  try {
    localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(profiles))
    localStorage.setItem(STORAGE_KEY_ACTIVE, activeProfileId)
  } catch {}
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
  setPermissionMode: (mode: PermissionMode) => void
  setTheme: (theme: 'light' | 'dark') => void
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

const initialProfiles = loadProfiles()
const initialActiveId = loadActiveProfileId(initialProfiles)

export const useConfigStore = create<ConfigState>((set) => ({
  profiles: initialProfiles,
  activeProfileId: initialActiveId,
  settings: { gitlabEnabled: false, browserEnabled: false, permissionMode: 'default', theme: getInitialTheme(), glassAlpha: 100 },
  settingsOpen: false,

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
      const activeProfileId = state.activeProfileId === id ? profiles[0]?.id || '__deepseek_pro__' : state.activeProfileId
      persistProfiles(profiles, activeProfileId)
      return { profiles, activeProfileId }
    }),

  setPermissionMode: (permissionMode) =>
    set((state) => ({ settings: { ...state.settings, permissionMode } })),

  setTheme: (theme) => {
    localStorage.setItem('theme', theme)
    set((state) => ({ settings: { ...state.settings, theme } }))
  },

  setGlassAlpha: (glassAlpha) =>
    set((state) => ({ settings: { ...state.settings, glassAlpha } })),

  updateSettings: (patch) =>
    set((state) => ({ settings: { ...state.settings, ...patch } })),

  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
}))
