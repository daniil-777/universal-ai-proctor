/**
 * Review of a record: a reviewer accepts, corrects or marks a value not in the document, and the queue of values
 * that need a person, worst first (`core/jobs_review.py` `ReviewAction`, `_apply`, `reviewed` and `queue`).
 */
import type { BBox, CheckResult, Evidence, FieldValue, ResultRecord, TaskSpec } from '@/api/types'

import { pyFloat, pyRepr } from './py'

/** `ReviewAction` without the record id: what a reviewer did with one field value. */
export interface ReviewAction {
  field: string
  action: 'accept' | 'correct' | 'not_in_document'
  value?: unknown
  page?: number | null
  bbox?: BBox | null
  reason?: string | null
  reviewer?: string
}

/** `ReviewItem`: one value that needs a person. */
export interface ReviewItem {
  record_id: string
  doc_id: string
  field: string
  value: unknown
  raw: string | null
  status: 'flagged' | 'rejected'
  confidence: number | null
  evidence: Evidence[]
  checks: CheckResult[]
}

const OPEN: readonly string[] = ['rejected', 'flagged']
const WORST: Readonly<Record<string, number>> = { rejected: 0, flagged: 1 }

/** A review that cannot be applied, with docsight's error code (`input.invalid`, `review.not_found`). */
export class ReviewError extends Error {
  readonly code: string

  constructor(message: string, code: string) {
    super(message)
    this.code = code
  }
}

/** `ReviewAction`'s validation. */
function validate(action: ReviewAction): void {
  const field = action.field
  if (!field || [...field].length > 200) throw new ReviewError('a field path has 1 to 200 characters', 'input.invalid')
  if (!['accept', 'correct', 'not_in_document'].includes(action.action)) {
    throw new ReviewError(`no review action ${pyRepr(String(action.action))}`, 'input.invalid')
  }
  const page = action.page ?? null
  if (page !== null && !(Number.isInteger(page) && page >= 1)) {
    throw new ReviewError('a page is a whole number from 1', 'input.invalid')
  }
  if ((action.reason ?? '').length > 64) throw new ReviewError('a reason code has at most 64 characters', 'input.invalid')
  if ((action.reviewer ?? '').length > 200) throw new ReviewError('a reviewer has at most 200 characters', 'input.invalid')
  if (action.action === 'correct' && (action.value === null || action.value === undefined || !action.reason)) {
    throw new ReviewError('a correction needs a value and a reason code', 'input.invalid')
  }
  if ((page === null) !== ((action.bbox ?? null) === null)) {
    throw new ReviewError('evidence needs both a page and a box', 'input.invalid')
  }
}

/** `_split`: `lines[0].amount` as name, index and key; a bare name alone. */
function split(path: string): [string, number | null, string | null] {
  const at = path.indexOf('[')
  if (at < 0) return [path, null, null]
  const rest = path.slice(at + 1)
  const close = rest.indexOf('].')
  const index = close < 0 ? rest : rest.slice(0, close)
  const key = close < 0 ? '' : rest.slice(close + 2)
  if (!/^[0-9]+$/.test(index) || !key) {
    throw new ReviewError(`no field path ${pyRepr(path)}; use name or name[i].key`, 'input.invalid')
  }
  return [path.slice(0, at), Number(index), key]
}

const isLeaf = (item: unknown): item is Record<string, unknown> =>
  typeof item === 'object' && item !== null && !Array.isArray(item)

/** `_leaf`: the stored value a path names, or null. */
function leafOf(fields: Readonly<Record<string, unknown>>, path: string): FieldValue | null {
  const [head, index, key] = split(path)
  let item: unknown = Object.hasOwn(fields, head) ? fields[head] : undefined
  if (index !== null && key !== null) {
    const rows: unknown[] = Array.isArray(item) ? (item as unknown[]) : []
    const row = rows[index]
    item = index < rows.length && isLeaf(row) ? row[key] : undefined
  }
  return isLeaf(item) ? (item as unknown as FieldValue) : null
}

