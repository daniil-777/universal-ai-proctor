import { describe, expect, it } from 'vitest'

import { insertAtCursor } from './insertAtCursor'

describe('insertAtCursor', () => {
  it('inserts into an empty field', () => {
    expect(insertAtCursor('', 'Hello', 0)).toEqual({ value: 'Hello', cursor: 5 })
  })

  it('adds a space after a word and none after a space', () => {
    expect(insertAtCursor('Extract', 'totals', 7)).toEqual({ value: 'Extract totals', cursor: 14 })
    expect(insertAtCursor('Extract ', 'totals', 8)).toEqual({ value: 'Extract totals', cursor: 14 })
  })

  it('inserts in the middle and keeps the words apart', () => {
    expect(insertAtCursor('Extract from invoices', 'totals', 8)).toEqual({ value: 'Extract totals from invoices', cursor: 14 })
  })

  it('replaces the selection', () => {
    expect(insertAtCursor('Extract XXX from', 'totals', 8, 11)).toEqual({ value: 'Extract totals from', cursor: 14 })
    // A selection made backwards reports start after end.
    expect(insertAtCursor('abcdef', 'X', 4, 2)).toEqual({ value: 'ab X ef', cursor: 4 })
  })

  it('does not put a space before punctuation', () => {
    expect(insertAtCursor('Hello.', 'world', 5)).toEqual({ value: 'Hello world.', cursor: 11 })
  })

  it('trims the transcript and ignores an empty one', () => {
    expect(insertAtCursor('', '  hi  ', 0)).toEqual({ value: 'hi', cursor: 2 })
    expect(insertAtCursor('abc', '   ', 1)).toEqual({ value: 'abc', cursor: 1 })
  })

  it('clamps a position outside the text', () => {
    expect(insertAtCursor('abc', 'x', 99)).toEqual({ value: 'abc x', cursor: 5 })
    expect(insertAtCursor('abc', 'x', -5)).toEqual({ value: 'x abc', cursor: 1 })
  })
})
