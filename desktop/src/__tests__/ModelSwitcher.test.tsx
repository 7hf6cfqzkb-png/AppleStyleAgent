import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ModelSwitcher from '../components/ModelSwitcher'
import { useConfigStore } from '../store'

describe('ModelSwitcher', () => {
  beforeEach(() => {
    useConfigStore.setState({
      activeProfileId: '__deepseek_pro__',
      profiles: [
        { id: '__deepseek_pro__', name: 'DeepSeek V4 Pro', modelId: 'deepseek-v4-pro' },
        { id: '__deepseek_flash__', name: 'DeepSeek V4 Flash', modelId: 'deepseek-v4-flash' },
      ],
      settings: {
        gitlabEnabled: false,
        browserEnabled: false,
        permissionMode: 'default',
        theme: 'light' as const,
        glassAlpha: 100,
      },
    })
  })

  it('displays active profile name', () => {
    render(<ModelSwitcher />)
    expect(screen.getByText('DeepSeek V4 Pro')).toBeTruthy()
  })

  it('opens model dropdown on click', () => {
    render(<ModelSwitcher />)
    fireEvent.click(screen.getByText('DeepSeek V4 Pro'))
    expect(screen.getByText('Manage Profiles in Settings')).toBeTruthy()
  })

  it('can switch between profiles', () => {
    render(<ModelSwitcher />)
    fireEvent.click(screen.getByText('DeepSeek V4 Pro'))
    fireEvent.click(screen.getByText('DeepSeek V4 Flash'))
    expect(useConfigStore.getState().activeProfileId).toBe('__deepseek_flash__')
  })
})
