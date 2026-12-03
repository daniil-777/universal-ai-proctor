/**
 * Fusion, the confidence rule (version 1) and deciding: `extraction/scoring.py`, for the candidates of the rule
 * finders the browser runs (every one `origin = "rule"`, source `rule`, precedence rank 1).
 */
import type { CheckResult } from '@/api/types'

import { pyFixed, pyFloat, pyRound } from './py'
import { type Candidate, plain } from './results'

export type Status = 'ok' | 'flagged' | 'rejected' | 'missing'
export type FieldClass = 'critical' | 'normal' | 'text'

const CAP = 0.99
export const CHECKSUMS: readonly string[] = ['finance.iban_mod97', 'finance.creditor_reference', 'finance.qr_reference',
  'finance.ahv_ean13', 'finance.luhn', 'chemistry.cas_checksum', 'finance.mrz_check_digits', 'finance.vat_id']
export const ARITHMETIC: readonly string[] = ['generic.sum', 'finance.invoice_arithmetic', 'finance.statement_reconciles']

/** `Thresholds`: accept at or above `accept`, review down to `review`, reject below. */
export const THRESHOLDS: Readonly<Record<FieldClass, { accept: number; review: number }>> = {
  critical: { accept: 0.97, review: 0.6 },
  normal: { accept: 0.9, review: 0.5 },
  text: { accept: 0.8, review: 0.5 },
}

/** `Candidate.rank`: the precedence of its origin; a rule finder's candidate is 1. */
const RANK = 1

/** `Fused`: the chosen candidate, those that agree with it, and the raw texts of the other values. */
export interface Fused {
  chosen: Candidate | null
  agreeing: Candidate[]
  others: string[]
}

function passedChecksum(item: Candidate): boolean {
  return item.checks.some((c) => c.status === 'pass' && CHECKSUMS.includes(c.check))
}

/** `fuse`: group by value; a group with a passed checksum first, then precedence, then distinct producers. */
export function fuse(candidates: readonly Candidate[]): Fused {
  if (!candidates.length) return { chosen: null, agreeing: [], others: [] }
  const groups = new Map<string, Candidate[]>()
  for (const item of candidates) {
    const key = `${item.type}:${String(plain(item.value))}`
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  const order = (items: Candidate[]): [number, number, number] =>
    [items.some(passedChecksum) ? 0 : 1, RANK, -new Set(items.map((c) => c.producer)).size]
  const ranked = [...groups.values()].map((items) => ({ items, key: order(items) })).sort((a, b) => {
    for (let i = 0; i < 3; i += 1) {
      const d = (a.key[i] ?? 0) - (b.key[i] ?? 0)
      if (d !== 0) return d
    }
    return 0
  }).map((entry) => entry.items)
  const best = ranked[0] ?? []
  return {
    chosen: best[0] ?? null,
    agreeing: best.slice(1),
    others: ranked.slice(1).map((items) => items[0]?.raw ?? ''),
  }
}

/** One step of the rule: the signal and the score after it. */
export interface Step {
  signal: string
  score: number
}

/** `Score`: a confidence with the steps that made it. */
export interface Score {
  value: number
  explained: Step[]
}

/** `base_of` for a rule finder's candidate: 0.97 with a passed checksum, 0.95 on native text, else OCR's 0.85. */
function baseOf(item: Candidate): [string, number] {
  if (passedChecksum(item)) return ['source: rule with checksum', 0.97]
  if (item.level === 0) return ['source: native text', 0.95]
  return ['source: OCR, mean token confidence', 0.85]
}

/** `confidence`: the score of the chosen value by the transparent rule of spec/06. */
export function confidence(fused: Fused, checks: readonly CheckResult[] = []): Score {
  const item = fused.chosen
  if (item === null) return { value: 0, explained: [{ signal: 'no value', score: 0 }] }
  const [signal, base] = baseOf(item)
  const score: Score = { value: base, explained: [{ signal, score: base }] }
  const step = (name: string, value: number): void => {
    score.value = pyRound(Math.min(1, Math.max(0, value)), 4)
    score.explained.push({ signal: name, score: score.value })
  }
  const match = Math.min(1, ...item.evidence.map((e) => e.match))
  if (match < 1) step(`evidence match ${pyFixed(match, 2)}`, score.value * match)
  const every = [...item.checks, ...checks]
  if (every.some((c) => c.status === 'pass' && (CHECKSUMS.includes(c.check) || ARITHMETIC.includes(c.check)))) {
    step('a checksum or arithmetic check passed', Math.min(CAP, 1 - (1 - score.value) / 2))
  }
  const others = new Map<string, Candidate>()
  for (const other of fused.agreeing) if (other.producer !== item.producer) others.set(other.producer, other)
  for (const other of others.values()) {
    const [, b] = baseOf(other)
    step(`agrees with ${other.producer}`, Math.min(CAP, 1 - (1 - score.value) * (1 - b)))
  }
  if (fused.others.length) step('sources disagree', Math.min(score.value, 0.5))
  if (every.some((c) => c.status === 'fail')) step('a check failed', Math.min(score.value, 0.3))
  else if (every.some((c) => c.status === 'warn')) step('a check warned', Math.min(score.value, 0.7))
  return score
}

/** `field_class`: critical fields have their own thresholds; the planner marks no field as free text. */
export function fieldClass(critical: boolean): FieldClass {
  return critical ? 'critical' : 'normal'
}

/** `decide`: the status, the rule id and a sentence, by the thresholds of the class. */
export function decide(score: number | null, checks: readonly CheckResult[], klass: FieldClass):
  [Status, string, string] {
  if (score === null) return ['missing', 'decide.review', 'No value with evidence was found.']
  const limits = THRESHOLDS[klass]
  const failed = checks.filter((c) => c.status === 'fail').map((c) => c.check)
  const warned = checks.filter((c) => c.status === 'warn').map((c) => c.check)
  if (score >= limits.accept && !failed.length && !(klass === 'critical' && warned.length)) {
    return ['ok', 'decide.accept',
      `Accepted at ${pyFixed(score, 2)} (${klass}, threshold ${pyFixed(limits.accept, 2)}).`]
  }
  if (score >= limits.review) {
    const why = failed.length ? `; failed: ${failed.join(', ')}` : ''
    return ['flagged', 'decide.review',
      `Sent to review at ${pyFixed(score, 2)} (${klass}, accept at ${pyFloat(limits.accept)})${why}.`]
  }
  return ['rejected', 'decide.reject', `Rejected at ${pyFixed(score, 2)}, below ${pyFixed(limits.review, 2)} (${klass}).`]
}

const STATUS_ORDER: Readonly<Record<string, number>> = { ok: 0, corrected: 0, missing: 1, flagged: 2, rejected: 3 }

/** `worst`: the record status from field and check statuses. */
export function worst(statuses: readonly string[]): 'ok' | 'flagged' | 'rejected' {
  const rank = Math.max(0, ...statuses.map((s) => STATUS_ORDER[s] ?? 0))
  return rank >= 3 ? 'rejected' : rank >= 1 ? 'flagged' : 'ok'
}
