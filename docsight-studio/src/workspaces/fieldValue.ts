import type { FieldSpec, FieldValue } from '@/api/types'
import { formatNumber } from '@/lib/format'

/** A field value as the text of a cell. Numbers follow the locale; everything else is shown as stored. */
export function formatFieldValue(value: FieldValue, spec: FieldSpec | undefined, locale: string): string | null {
  if (value.value === null || value.value === undefined) return null
  if (typeof value.value === 'number') {
    return formatNumber(value.value, locale, spec?.type === 'integer' ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  return String(value.value)
}
