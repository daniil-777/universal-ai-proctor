import { describe, expect, it } from 'vitest'

import { diffWords } from './diffWords'

describe('diffWords', () => {
  it('reports identical readings as one unchanged run', () => {
    expect(diffWords('Invoice date 14.03.2026', 'Invoice date 14.03.2026')).toEqual([{ kind: 'same', text: 'Invoice date 14.03.2026' }])
  })

  it('marks a changed word as removed then added', () => {
    expect(diffWords('Invoice date 14.03.2026', 'Invoice date 14.08.2026')).toEqual([
      { kind: 'same', text: 'Invoice date' },
      { kind: 'removed', text: '14.03.2026' },
      { kind: 'added', text: '14.08.2026' },
    ])
  })

  it('finds insertions and deletions around unchanged words', () => {
    expect(diffWords('a b', 'a b c')).toEqual([
      { kind: 'same', text: 'a b' },
      { kind: 'added', text: 'c' },
    ])
    expect(diffWords('a b c', 'a c')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'same', text: 'c' },
    ])
  })

  it('handles empty readings and ignores extra white space', () => {
    expect(diffWords('', '')).toEqual([])
    expect(diffWords('', 'x  y')).toEqual([{ kind: 'added', text: 'x y' }])
    expect(diffWords(' x\n y ', '')).toEqual([{ kind: 'removed', text: 'x y' }])
  })

  it('every word of both readings appears exactly once in the result', () => {
    const base = 'Pos Description Qty Unit price Amount 1 Freight Zürich to Basel 4 pallets'
    const other = 'Pos Description Oty Unit price Amount l Freight Zurich to Basel 4 pallets extra'
    const parts = diffWords(base, other)
    const rebuilt = (kinds: string[]) => parts.filter((part) => kinds.includes(part.kind)).map((part) => part.text).join(' ')
    expect(rebuilt(['same', 'removed'])).toBe(base)
    expect(rebuilt(['same', 'added'])).toBe(other)
  })

  it('falls back to a plain replace for very long texts instead of stalling', () => {
    const long = Array.from({ length: 600 }, (_, index) => `w${index}`).join(' ')
    const parts = diffWords(long, `${long} tail`)
    expect(parts.map((part) => part.kind)).toEqual(['removed', 'added'])
  })
})
