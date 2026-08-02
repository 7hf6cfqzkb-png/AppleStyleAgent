import { describe, it, expect, beforeEach } from 'vitest'
import { useChatStore, useSessionStore, useConfigStore, useConnectionStore } from '../store'

// Full-flow integration test: store interactions across slices
describe('Integration: cross-slice flows', () => {
  beforeEach(() => {
    useChatStore.setState({ messages: [], streaming: false, pendingToolCalls: new Map() })
    useSessionStore.setState({ list: [], activeId: null })
    useConfigStore.setState({
      activeProfileId: '__env_default__',
      profiles: [
        { id: '__env_default__', name: 'DeepSeek V4 Pro', modelId: 'deepseek-v4-pro' },
        { id: '__env_fast__', name: 'DeepSeek V4 Flash', modelId: 'deepseek-v4-flash' },
      ],
      settings: { gitlabEnabled: false, browserEnabled: false, permissionMode: 'default', theme: 'light' as const, themeId: 'landscape-mountain', themeMode: 'static', slideshowInterval: 60, slideshowCategory: 'landscape', favoriteIds: [], glassAlpha: 100 },
    })
    useConnectionStore.setState({ status: 'disconnected', error: null })
  })

  it('switching sessions clears messages and loads history', () => {
    const sess = { id: 's1', title: 'Chat 1', model: 'claude-fable-5', createdAt: '', updatedAt: '' }
    useSessionStore.getState().addSession(sess)
    useSessionStore.getState().setActive('s1')

    useChatStore.getState().addMessage({
      id: 'm1', type: 'assistant', text: 'Hello', role: 'assistant', timestamp: '',
    })
    expect(useChatStore.getState().messages).toHaveLength(1)

    useChatStore.getState().clearMessages()
    useChatStore.getState().loadMessages([])
    expect(useChatStore.getState().messages).toHaveLength(0)
  })

  it('profile switch updates config slice independently', () => {
    useConfigStore.getState().setActiveProfile('__env_fast__')
    expect(useConfigStore.getState().activeProfileId).toBe('__env_fast__')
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
