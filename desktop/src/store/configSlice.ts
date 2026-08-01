import { create } from 'zustand'
import type { Model, AppSettings } from '../types'

interface ConfigState {
  models: Model[]
  currentModel: string
  settings: AppSettings
  setModels: (models: Model[]) => void
  setModel: (id: string) => void
  updateSettings: (patch: Partial<AppSettings>) => void
}

export const useConfigStore = create<ConfigState>((set) => ({
  models: [],
  currentModel: 'claude-fable-5',
  settings: { gitlabEnabled: false, browserEnabled: false },
  setModels: (models) => set({ models }),
  setModel: (currentModel) => set({ currentModel }),
  updateSettings: (patch) =>
    set((state) => ({ settings: { ...state.settings, ...patch } })),
}))
