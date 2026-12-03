/**
 * The task stages of one document in the browser: `extract` (`stages/extract.py`), `verify` and `decide`
 * (`stages/verify.py`), with the record shape of `stages/task_fields.py`.
 *
 * The candidates come from the finance finders the browser has, in the order of their ids, then from the
 * browser's own label finder for the fields no finance finder reads. Fields of type list or object (line items,
 * transactions) are not read in the browser: they stand in the record as missing, without a decision, and do not
 * count towards the record's status.
 */
import type { Decision, Document, FieldSpec, FieldValue, ResultRecord, TaskSpec } from '@/api/types'

import { runFieldChecks, runRecordChecks, type CheckEnv } from './checks'
import { classifyDocument } from './classify'
import { findIbans, findLabels, findReferences, findVatIds, type FinderContext } from './finders'
import { findGenericLabels } from './generic'
import { readsValues } from './planner'
import { type Candidate, plain } from './results'
import { ARITHMETIC, confidence, decide, fieldClass, fuse, worst, type Fused } from './scoring'

/** What `extractDocument` gives back for one document. */
export interface ExtractOutcome {
  /** The type the document was read as; null when no cue matched. */
  docType: string | null
  /** The record of the document; null when the task reads no values or the document is not of a type it asks for. */
  record: ResultRecord | null
  /** One decision per field the task asks for, scope `field:<doc_id>:<path>`. */
  decisions: Decision[]
  /** Values the record checks read that the task did not ask for, such as the VAT rate, by path. */
  supports: Record<string, unknown>
}

/** The finders of the finance pack the browser runs, by id, with the document types they read. */
const FINDERS: ReadonlyArray<[string, (type: string) => boolean, (d: Document, c: FinderContext) => Candidate[]]> = [
  ['finance.iban', (t) => t.startsWith('finance.'), findIbans],
  ['finance.labels', (t) => t.startsWith('finance.'), findLabels],
  ['finance.reference', (t) => ['finance.qr_bill', 'finance.invoice', 'finance.payment_order'].includes(t),
    findReferences],
  ['finance.vat_id', (t) => ['finance.invoice', 'finance.receipt', 'finance.contract', 'finance.account_opening']
    .includes(t), findVatIds],
]

const ITEM = /^([a-z][a-z0-9_]*)\[([0-9]+)\]\.([a-z][a-z0-9_]*)$/

/** `top`: the top-level field of a path. */
function top(path: string): string {
  return ITEM.exec(path)?.[1] ?? path
}

/** `ExtractStage.run` after classification: every candidate for the fields of the task. */
export function findCandidates(task: TaskSpec, document: Document, docType: string | null): Candidate[] {
  const ctx: FinderContext = { fields: task.fields, language: document.languages[0] ?? null }
  let found: Candidate[] = []
  if (docType !== null) {
    for (const [, reads, find] of FINDERS) if (reads(docType)) found = found.concat(find(document, ctx))
  }
  found = found.concat(findGenericLabels(document, task))
  if (!task.record_checks.length) {
    const wanted = new Set(task.fields.map((f) => f.name))
    found = found.filter((c) => wanted.has(c.field.split('[', 1)[0]?.split('.', 1)[0] ?? c.field))
  }
  return found
}

function missing(): FieldValue {
  return { evidence: [], value: null, raw: null, confidence: null, status: 'missing', checks: [], provenance: null }
}

interface Verified {
  path: string
  spec: FieldSpec
  value: FieldValue
  others: string[]
}

/** A decision id of the form docsight uses (`dc_` and 32 hex digits), derived from the scope so runs repeat. */
function decisionId(scope: string): string {
  let out = ''
  for (const seed of [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b]) {
    let hash = seed >>> 0
    for (let i = 0; i < scope.length; i += 1) hash = Math.imul(hash ^ scope.charCodeAt(i), 0x01000193) >>> 0
    out += hash.toString(16).padStart(8, '0')
  }
  return `dc_${out}`
}

