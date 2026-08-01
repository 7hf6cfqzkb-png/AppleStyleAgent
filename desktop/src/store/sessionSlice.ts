import { create } from 'zustand'
import type { Session } from '../types'

interface SessionState {
  list: Session[]
  activeId: string | null
  setList: (list: Session[]) => void
  setActive: (id: string) => void
  addSession: (s: Session) => void
  removeSession: (id: string) => void
  renameSession: (id: string, title: string) => void
}

export const useSessionStore = create<SessionState>((set) => ({
  list: [],
  activeId: null,
  setList: (list) => set({ list }),
  setActive: (activeId) => set({ activeId }),
  addSession: (s) => set((state) => ({ list: [s, ...state.list] })),
  removeSession: (id) =>
    set((state) => ({
      list: state.list.filter((s) => s.id !== id),
      activeId: state.activeId === id ? null : state.activeId,
    })),
  renameSession: (id, title) =>
    set((state) => ({
      list: state.list.map((s) => (s.id === id ? { ...s, title } : s)),
    })),
}))
