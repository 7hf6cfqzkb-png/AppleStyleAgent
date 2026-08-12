import { create } from 'zustand'
import type { Session } from '../types'
import { useChatStore } from './chatSlice'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

interface SessionState {
  list: Session[]
  activeId: string | null
  loaded: boolean
  setList: (list: Session[]) => void
  setActive: (id: string) => void
  addSession: (s: Session) => void
  removeSession: (id: string) => void
  renameSession: (id: string, title: string) => void
  fetchSessions: () => Promise<void>
  persistSession: (id: string, title: string, model: string, workspace?: string) => Promise<void>
}

export const useSessionStore = create<SessionState>((set) => ({
  list: [],
  activeId: null,
  loaded: false,
  setList: (list) => set({ list, loaded: true }),
  setActive: (activeId) => set({ activeId }),
  addSession: (s) => set((state) => ({ list: [s, ...state.list] })),
  removeSession: (id) => {
    const isActive = useSessionStore.getState().activeId === id
    if (isActive) {
      const chatState = useChatStore.getState()
      const { [id]: _, ...rest } = chatState.messagesBySession
      useChatStore.setState({
        messagesBySession: rest,
        messages: [],
        activeSessionId: null,
        streaming: false,
        streamingSessionId: null,
        pendingToolCalls: new Map(),
      })
    }
    set((state) => ({
      list: state.list.filter((s) => s.id !== id),
      activeId: state.activeId === id ? null : state.activeId,
    }))
    // Persist the delete to the backend so it survives a reload.
    fetch(`${API_BASE}/sessions/${id}`, { method: 'DELETE' }).catch(() => {})
  },
  renameSession: (id, title) =>
    set((state) => {
      const s = state.list.find((s) => s.id === id)
      if (s) {
        // Persist title to backend so it survives reloads
        const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:8000'
        fetch(`${API_BASE}/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, title, model: s.model, workspace: s.workspace || '' }),
        }).catch(() => {})
      }
      return { list: state.list.map((s) => (s.id === id ? { ...s, title } : s)) }
    }),

  fetchSessions: async () => {
    try {
      const res = await fetch(`${API_BASE}/sessions`)
      const data = await res.json()
      const sessions: Session[] = (data.sessions || []).map((s: Record<string, string>) => ({
        id: s.id,
        title: s.title,
        model: s.model,
        workspace: s.workspace || '',
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      }))
      set({ list: sessions, loaded: true })
    } catch {
      set({ loaded: true })
    }
  },

  persistSession: async (id, title, model, workspace = '') => {
    try {
      await fetch(`${API_BASE}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, title, model, workspace }),
      })
    } catch {
      // Backend persistence is best-effort; local state already updated
    }
  },
}))
