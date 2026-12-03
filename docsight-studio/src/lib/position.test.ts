import { describe, expect, it } from 'vitest'

import { computePosition } from './position'

const viewport = { width: 1000, height: 800 }

describe('computePosition', () => {
  it('places a menu below its anchor, aligned to the start edge', () => {
    const position = computePosition({ top: 100, left: 200, width: 120, height: 40 }, { width: 180, height: 200 }, viewport)
    expect(position).toEqual({ top: 144, left: 200, placement: 'bottom-start' })
  })

  it('aligns to the end edge for bottom-end', () => {
    const position = computePosition(
      { top: 100, left: 800, width: 40, height: 40 },
      { width: 180, height: 100 },
      viewport,
      'bottom-end',
    )
    expect(position.left).toBe(800 + 40 - 180)
  })

  it('flips above when there is no room below and there is room above', () => {
    const position = computePosition(
      { top: 700, left: 200, width: 120, height: 40 },
      { width: 180, height: 200 },
      viewport,
      'bottom-start',
    )
    expect(position.placement).toBe('top-start')
    expect(position.top).toBe(700 - 200 - 4)
  })

  it('centres a tooltip above and flips below at the top edge', () => {
    const above = computePosition({ top: 300, left: 480, width: 40, height: 40 }, { width: 100, height: 24 }, viewport, 'top', 8)
    expect(above).toEqual({ top: 268, left: 450, placement: 'top' })
    const below = computePosition({ top: 4, left: 480, width: 40, height: 40 }, { width: 100, height: 24 }, viewport, 'top', 8)
    expect(below.placement).toBe('bottom')
    expect(below.top).toBe(52)
  })

  it('never leaves the viewport, even when nothing fits', () => {
    const position = computePosition({ top: 10, left: 990, width: 10, height: 10 }, { width: 400, height: 900 }, viewport)
    expect(position.left).toBeGreaterThanOrEqual(8)
    expect(position.left + 400).toBeLessThanOrEqual(viewport.width - 8)
    expect(position.top).toBe(8)
  })
})
