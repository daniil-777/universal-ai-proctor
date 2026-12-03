import { describe, expect, it } from 'vitest'

import { formatBytes, formatClock, formatNumber, formatPercent, formatSeconds } from './format'

describe('format', () => {
  it('formats a share as a percentage in the locale', () => {
    expect(formatPercent(0.71, 'en')).toBe('71%')
    expect(formatPercent(0.715, 'en', 1)).toBe('71.5%')
    expect(formatPercent(0.71, 'de')).toMatch(/^71\s%$/)
  })

  it('picks the unit that keeps a duration readable', () => {
    expect(formatSeconds(0.0002, 'en')).toBe('200 µs')
    expect(formatSeconds(0.11, 'en')).toBe('110 ms')
    expect(formatSeconds(3.8, 'en')).toBe('3.8 s')
    expect(formatSeconds(3.8, 'de')).toBe('3,8 s')
    expect(formatSeconds(754, 'en')).toBe('12 min 34 s')
  })

  it('formats elapsed recording time as m:ss', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(7300)).toBe('0:07')
    expect(formatClock(65_000)).toBe('1:05')
    expect(formatClock(-10)).toBe('0:00')
  })

  it('formats sizes with binary units', () => {
    expect(formatBytes(512, 'en')).toBe('512 B')
    expect(formatBytes(1536, 'en')).toBe('1.5 KB')
    expect(formatBytes(284_112, 'en')).toBe('277 KB')
    expect(formatBytes(48_300_000, 'en')).toBe('46.1 MB')
    expect(formatBytes(48_300_000, 'de')).toBe('46,1 MB')
  })

  it('formats numbers with the options given', () => {
    expect(formatNumber(1234.5, 'en', { minimumFractionDigits: 2 })).toBe('1,234.50')
    expect(formatNumber(10000, 'de')).toBe('10.000')
  })
})
