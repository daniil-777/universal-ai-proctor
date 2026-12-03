export interface Insertion {
  value: string
  /** Where the caret belongs afterwards: right after the inserted text. */
  cursor: number
}

/**
 * Inserts `text` into `value`, replacing the selection [start, end). A space is added on either side when the
 * neighbouring character is a word character, so dictated text never glues itself to what is already there.
 */
export function insertAtCursor(value: string, text: string, start: number, end: number = start): Insertion {
  const from = Math.max(0, Math.min(start, end, value.length))
  const to = Math.max(from, Math.min(Math.max(start, end), value.length))
  const before = value.slice(0, from)
  const after = value.slice(to)
  const trimmed = text.trim()
  if (!trimmed) return { value, cursor: to }
  const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : ''
  const trail = after.length > 0 && !/^[\s.,;:!?)]/.test(after) ? ' ' : ''
  const inserted = `${lead}${trimmed}${trail}`
  return { value: `${before}${inserted}${after}`, cursor: before.length + lead.length + trimmed.length }
}
