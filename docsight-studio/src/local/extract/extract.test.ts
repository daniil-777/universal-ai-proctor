/**
 * Extraction end to end against docsight's own `extract`, `verify` and `decide` stages: `fixtures/extract-golden.json`
 * holds, for every document of `fixtures/documents.ts` and for a recorded invoice (`invoice-en.document.json`, as
 * docsight assembled it from a PDF), the task docsight planned, the type it read the document as, the candidates of
 * its finders, the record and the decisions (without their time-based ids).
 */
import { describe, expect, it } from 'vitest'

import type { Document, FieldValue, ResultRecord, TaskSpec } from '@/api/types'

import { classifyDocument } from './classify'
import { findCandidates } from './extract'
import { CASES, document, text } from './fixtures/documents'
import golden from './fixtures/extract-golden.json'
import recorded from './fixtures/invoice-en.document.json'
import { extractDocument, planTask } from './index'
import { type Candidate, plain } from './results'

interface Golden {
  name: string
  task: TaskSpec
  doc_type: string | null
  skipped: boolean
  candidates: Array<Record<string, unknown>>
  record: ResultRecord | null
  decisions: Array<Record<string, unknown>>
}

const goldens = golden as unknown as Golden[]
const documents = new Map<string, Document>(CASES.map((c) => [c.name, c.document]))
documents.set('recorded_invoice_en', recorded as unknown as Document)
const given = new Map(CASES.filter((c) => c.task).map((c) => [c.name, c.task]))

/** The part of a candidate both sides have: docsight's own adds `payload` and `source`. */
function shown(c: Candidate | Record<string, unknown>): Record<string, unknown> {
  const value = 'origin' in c && typeof c.value === 'object' && c.value !== null ? plain(c.value as Candidate['value']) : c.value
  return {
    field: c.field, type: c.type, value: String(value), unit: c.unit, raw: c.raw, evidence: c.evidence, origin: c.origin,
    level: c.level, producer: c.producer, checks: c.checks, confidence: c.confidence,
    confidence_reason: c.confidence_reason,
  }
}

const MISSING: FieldValue = { evidence: [], value: null, raw: null, confidence: null, status: 'missing', checks: [],
  provenance: null }

describe.each(goldens.map((g) => [g.name, g] as const))('%s', (name, g) => {
  const doc = documents.get(name) as Document
  const task = given.get(name) ?? planTask(g.task.intent)

  it('plans the ask as docsight does', () => {
    expect(task).toEqual(g.task)
  })

  it('reads the document as the same type', () => {
    expect(classifyDocument(doc, task)).toBe(g.doc_type)
    expect(extractDocument(task, doc).docType).toBe(g.doc_type)
  })

  it.skipIf(g.skipped)('finds the candidates docsight finds', () => {
    const found = findCandidates(task, doc, g.doc_type).filter((c) => c.producer !== 'browser.labels')
    expect(found.map(shown)).toEqual(g.candidates.map(shown))
  })

  it('makes the record docsight makes; list fields stand as missing', () => {
    const outcome = extractDocument(task, doc)
    if (g.record === null || g.skipped) {
      expect(outcome.record).toBeNull()
      return
    }
    const lists = Object.fromEntries(task.fields.filter((f) => f.type === 'list' || f.type === 'object')
      .map((f) => [f.name, MISSING]))
    expect(outcome.record).toEqual({ ...g.record, fields: { ...g.record.fields, ...lists } })
  })

  it('decides each field as docsight decides', () => {
    const { decisions } = extractDocument(task, doc)
    expect(decisions.map(({ id: _, ...rest }) => rest)).toEqual(g.decisions)
    expect(decisions.every((d) => /^dc_[0-9a-f]{32}$/.test(d.id))).toBe(true)
    expect(new Set(decisions.map((d) => d.id)).size).toBe(decisions.length)
    expect(extractDocument(task, doc).decisions.map((d) => d.id)).toEqual(decisions.map((d) => d.id))
  })
})

