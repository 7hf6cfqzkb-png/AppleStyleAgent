import { describe, it, expect, beforeEach } from 'vitest'
import { useChatStore, useSessionStore, useConfigStore, useConnectionStore } from '../store'

// Full-flow integration test: store interactions across slices
describe('Integration: cross-slice flows', () => {
  beforeEach(() => {
    useChatStore.setState({ messages: [], streaming: false, pendingToolCalls: new Map() })
    useSessionStore.setState({ list: [], activeId: null })
    useConfigStore.setState({ models: [], currentModel: 'claude-fable-5', settings: { gitlabEnabled: false, browserEnabled: false } })
    useConnectionStore.setState({ status: 'disconnected', error: null })
  })

  it('switching sessions clears messages and loads history', () => {
    // Simulate user creating a session and chatting
    const sess = { id: 's1', title: 'Chat 1', model: 'claude-fable-5', createdAt: '', updatedAt: '' }
    useSessionStore.getState().addSession(sess)
    useSessionStore.getState().setActive('s1')

    useChatStore.getState().addMessage({
      id: 'm1', type: 'assistant', text: 'Hello', role: 'assistant', timestamp: '',
    })
    expect(useChatStore.getState().messages).toHaveLength(1)

    // Switch to new session — clear and load
    useChatStore.getState().clearMessages()
    useChatStore.getState().loadMessages([])
    expect(useChatStore.getState().messages).toHaveLength(0)
  })

  it('model switch updates config slice independently', () => {
    useConfigStore.getState().setModel('claude-opus-5')
    expect(useConfigStore.getState().currentModel).toBe('claude-opus-5')
    // Chat store unaffected
    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(useSessionStore.getState().list).toHaveLength(0)
  })

  it('connection error sets status across slices without affecting chat', () => {
    useConnectionStore.getState().setStatus('disconnected')
    useConnectionStore.getState().setError('Connection refused')
    expect(useConnectionStore.getState().error).toBe('Connection refused')
    // Other slices untouched
    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(useSessionStore.getState().activeId).toBeNull()
  })
})
