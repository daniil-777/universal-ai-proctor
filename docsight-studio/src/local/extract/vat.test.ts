/**
 * The VAT validators against python-stdnum: `fixtures/vat-golden.json` holds what `stdnum.eu.vat`, `stdnum.gb.vat`
 * and `stdnum.ch.uid` `validate` return (the compact number) or raise (the exception's class) for the examples of
 * each ported module's own doctests, and for each with its last digit changed.
 */
import { describe, expect, it } from 'vitest'

import golden from './fixtures/vat-golden.json'
import { VatError, VatUnported, chUid, euVat, gbVat } from './vat'

interface VatCase {
  validator: 'eu' | 'gb' | 'ch_uid'
  input: string
  valid?: string
  error?: string
}

const VALIDATORS = { eu: euVat, gb: gbVat, ch_uid: chUid }

function verdict(c: VatCase): { valid: string } | { error: string } {
  try {
    return { valid: VALIDATORS[c.validator](c.input) }
  } catch (error) {
    if (error instanceof VatError) return { error: error.kind }
    throw error
  }
}

describe('VAT validators, as python-stdnum validates', () => {
  it.each((golden as VatCase[]).map((c) => [`${c.validator} ${c.input}`, c] as const))('%s', (_, c) => {
    expect(verdict(c)).toEqual(c.valid !== undefined ? { valid: c.valid } : { error: c.error })
  })

  it('does not judge a number of a member state whose validator is not ported', () => {
    for (const number of ['CZ25123891', 'HU12892312', 'RO18547290', 'EU372022452']) {
      expect(() => euVat(number)).toThrow(VatUnported)
    }
  })
})
