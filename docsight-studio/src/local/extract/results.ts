/**
 * Check results and candidates: `checks/results.py` (results, rule outcomes and `combine`), `model/candidates.py`
 * `Candidate` as the rule finders make it, and `stages/task_fields.py` `plain`.
 */
import type { CheckResult, Evidence } from '@/api/types'

import { Dec } from './decimal'

export type Status = CheckResult['status']
export type RuleStatus = Status | 'n/a'
const WORST_FIRST: readonly Status[] = ['fail', 'warn', 'skip', 'pass']

/** `_json_safe`: data as it reads back from stored JSON, numbers as fixed-point text. */
export function jsonSafe(value: unknown): unknown {
  if (value instanceof Dec) return value.plain()
  if (Array.isArray(value)) return value.map(jsonSafe)
  if (value instanceof Set) return [...value].map(jsonSafe)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]))
  }
  return value
}

function result(check: string, status: Status, message: string, data: Record<string, unknown>): CheckResult {
  return { check, status, message, data: jsonSafe(data) as Record<string, unknown> }
}

export const passed = (check: string, message = '', data: Record<string, unknown> = {}): CheckResult =>
  result(check, 'pass', message, data)
export const failed = (check: string, message: string, data: Record<string, unknown> = {}): CheckResult =>
  result(check, 'fail', message, data)
export const warned = (check: string, message: string, data: Record<string, unknown> = {}): CheckResult =>
  result(check, 'warn', message, data)
export const skipped = (check: string, message: string, data: Record<string, unknown> = {}): CheckResult =>
  result(check, 'skip', message, data)

/** `RuleOutcome`: what one rule of a check found; `n/a` when the record has none of its fields. */
export interface RuleOutcome {
  name: string
  status: RuleStatus
  message: string
  data: Record<string, unknown>
}

export function outcome(name: string, status: RuleStatus, message = '', data: Record<string, unknown> = {}):
  RuleOutcome {
  return { name, status, message, data }
}

/** `combine`: the worst rule decides; the message joins the deciding rules' messages, at most `limit` of them. */
export function combine(check: string, outcomes: readonly RuleOutcome[], nothing: string, limit = 5): CheckResult {
  const judged = outcomes.filter((o) => o.status !== 'n/a')
  const rules = outcomes.map((o) => ({ name: o.name, status: o.status, message: o.message, ...o.data }))
  if (!judged.length) return result(check, 'skip', nothing, { rules })
  const status = WORST_FIRST.find((s) => judged.some((o) => o.status === s)) ?? 'pass'
  const decisive = judged.filter((o) => o.status === status)
  let message = decisive.slice(0, limit).map((o) => o.message).filter(Boolean).join(' ')
  if (decisive.length > limit) message += ` (and ${decisive.length - limit} more)`
  return result(check, status, message, { ...decisive[0]?.data, rules })
}

/** The value of a candidate: a `Dec` for a number, an ISO string for a date, else as read. */
export type Value = Dec | string | number | boolean

/** `Candidate` as a rule finder makes it (`origin = "rule"`, `source = "rule"`). */
export interface Candidate {
  field: string
  type: string
  value: Value
  unit: string | null
  raw: string
  evidence: Evidence[]
  origin: 'rule'
  level: number
  producer: string
  checks: CheckResult[]
  confidence: number | null
  confidence_reason: string
}

/** `plain`: a value as JSON gives it back; a number as `str(Decimal)`. */
export function plain(value: Value): string | number | boolean {
  return value instanceof Dec ? value.toString() : value
}
