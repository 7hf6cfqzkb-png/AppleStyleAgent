import { create } from 'zustand'
import type { ConnectionStatus } from '../types'

interface ConnectionState {
  status: ConnectionStatus
  error: string | null
  setStatus: (status: ConnectionStatus) => void
  setError: (error: string | null) => void
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  status: 'disconnected',
  error: null,
  setStatus: (status) => set({ status }),
  setError: (error) => set({ error }),
}))
