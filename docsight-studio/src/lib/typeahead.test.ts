import { describe, expect, it } from 'vitest'

import { createTypeahead } from './typeahead'

const labels = ['Apple', 'Banana', 'Blueberry']

describe('createTypeahead', () => {
  it('jumps to the next label that starts with the typed letter', () => {
    const find = createTypeahead()
    expect(find('b', labels, -1, 0)).toBe(1)
  })

  it('cycles through the matches when the same letter is repeated', () => {
    const find = createTypeahead()
    expect(find('b', labels, -1, 0)).toBe(1)
    expect(find('b', labels, 1, 100)).toBe(2)
    expect(find('b', labels, 2, 200)).toBe(1)
  })

  it('narrows by prefix when different letters follow quickly', () => {
    const find = createTypeahead()
    expect(find('b', labels, -1, 0)).toBe(1)
    expect(find('l', labels, 1, 100)).toBe(2)
  })

  it('starts over after a pause', () => {
    const find = createTypeahead(500)
    expect(find('b', labels, -1, 0)).toBe(1)
    expect(find('a', labels, 1, 1000)).toBe(0)
  })

  it('ignores case, keys that are not characters, and letters without a match', () => {
    const find = createTypeahead()
    expect(find('A', labels, 1, 0)).toBe(0)
    expect(find('Enter', labels, 0, 1000)).toBe(-1)
    expect(find(' ', labels, 0, 2000)).toBe(-1)
    expect(find('z', labels, 0, 3000)).toBe(-1)
  })
})
