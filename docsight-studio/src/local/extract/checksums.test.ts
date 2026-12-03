/**
 * Check digits on published examples: the IBANs of ISO 13616 and the SWIFT IBAN registry, the creditor reference of
 * ISO 11649, the QR reference of the Swiss implementation guidelines for the QR-bill. The invalid ones change one
 * character, the length or the country. docsight's `checks/checksums.py` and schwifty give the same verdicts.
 */
import { describe, expect, it } from 'vitest'

import { ibanOk, ibanValid, iso11649Ok, qrReferenceOk } from './checksums'

const IBANS = ['GB82WEST12345698765432', 'DE89370400440532013000', 'FR1420041010050500013M02606',
  'IT60X0542811101000000123456', 'CH9300762011623852957', 'NL91ABNA0417164300', 'BE68539007547034']

describe('IBAN (ISO 13616, ISO 7064 mod 97-10)', () => {
  it.each(IBANS)('%s holds', (iban) => {
    expect(ibanOk(iban)).toBe(true)
    expect(ibanValid(iban)).toBe(true)
  })

  it('reads spaces and small letters as the printed form', () => {
    expect(ibanOk('GB82 WEST 1234 5698 7654 32')).toBe(true)
    expect(ibanOk('gb82west12345698765432')).toBe(true)
  })

  it.each([
    ['a changed digit', 'DE89370400440532013001'],
    ['a letter where the account has digits', 'DE8937040044053201300A'],
    ['one character short for its country', 'GB82WEST1234569876543'],
    ['a country without IBANs', 'XX82WEST12345698765432'],
  ])('fails with %s', (_, iban) => {
    expect(ibanValid(iban)).toBe(false)
  })

  it('fails the mod-97 test with a changed digit', () => {
    expect(ibanOk('DE89370400440532013001')).toBe(false)
  })
})

describe('creditor reference (ISO 11649)', () => {
  it.each(['RF18539007547034', 'RF18 5390 0754 7034', 'RF18000000000539007547034'])('%s holds', (reference) => {
    expect(iso11649Ok(reference)).toBe(true)
  })

  it.each(['RF19539007547034', 'RF185390075470341234567890123', 'RF71Y4A0001234'])('%s fails', (reference) => {
    expect(iso11649Ok(reference)).toBe(false)
  })
})

describe('QR reference (modulo 10, recursive)', () => {
  it('holds for the example of the implementation guidelines, with or without spaces', () => {
    expect(qrReferenceOk('210000000003139471430009017')).toBe(true)
    expect(qrReferenceOk('21 00000 00003 13947 14300 09017')).toBe(true)
  })

  it('fails with a changed check digit or 26 digits', () => {
    expect(qrReferenceOk('210000000003139471430009016')).toBe(false)
    expect(qrReferenceOk('11000000000000000000000000')).toBe(false)
  })
})
