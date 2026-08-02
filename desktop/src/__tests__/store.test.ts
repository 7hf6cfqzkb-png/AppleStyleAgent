import { describe, it, expect, beforeEach } from 'vitest'
import { useChatStore, useSessionStore, useConfigStore, useConnectionStore } from '../store'

describe('ChatStore', () => {
  beforeEach(() => {
    useChatStore.setState({ messages: [], streaming: false, pendingToolCalls: new Map() })
  })

  it('adds messages', () => {
    useChatStore.getState().addMessage({
      id: '1', type: 'assistant', text: 'Hello', role: 'assistant', timestamp: new Date().toISOString(),
    })
    expect(useChatStore.getState().messages).toHaveLength(1)
  })

  it('clears messages', () => {
    useChatStore.getState().addMessage({
      id: '1', type: 'assistant', text: 'Hello', role: 'assistant', timestamp: new Date().toISOString(),
    })
    useChatStore.getState().clearMessages()
    expect(useChatStore.getState().messages).toHaveLength(0)
  })

  it('loads messages replacing existing', () => {
    const msgs = [{
      id: '1', type: 'assistant' as const, text: 'Loaded', role: 'assistant' as const,
      timestamp: new Date().toISOString(),
    }]
    useChatStore.getState().loadMessages(msgs)
    expect(useChatStore.getState().messages).toEqual(msgs)
  })

  it('updates last message text', () => {
    useChatStore.getState().addMessage({
      id: '1', type: 'assistant', text: 'Hello', role: 'assistant', timestamp: new Date().toISOString(),
    })
    useChatStore.getState().updateLastMessage(' world')
    expect(useChatStore.getState().messages[0].text).toBe('Hello world')
  })
})

describe('SessionStore', () => {
  beforeEach(() => {
    useSessionStore.setState({ list: [], activeId: null })
  })

  it('adds and removes sessions', () => {
    const sess = { id: 's1', title: 'Test', model: 'claude-fable-5', createdAt: '', updatedAt: '' }
    useSessionStore.getState().addSession(sess)
    expect(useSessionStore.getState().list).toHaveLength(1)
    useSessionStore.getState().removeSession('s1')
    expect(useSessionStore.getState().list).toHaveLength(0)
  })

  it('renames session', () => {
    const sess = { id: 's1', title: 'Old', model: 'claude-fable-5', createdAt: '', updatedAt: '' }
    useSessionStore.getState().addSession(sess)
    useSessionStore.getState().renameSession('s1', 'New')
    expect(useSessionStore.getState().list[0].title).toBe('New')
  })

  it('clears activeId when removing active session', () => {
    const sess = { id: 's1', title: 'Test', model: 'claude-fable-5', createdAt: '', updatedAt: '' }
    useSessionStore.getState().addSession(sess)
    useSessionStore.getState().setActive('s1')
    useSessionStore.getState().removeSession('s1')
    expect(useSessionStore.getState().activeId).toBeNull()
  })
})

describe('ConfigStore', () => {
  beforeEach(() => {
    useConfigStore.setState({
      profiles: [
        { id: '__env_default__', name: 'DeepSeek V4 Pro', modelId: 'deepseek-v4-pro' },
        { id: '__env_fast__', name: 'DeepSeek V4 Flash', modelId: 'deepseek-v4-flash' },
      ],
      activeProfileId: '__env_default__',
      settings: { gitlabEnabled: false, browserEnabled: false, permissionMode: 'default', theme: 'light' as const, themeId: 'landscape-mountain', themeMode: 'static', slideshowInterval: 60, slideshowCategory: 'landscape', favoriteIds: [], glassAlpha: 100 },
    })
  })

  it('sets active profile', () => {
    useConfigStore.getState().setActiveProfile('__env_fast__')
    expect(useConfigStore.getState().activeProfileId).toBe('__env_fast__')
  })

  it('updates settings partially', () => {
    useConfigStore.getState().updateSettings({ gitlabEnabled: true })
    expect(useConfigStore.getState().settings.gitlabEnabled).toBe(true)
    expect(useConfigStore.getState().settings.browserEnabled).toBe(false)
  })

  it('adds and removes custom profiles', () => {
    const profile = { id: 'custom_test', name: 'Test Model', modelId: 'test-model-v1' }
    useConfigStore.getState().addProfile(profile)
    expect(useConfigStore.getState().profiles.find(p => p.id === 'custom_test')).toBeTruthy()
    useConfigStore.getState().removeProfile('custom_test')
    expect(useConfigStore.getState().profiles.find(p => p.id === 'custom_test')).toBeFalsy()
  })
})

describe('ConnectionStore', () => {
  beforeEach(() => {
    useConnectionStore.setState({ status: 'disconnected', error: null })
  })

  it('tracks connection status', () => {
    useConnectionStore.getState().setStatus('connected')
    expect(useConnectionStore.getState().status).toBe('connected')
  })

  it('tracks errors', () => {
    useConnectionStore.getState().setError('timeout')
    expect(useConnectionStore.getState().error).toBe('timeout')
  })
})
