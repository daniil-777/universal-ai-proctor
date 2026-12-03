import { describe, expect, it, vi } from 'vitest'

import { dispatchViewerKey, type ViewerKeyActions } from './viewerKeys'

function setup(selected = true) {
  const actions: ViewerKeyActions = {
    page: vi.fn(),
    toggleLayers: vi.fn(),
    nextEvidence: vi.fn(),
    stepElement: vi.fn(),
    zoom: vi.fn(),
    fitPage: vi.fn(),
    clearSelection: vi.fn(() => selected),
  }
  const press = (key: string, modifiers: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
    dispatchViewerKey({ key, ctrlKey: false, metaKey: false, altKey: false, ...modifiers }, actions)
  return { actions, press }
}

describe('dispatchViewerKey', () => {
  it('arrow keys and PageUp/PageDown change the page', () => {
    const { actions, press } = setup()
    expect(press('ArrowRight')).toBe(true)
    expect(press('PageDown')).toBe(true)
    expect(press('ArrowLeft')).toBe(true)
    expect(press('PageUp')).toBe(true)
    expect(vi.mocked(actions.page).mock.calls).toEqual([[1], [1], [-1], [-1]])
  })

  it('L toggles the layers and E jumps to the next evidence, in either case', () => {
    const { actions, press } = setup()
    press('l')
    press('L')
    press('e')
    press('E')
    expect(actions.toggleLayers).toHaveBeenCalledTimes(2)
    expect(actions.nextEvidence).toHaveBeenCalledTimes(2)
  })

  it('brackets step through elements; plus, minus and zero zoom', () => {
    const { actions, press } = setup()
    press(']')
    press('[')
    press('+')
    press('=')
    press('-')
    press('0')
    expect(vi.mocked(actions.stepElement).mock.calls).toEqual([[1], [-1]])
    expect(vi.mocked(actions.zoom).mock.calls).toEqual([[1], [1], [-1]])
    expect(actions.fitPage).toHaveBeenCalledTimes(1)
  })

  it('Esc is handled only when there was a selection to clear', () => {
    expect(setup(true).press('Escape')).toBe(true)
    expect(setup(false).press('Escape')).toBe(false)
  })

  it('leaves browser and system shortcuts alone', () => {
    const { actions, press } = setup()
    expect(press('l', { ctrlKey: true })).toBe(false)
    expect(press('ArrowRight', { altKey: true })).toBe(false)
    expect(press('0', { metaKey: true })).toBe(false)
    expect(press('x')).toBe(false)
    expect(actions.toggleLayers).not.toHaveBeenCalled()
    expect(actions.page).not.toHaveBeenCalled()
  })
})
