import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import MessageList from '../components/MessageList'
import { useChatStore } from '../store'

describe('MessageList', () => {
  beforeEach(() => {
    useChatStore.setState({ messages: [], streaming: false, pendingToolCalls: new Map() })
  })

  it('renders empty state', () => {
    render(<MessageList />)
    expect(screen.queryByText('Hello')).toBeNull()
  })

  it('renders user and assistant messages', () => {
    useChatStore.setState({
      messages: [
        { id: '1', type: 'assistant', text: 'User msg', role: 'user', timestamp: '' },
        { id: '2', type: 'assistant', text: 'Bot reply', role: 'assistant', timestamp: '' },
      ],
    })
    render(<MessageList />)
    expect(screen.getByText('User msg')).toBeTruthy()
    expect(screen.getByText('Bot reply')).toBeTruthy()
  })
})
