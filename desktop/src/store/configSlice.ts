import { create } from 'zustand'
import type { ModelProfile, AppSettings, PermissionMode } from '../types'

const DEFAULT_PROFILES: ModelProfile[] = [
  { id: '__deepseek_pro__', name: 'DeepSeek V4 Pro', modelId: 'deepseek-v4-pro' },
  { id: '__deepseek_flash__', name: 'DeepSeek V4 Flash', modelId: 'deepseek-v4-flash' },
  { id: '__sonnet__', name: 'Claude Sonnet 5', modelId: 'claude-sonnet-5' },
  { id: '__opus__', name: 'Claude Opus 5', modelId: 'claude-opus-5' },
  { id: '__haiku__', name: 'Claude Haiku 4.5', modelId: 'claude-haiku-4.5' },
]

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

export const useConfigStore = create<ConfigState>((set) => ({
  profiles: DEFAULT_PROFILES,
  activeProfileId: '__deepseek_pro__',
  settings: { gitlabEnabled: false, browserEnabled: false, permissionMode: 'default', theme: getInitialTheme(), glassAlpha: 100 },
  settingsOpen: false,

  setActiveProfile: (activeProfileId) => set({ activeProfileId }),

  addProfile: (profile) =>
    set((state) => ({ profiles: [...state.profiles, profile] })),

  updateProfile: (id, patch) =>
    set((state) => ({
      profiles: state.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    })),

  removeProfile: (id) =>
    set((state) => ({
      profiles: state.profiles.filter((p) => !p.id.startsWith('__') || p.id !== id),
      activeProfileId: state.activeProfileId === id ? '__deepseek_pro__' : state.activeProfileId,
    })),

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
