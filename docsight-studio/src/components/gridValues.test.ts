import { describe, expect, it } from 'vitest'

import { compareGridValues } from './gridValues'

describe('compareGridValues', () => {
  it('compares numbers numerically', () => {
    expect(compareGridValues(2, 10)).toBeLessThan(0)
    expect(compareGridValues(10, 2)).toBeGreaterThan(0)
    expect(compareGridValues(3, 3)).toBe(0)
  })

  it('compares text naturally: invoice_2 before invoice_10, and without regard to case', () => {
    expect(compareGridValues('invoice_2.pdf', 'invoice_10.pdf')).toBeLessThan(0)
    expect(compareGridValues('alpha', 'Beta')).toBeLessThan(0)
    expect(compareGridValues('same', 'same')).toBe(0)
  })

  it('puts empty values last, whatever the other value is', () => {
    expect(compareGridValues(null, 5)).toBeGreaterThan(0)
    expect(compareGridValues('x', undefined)).toBeLessThan(0)
    expect(compareGridValues(null, undefined)).toBeGreaterThan(0)
    expect(compareGridValues(null, null)).toBe(0)
  })

  it('sorts a mixed column into a stable, readable order', () => {
    const values = ['scan_0113.jpg', null, 'invoice_10.pdf', 'invoice_9.pdf', undefined, 'Invoice_1.pdf']
    expect([...values].sort(compareGridValues).slice(0, 4)).toEqual(['Invoice_1.pdf', 'invoice_9.pdf', 'invoice_10.pdf', 'scan_0113.jpg'])
  })
})
