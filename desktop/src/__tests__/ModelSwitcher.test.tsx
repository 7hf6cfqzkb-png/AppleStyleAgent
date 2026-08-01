import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ModelSwitcher from '../components/ModelSwitcher'
import { useConfigStore } from '../store'

describe('ModelSwitcher', () => {
  beforeEach(() => {
    useConfigStore.setState({
      models: [
        { id: 'claude-fable-5', name: 'Claude Fable 5', available: true },
        { id: 'claude-opus-5', name: 'Claude Opus 5', available: true },
      ],
      currentModel: 'claude-fable-5',
      settings: { gitlabEnabled: false, browserEnabled: false },
    })
  })

  it('displays current model name', () => {
    render(<ModelSwitcher />)
    expect(screen.getByText('Claude Fable 5')).toBeTruthy()
  })

  it('opens dropdown on click', () => {
    render(<ModelSwitcher />)
    fireEvent.click(screen.getByText('Claude Fable 5'))
    expect(screen.getByText('Claude Opus 5')).toBeTruthy()
  })
})
