import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ModelSwitcher from '../components/ModelSwitcher'
import { useConfigStore } from '../store'

describe('ModelSwitcher', () => {
  beforeEach(() => {
    useConfigStore.setState({
      activeProfileId: '__env_default__',
      profiles: [
        { id: '__env_default__', name: 'DeepSeek V4 Pro', modelId: 'deepseek-v4-pro' },
        { id: '__env_fast__', name: 'DeepSeek V4 Flash', modelId: 'deepseek-v4-flash' },
      ],
      settings: {
        gitlabEnabled: false,
        browserEnabled: false,
        permissionMode: 'default',
        theme: 'light' as const,
        themeId: 'landscape-mountain',
        themeMode: 'static' as const,
        slideshowInterval: 60,
        slideshowCategory: 'landscape' as const,
        favoriteIds: [] as string[],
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
    expect(useConfigStore.getState().activeProfileId).toBe('__env_fast__')
  })
})