/** `_leaves`: every stored value with its path, list items included. */
function leavesOf(record: ResultRecord): Array<[string, FieldValue]> {
  const out: Array<[string, FieldValue]> = []
  for (const [name, item] of Object.entries(record.fields as Record<string, unknown>)) {
    if (Array.isArray(item)) {
      item.forEach((row: unknown, i) => {
        if (!isLeaf(row)) return
        for (const [key, value] of Object.entries(row)) {
          if (isLeaf(value)) out.push([`${name}[${i}].${key}`, value as unknown as FieldValue])
        }
      })
    } else if (isLeaf(item)) out.push([name, item as unknown as FieldValue])
  }
  return out
}

/** Python `str(value)` of a value read from JSON. */
function pyStr(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : pyFloat(value)
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

/**
 * Apply one review action to a record, as `reviewed` lays the review log over a result: the value changes as
 * `_apply` changes it, a `review.<action>` check is appended, and the record's status becomes the worst status
 * still open (record checks no longer count). Returns a new record; the one given is not changed.
 *
 * `task` is not read: docsight's review runs no check again. `docId` names the document of the evidence when the
 * record names none. Throws `ReviewError` for an incomplete action or a field the record does not have.
 */
export function applyReview(record: ResultRecord, _task: TaskSpec, action: ReviewAction, docId: string): ResultRecord {
  validate(action)
  const copy = structuredClone(record)
  const leaf = leafOf(copy.fields, action.field)
  if (leaf === null) {
    throw new ReviewError(`record ${copy.record_id} has no field ${pyRepr(action.field)}`, 'review.not_found')
  }
  const reason = action.reason ?? ''
  const checks: CheckResult[] = [...leaf.checks,
    { check: `review.${action.action}`, status: 'pass', message: reason, data: {} }]
  if (action.action === 'accept') {
    Object.assign(leaf, { status: leaf.value !== null && leaf.value !== undefined ? 'ok' : 'missing', checks })
  } else {
    const value = action.action === 'correct' ? (action.value ?? null) : null
    const evidence: Evidence[] = []
    if (action.bbox && value !== null) {
      evidence.push({ doc_id: copy.doc_ids[0] ?? docId, page: action.page ?? 1, element_id: 'review', cell: null,
        quote: pyStr(value), bbox: action.bbox, match: 1.0 })
    }
    Object.assign(leaf, { value, raw: value === null ? null : pyStr(value), status: 'corrected', confidence: 1.0,
      evidence, checks, provenance: null })
  }
  const still = leavesOf(copy).map(([, item]) => item.status).filter((s) => OPEN.includes(s))
    .sort((a, b) => (WORST[a] ?? 0) - (WORST[b] ?? 0))
  copy.status = (still[0] ?? 'ok') as ResultRecord['status']
  return copy
}

/** `queue`: the flagged and rejected values of the records, rejected first, then the least confident, by document. */
export function reviewItems(records: readonly ResultRecord[]): ReviewItem[] {
  const items: ReviewItem[] = []
  for (const record of records) {
    for (const [path, leaf] of leavesOf(record)) {
      if (leaf.status !== 'flagged' && leaf.status !== 'rejected') continue
      items.push({
        record_id: record.record_id, doc_id: record.doc_ids[0] ?? '', field: path, value: leaf.value ?? null,
        raw: leaf.raw ?? null, status: leaf.status, confidence: leaf.confidence ?? null, evidence: leaf.evidence ?? [],
        checks: leaf.checks ?? [],
      })
    }
  }
  const key = (item: ReviewItem): [number, number, string] =>
    [WORST[item.status] ?? 0, item.confidence ?? -1.0, item.doc_id]
  return items.sort((a, b) => {
    const [x, y] = [key(a), key(b)]
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0)
  })
}