/** `VerifyStage.run`: fuse, check and score each wanted path. */
function verify(task: TaskSpec, document: Document, candidates: readonly Candidate[]):
  { fields: Verified[]; recordChecks: ResultRecord['checks']; support: Record<string, FieldValue> } {
  const env: CheckEnv = { task, language: document.languages[0] ?? null }
  const fusedOf = (path: string): Fused => fuse(candidates.filter((c) => c.field === path))
  const fields: Verified[] = []
  const values: Record<string, FieldValue> = {}
  for (const spec of task.fields) {
    if (spec.type === 'list' || spec.type === 'object') continue
    const fused = fusedOf(spec.name)
    const chosen = fused.chosen
    let value = missing()
    if (chosen !== null) {
      const evidence = [chosen, ...fused.agreeing].flatMap((c) => c.evidence).slice(0, 4)
      value = { ...value, value: plain(chosen.value), raw: chosen.raw, evidence, checks: [...chosen.checks],
        status: 'flagged' }
    }
    fields.push({ path: spec.name, spec, value, others: fused.others })
    values[spec.name] = value
  }
  const support: Record<string, FieldValue> = {}
  for (const cand of candidates) {
    if (Object.hasOwn(values, cand.field) || Object.hasOwn(values, top(cand.field)) ||
      Object.hasOwn(support, cand.field)) continue
    const found = fusedOf(cand.field).chosen
    if (found !== null) {
      support[cand.field] = { ...missing(), value: plain(found.value), raw: found.raw,
        evidence: found.evidence.slice(0, 1), status: 'ok' }
    }
  }
  for (const item of fields) {
    if (item.spec.checks.length && item.value.value !== null) {
      item.value.checks = [...item.value.checks, ...runFieldChecks(item.spec, item.value, values, env)]
    }
  }
  const recordChecks = task.record_checks.length && fields.length
    ? runRecordChecks(task, { ...support, ...values }, env) : []
  const arithmetic = recordChecks.filter((c) => ARITHMETIC.includes(c.check) && c.status === 'pass')
  for (const item of fields) {
    const fused = fusedOf(item.path)
    const numeric = fused.chosen !== null && fused.chosen.type === 'number'
    const score = confidence(fused, [...item.value.checks, ...(numeric ? arithmetic : [])])
    if (item.value.value !== null) item.value.confidence = score.value
  }
  return { fields, recordChecks, support }
}

/**
 * Read one document for a task: classify it, gather candidates, verify and decide (`extract`, `verify` and
 * `decide`). Pure: the same task and document give the same outcome, decision ids included.
 */
export function extractDocument(task: TaskSpec, document: Document): ExtractOutcome {
  const docType = classifyDocument(document, task)
  const none: ExtractOutcome = { docType, record: null, decisions: [], supports: {} }
  if (!readsValues(task)) return none
  if (task.doc_types.length && (docType === null || !task.doc_types.includes(docType))) return none
  const docId = document.doc_id
  const verified = verify(task, document, findCandidates(task, document, docType))
  const leaves: Record<string, FieldValue> = {}
  const statuses: string[] = []
  const decisions: Decision[] = []
  for (const item of verified.fields) {
    const klass = fieldClass(item.spec.critical)
    const score = item.value.value !== null ? item.value.confidence : null
    let [status, rule, reason] = decide(score, item.value.checks, klass)
    if (status === 'missing' && !item.spec.required) {
      rule = 'decide.accept'
      reason = 'Not stated in the document, and not required.'
    }
    if (item.others.length && item.spec.critical && status === 'ok') {
      [status, rule, reason] = ['flagged', 'decide.review', 'Sources disagree on a critical field.']
    }
    leaves[item.path] = { ...item.value, status }
    if (item.spec.required || status === 'flagged' || status === 'rejected') statuses.push(status)
    const scope = `field:${docId}:${item.path}`
    decisions.push({
      id: decisionId(scope), scope, kind: rule === 'decide.accept' ? 'accept' : status === 'rejected' ? 'reject' : 'flag',
      chosen: status, reason, rule,
      signals: { confidence: score || 0, class: klass,
        checks_failed: item.value.checks.filter((c) => c.status === 'fail').length },
      alternatives: item.others.slice(0, 3),
    })
  }
  for (const check of verified.recordChecks) if (check.status === 'fail' || check.status === 'warn') statuses.push('flagged')
  const fields: Record<string, FieldValue> = {}
  for (const spec of task.fields) {
    const leaf = spec.type === 'list' || spec.type === 'object' ? missing() : leaves[spec.name]
    if (leaf) fields[spec.name] = leaf
  }
  const record: ResultRecord = { record_id: docId, doc_ids: [docId], fields, checks: verified.recordChecks,
    status: worst(statuses) }
  return { docType, record, decisions, supports: verified.support }
}
