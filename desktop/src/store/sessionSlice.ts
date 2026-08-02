import { create } from 'zustand'
import type { Session } from '../types'
import { useChatStore } from './chatSlice'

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
  removeSession: (id) => {
    const isActive = useSessionStore.getState().activeId === id
    if (isActive) {
      const chatState = useChatStore.getState()
      // Remove this session's cached messages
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
  },
  renameSession: (id, title) =>
    set((state) => ({
      list: state.list.map((s) => (s.id === id ? { ...s, title } : s)),
    })),
}))
