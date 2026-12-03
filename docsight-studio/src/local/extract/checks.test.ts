/**
 * The checks the browser runs, against docsight's own check runner: `fixtures/checks-golden.json` holds what
 * `run_field_checks` and `run_record_checks` (`checks/base.py`) return for each value or record, with the
 * defaults of `CheckConfig` and of the finance pack's parameters. The identifiers are published examples (ISO 13616,
 * ISO 11649, the Swiss QR reference, python-stdnum's VAT numbers) and copies with one digit changed.
 */
import { describe, expect, it } from 'vitest'

import type { FieldSpec, FieldValue, TaskSpec } from '@/api/types'

import { runFieldChecks, runRecordChecks } from './checks'
import golden from './fixtures/checks-golden.json'
import { planTask } from './index'

type Stored = string | number | boolean | null

interface FieldCase {
  check: string
  name: string
  type: FieldSpec['type']
  value: Stored
  raw: string | null
  others: Record<string, [Stored, string | null]>
  language: string | null
  expected: unknown[]
}

interface RecordCase {
  checks: string[]
  fields: Record<string, Stored>
  task_fields: Array<{ name: string; type: FieldSpec['type']; unit?: string | null }>
  expected: unknown[]
}

const EVIDENCE = [{ doc_id: 'd1', page: 1, element_id: 'e1', cell: null, quote: 'x',
  bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, match: 1 }]

function leaf(value: Stored, raw: string | null): FieldValue {
  return value === null
    ? { evidence: [], value: null, raw: null, confidence: null, status: 'missing', checks: [], provenance: null }
    : { evidence: EVIDENCE, value, raw, confidence: null, status: 'ok', checks: [], provenance: null }
}

function spec(name: string, type: FieldSpec['type'], checks: string[] = [], unit: string | null = null): FieldSpec {
  return { name, description: name, type, unit, required: false, critical: false, hints: [], checks }
}

function task(fields: FieldSpec[], recordChecks: string[] = []): TaskSpec {
  return { ...planTask('x'), fields, record_checks: recordChecks }
}

describe('field checks, as run_field_checks judges', () => {
  const cases = golden.field as unknown as FieldCase[]
  it.each(cases.map((c) => [`${c.check} ${JSON.stringify(c.value)} (${c.raw ?? 'no text'})`, c] as const))('%s',
    (_, c) => {
      const own = spec(c.name, c.type, [c.check])
      const value = leaf(c.value, c.raw)
      const fields = { ...Object.fromEntries(Object.entries(c.others).map(([k, [v, r]]) => [k, leaf(v, r)])),
        [c.name]: value }
      expect(runFieldChecks(own, value, fields, { task: task([own]), language: c.language })).toEqual(c.expected)
    })
})

describe('record checks, as run_record_checks judges', () => {
  const cases = golden.record as unknown as RecordCase[]
  it.each(cases.map((c) => [`${c.checks.join(', ')} on ${JSON.stringify(c.fields)}`, c] as const))('%s', (_, c) => {
    const fields = Object.fromEntries(Object.entries(c.fields).map(([k, v]) => [k, leaf(v, v === null ? null : String(v))]))
    const own = task(c.task_fields.map((f) => spec(f.name, f.type, [], f.unit ?? null)), c.checks)
    expect(runRecordChecks(own, fields, { task: own, language: null })).toEqual(c.expected)
  })
})

// The browser's own answers, where it lacks what docsight would run: it skips and never passes.
describe('checks the browser does not run', () => {
  it('skips a field check of the registry that is not ported', () => {
    const own = spec('total_amount', 'number', ['generic.number_format'])
    const [result] = runFieldChecks(own, leaf('12.50', '12.50'), {}, { task: task([own]), language: null })
    expect(result).toMatchObject({ check: 'generic.number_format', status: 'skip', data: { browser: true } })
  })

  it('skips a VAT number of an EU state whose validator is not ported', () => {
    const own = spec('supplier_vat_id', 'string', ['finance.vat_id'])
    const [result] = runFieldChecks(own, leaf('CZ25123891', null), {}, { task: task([own]), language: null })
    expect(result).toMatchObject({ check: 'finance.vat_id', status: 'skip', data: { browser: true } })
  })

  it('skips reconciling a statement whose lines it cannot read', () => {
    const fields = { opening_balance: leaf('10.00', '10.00'), closing_balance: leaf('12.00', '12.00') }
    const own = task([], ['finance.statement_reconciles'])
    const [result] = runRecordChecks(own, fields, { task: own, language: null })
    expect(result).toMatchObject({ check: 'finance.statement_reconciles', status: 'skip', data: { browser: true } })
  })
})
