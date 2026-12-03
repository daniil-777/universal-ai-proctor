import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { applyTheme, THEME_STORAGE_KEY, useApplyTheme, useThemeStore } from './theme'

describe('theme', () => {
  beforeEach(() => useThemeStore.setState({ mode: 'system' }))

  it('forces a scheme with data-theme and follows the system without it', () => {
    const root = document.createElement('html')
    applyTheme('dark', root)
    expect(root.dataset.theme).toBe('dark')
    applyTheme('light', root)
    expect(root.dataset.theme).toBe('light')
    applyTheme('system', root)
    expect(root.hasAttribute('data-theme')).toBe(false)
  })

  it('keeps <html> in step with the switch', () => {
    renderHook(() => useApplyTheme())
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    act(() => useThemeStore.getState().setMode('dark'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    act(() => useThemeStore.getState().setMode('system'))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })

  it('persists the choice under the key the boot script reads', () => {
    act(() => useThemeStore.getState().setMode('light'))
    const stored = JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!) as { state: { mode: string } }
    expect(THEME_STORAGE_KEY).toBe('docsight.studio.theme')
    expect(stored.state.mode).toBe('light')
  })
})