describe('the recorded invoice', () => {
  const doc = recorded as unknown as Document
  const outcome = extractDocument(planTask('invoice number, date, supplier, IBAN, VAT and total; flag totals that do ' +
    'not add up'), doc)
  const fields = outcome.record?.fields ?? {}

  it('accepts the IBAN whose ISO 13616 check digits hold', () => {
    expect(fields.iban).toMatchObject({ value: 'GB31ZZDS45518176248977', confidence: 0.985, status: 'ok' })
  })

  it('sends the critical invoice number and total to review below 0.97', () => {
    expect(fields.invoice_number).toMatchObject({ value: 'F2026-7887', confidence: 0.95, status: 'flagged' })
    expect(fields.total_amount).toMatchObject({ value: '21650.59', confidence: 0.95, status: 'flagged' })
  })

  it('keeps the VAT rate the record check read as a supporting value', () => {
    expect(outcome.supports.vat_rate).toMatchObject({ value: '20', raw: '20%' })
  })
})

describe('a task that reads no values', () => {
  it('makes no record and no decision', () => {
    const doc = documents.get('en_invoice') as Document
    const outcome = extractDocument(planTask('convert to markdown'), doc)
    expect(outcome).toMatchObject({ record: null, decisions: [], supports: {} })
  })
})

// The label finder below is the browser build's own (`generic.ts`); docsight has none, so these expectations
// follow its documented rule, not a recording.
describe('browser.labels, for fields no finance finder reads', () => {
  const doc = document('b0b0b0b0b0b0b0b1', ['en'], [
    text('p0001-e001', ['INVOICE', 'Invoice number: 991', 'Supplier name: Northwind Trading Ltd'], { order: 0, y: 0.1 }),
    text('p0001-e002', ['Customer name'], { order: 1, y: 0.2 }),
    text('p0001-e003', ['Ivarest Logistics Ltd', 'Sample Road 33'], { order: 2, y: 0.22 }),
  ])
  const task = planTask('Extract supplier name and customer name from the invoice')

  it('reads a value after a colon, and from the next text under a label alone on its line', () => {
    const found = findCandidates(task, doc, 'finance.invoice').filter((c) => c.producer === 'browser.labels')
    expect(found.map((c) => [c.field, c.value, c.raw, c.evidence[0]?.element_id, c.origin])).toEqual([
      ['supplier_name', 'Northwind Trading Ltd', 'Northwind Trading Ltd', 'p0001-e001', 'rule'],
      ['customer_name', 'Ivarest Logistics Ltd', 'Ivarest Logistics Ltd', 'p0001-e003', 'rule'],
    ])
  })

  it('scores them as native text without a check: accepted at 0.95 as normal fields', () => {
    const outcome = extractDocument(task, doc)
    expect(outcome.record?.fields.supplier_name).toMatchObject({ value: 'Northwind Trading Ltd', confidence: 0.95,
      status: 'ok' })
    expect(outcome.decisions.find((d) => d.scope.endsWith(':customer_name'))?.reason)
      .toBe('Accepted at 0.95 (normal, threshold 0.90).')
  })

  it('takes no sentence for a value', () => {
    const prose = document('b0b0b0b0b0b0b0b2', ['en'], [
      text('p0001-e001', ['INVOICE', 'Supplier name is printed on the back.', 'Customer name: 12'], { order: 0, y: 0.1 }),
    ])
    const found = findCandidates(task, prose, 'finance.invoice').filter((c) => c.producer === 'browser.labels')
    expect(found.map((c) => [c.field, c.value])).toEqual([['customer_name', '12']])
  })

  it('reads a typed field only when the text is of its type', () => {
    const schema = { type: 'object', properties: { start_date: { type: 'string', format: 'date' },
      premium: { type: 'number' } } }
    const policy = planTask('Extract the start date and premium', { outputSchema: schema })
    const doc2 = document('b0b0b0b0b0b0b0b3', ['en'], [
      text('p0001-e001', ['Start date: 1 May 2026', 'Premium: CHF 1,250.00', 'Start date: soon'], { order: 0, y: 0.1 }),
    ])
    const found = findCandidates(policy, doc2, null)
    expect(found.map((c) => [c.field, String(plain(c.value)), c.unit])).toEqual([
      ['start_date', '2026-05-01', null], ['premium', '1250.00', 'CHF'],
    ])
  })
})
