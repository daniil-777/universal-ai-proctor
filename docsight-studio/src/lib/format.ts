/** Formatting helpers. Presentation only: no thresholds, no business rules. */

export function formatPercent(value: number, locale: string, digits = 0): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(value)
}

export function formatSeconds(seconds: number, locale: string): string {
  if (seconds < 0.001) return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(seconds * 1e6) + ' µs'
  if (seconds < 1) return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(seconds * 1000) + ' ms'
  if (seconds < 60) return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(seconds) + ' s'
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds - minutes * 60)
  return `${minutes} min ${rest} s`
}

/** Elapsed time as m:ss, for the recording timer. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'] as const
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`
}

export function formatNumber(value: number, locale: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale, options).format(value)
}
