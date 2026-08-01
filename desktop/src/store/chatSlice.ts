import { create } from 'zustand'
import type { Message, ToolCall } from '../types'

interface ChatState {
  messages: Message[]
  streaming: boolean
  pendingToolCalls: Map<string, ToolCall>
  addMessage: (msg: Message) => void
  updateLastMessage: (text: string) => void
  setStreaming: (v: boolean) => void
  clearMessages: () => void
  loadMessages: (msgs: Message[]) => void
}

export const useChatStore = create<ChatState>((set) => ({
  messages: [],
  streaming: false,
  pendingToolCalls: new Map(),
  addMessage: (msg) =>
    set((state) => ({ messages: [...state.messages, msg] })),
  updateLastMessage: (text) =>
    set((state) => {
      const msgs = [...state.messages]
      const last = msgs[msgs.length - 1]
      if (last && last.role === 'assistant') {
        msgs[msgs.length - 1] = { ...last, text: (last.text || '') + text }
      }
      return { messages: msgs }
    }),
  setStreaming: (streaming) => set({ streaming }),
  clearMessages: () => set({ messages: [], pendingToolCalls: new Map() }),
  loadMessages: (msgs) => set({ messages: msgs }),
}))
