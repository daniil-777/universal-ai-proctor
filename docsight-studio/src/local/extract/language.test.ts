/**
 * Language detection against docsight's `stages/assemble_text.py` `languages` with the assemble stage's defaults:
 * `fixtures/language-golden.json` holds what it returns for each set of texts.
 */
import { describe, expect, it } from 'vitest'

import golden from './fixtures/language-golden.json'
import { detectLanguages } from './index'

describe('detectLanguages, as languages() detects', () => {
  it.each(golden.map((c) => [c.texts.join(' | ').slice(0, 60), c] as const))('%s', (_, c) => {
    expect(detectLanguages(c.texts)).toEqual(c.expected)
  })
})
