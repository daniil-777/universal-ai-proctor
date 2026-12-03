/** The task of the sample job, its extracted records and its review queue, all derived from the corpus. */
import type { BBox, CheckResult, Element, Evidence, FieldSpec, FieldStatus, FieldValue, KeyValue, ResultRecord, ReviewItem, ReviewQueue, TaskSpec } from '../types'
import { buildPage, invoiceFacts, money, seedById, seeds, type DocSeed } from './corpus'

const FIELD_SPECS: FieldSpec[] = [
  { name: 'invoice_number', description: 'The number the supplier gave the invoice', type: 'string', unit: null, required: true, critical: false, hints: ['Invoice no.', 'Rechnung Nr.'], checks: [] },
  { name: 'invoice_date', description: 'The date the invoice was issued', type: 'date', unit: null, required: true, critical: false, hints: ['Invoice date', 'Datum'], checks: ['generic.date_plausible'] },
  { name: 'supplier', description: 'The company that issued the invoice', type: 'string', unit: null, required: true, critical: false, hints: ['letterhead'], checks: [] },
  { name: 'vat_number', description: 'VAT identification number of the supplier', type: 'string', unit: null, required: false, critical: false, hints: ['VAT no.', 'MWST', 'UID'], checks: ['finance.vat_id_format'] },
  { name: 'net', description: 'Total before VAT', type: 'number', unit: 'CHF', required: true, critical: true, hints: ['Net', 'Subtotal'], checks: [] },
  { name: 'vat', description: 'VAT amount', type: 'number', unit: 'CHF', required: true, critical: true, hints: ['VAT', 'MWST'], checks: [] },
  { name: 'total', description: 'Amount due including VAT', type: 'number', unit: 'CHF', required: true, critical: true, hints: ['Total', 'Amount due'], checks: ['finance.net_plus_vat_equals_total'] },
]

export const TASK: TaskSpec = {
  intent: 'Extract invoice number, date, supplier, VAT number, net, VAT and total from every invoice. Flag totals that do not add up.',
  task: 'extract',
  doc_types: ['finance.invoice'],
  group_by: 'document',
  fields: FIELD_SPECS,
  output_schema: null,
  record_checks: ['finance.net_plus_vat_equals_total'],
  capabilities: ['tables'],
  questions: ['Some files look like bank statements and contracts. They are left out of the extraction; should they be converted to Markdown instead?'],
  budget: { max_level: 3, max_cost: null, max_seconds: null, allow_remote: false },
  planner: 'rules',
}

function evidenceFor(seed: DocSeed, element: Element, bbox: BBox, quote: string): Evidence {
  return { doc_id: seed.docId, page: element.page, element_id: element.id, cell: null, quote, bbox, match: seed.source === 'scan' ? 0.94 : 1 }
}

function recordOf(seed: DocSeed): ResultRecord {
  const facts = invoiceFacts(seed)
  const elements = buildPage(seed, 1, false).elements
  const keyValues = elements.filter((element): element is KeyValue => element.kind === 'key_value')
  const find = (key: string) => keyValues.find((element) => element.key === key)
  const scan = seed.source === 'scan'
  const good = (salt: number) => Math.round((scan ? 0.9 + ((seed.index * salt) % 8) / 100 : 0.97 + ((seed.index * salt) % 3) / 100) * 100) / 100
  const reader = (element: Element) => element.provenance

  const field = (key: string, value: string | number, status: FieldStatus, confidence: number | null, checks: CheckResult[] = []): FieldValue => {
    const element = find(key)
    if (!element) return { evidence: [], value: null, raw: null, confidence: null, status: 'missing', checks: [], provenance: null }
    return {
      evidence: status === 'corrected' ? [] : [evidenceFor(seed, element, element.value_bbox ?? element.bbox, element.value)],
      value,
      raw: element.value,
      confidence,
      status,
      checks,
      provenance: status === 'corrected' ? { engine: 'human.review', engine_version: '1', level: 5, stage_run_id: 'sr_review', model: null } : reader(element),
    }
  }

  const title = elements.find((element) => element.kind === 'text' && element.role === 'title')
  const mismatch = seed.issue === 'total_mismatch'
  const sumCheck: CheckResult = mismatch
    ? { check: 'finance.net_plus_vat_equals_total', status: 'fail', message: `Net ${money(facts.net)} plus VAT ${money(facts.vat)} is ${money(facts.total)}, but the document says ${money(facts.printedTotal)}.`, data: { expected: facts.total, found: facts.printedTotal } }
    : seed.issue === 'total_doubtful'
      ? { check: 'finance.net_plus_vat_equals_total', status: 'warn', message: 'The sum is right, but the total was read with low confidence.', data: {} }
      : { check: 'finance.net_plus_vat_equals_total', status: 'pass', message: 'Net plus VAT equals the total.', data: {} }
  const vatCheck: CheckResult =
    seed.issue === 'vat_format'
      ? { check: 'finance.vat_id_format', status: 'warn', message: 'The number does not have the usual format CHE-123.456.789 MWST.', data: {} }
      : { check: 'finance.vat_id_format', status: 'pass', message: 'Well-formed VAT number.', data: {} }

  const fields: Record<string, FieldValue> = {
    invoice_number: field('Invoice no.', facts.number, seed.issue === 'number_corrected' ? 'corrected' : 'ok', seed.issue === 'number_corrected' ? 1 : good(3)),
    invoice_date: field('Invoice date', facts.date.split('.').reverse().join('-'), seed.issue === 'date_doubtful' ? 'flagged' : 'ok', seed.issue === 'date_doubtful' ? 0.62 : good(5), [
      { check: 'generic.date_plausible', status: 'pass', message: 'The date is within the last two years.', data: {} },
    ]),
    supplier: title
      ? { evidence: [evidenceFor(seed, title, title.bbox, title.text)], value: title.text, raw: title.text, confidence: good(7), status: 'ok', checks: [], provenance: reader(title) }
      : { evidence: [], value: null, raw: null, confidence: null, status: 'missing', checks: [], provenance: null },
    vat_number: field('VAT no.', facts.printedVat ?? '', seed.issue === 'vat_format' ? 'flagged' : 'ok', seed.issue === 'vat_format' ? 0.74 : good(11), [vatCheck]),
    net: field('Net', facts.net, 'ok', good(13)),
    vat: field('VAT 8.1%', facts.vat, 'ok', good(17)),
    total: field('Total', facts.printedTotal, mismatch ? 'rejected' : seed.issue === 'total_doubtful' ? 'flagged' : 'ok', mismatch ? 0.31 : seed.issue === 'total_doubtful' ? 0.78 : good(19), [sumCheck]),
  }
  const statuses = Object.values(fields).map((value) => value.status)
  return {
    record_id: `rec_${seed.docId.slice(0, 12)}`,
    doc_ids: [seed.docId],
    fields,
    checks: [sumCheck],
    status: statuses.includes('rejected') ? 'rejected' : statuses.includes('flagged') ? 'flagged' : 'ok',
  }
}

let recordsCache: ResultRecord[] | null = null
export function records(): ResultRecord[] {
  recordsCache ??= seeds.filter((seed) => seed.kind === 'invoice').map(recordOf)
  return recordsCache
}

export function fieldCounts(): Record<FieldStatus, number> {
  const counts: Record<FieldStatus, number> = { ok: 0, flagged: 0, rejected: 0, missing: 0, corrected: 0 }
  for (const record of records()) for (const value of Object.values(record.fields)) counts[value.status] += 1
  return counts
}

const REASONS: Partial<Record<string, string>> = {
  total: 'The total does not match net plus VAT.',
  vat_number: 'The VAT number has an unusual format.',
  invoice_date: 'The date was read with low confidence; two engines disagree.',
}

export function reviewQueue(): ReviewQueue {
  const items: ReviewItem[] = []
  for (const record of records()) {
    const seed = seedById.get(record.doc_ids[0]!)!
    for (const spec of FIELD_SPECS) {
      const value = record.fields[spec.name]!
      if (value.status !== 'flagged' && value.status !== 'rejected') continue
      const element = buildPage(seed, 1, false).elements.find((item) => item.id === value.evidence[0]?.element_id)
      items.push({
        id: `field:${record.record_id}:${spec.name}`,
        record_id: record.record_id,
        doc_id: seed.docId,
        doc_path: seed.path,
        field: spec,
        value,
        reason: value.checks.find((check) => check.status !== 'pass')?.message || REASONS[spec.name] || 'Confidence is in the review band.',
        alternatives: element?.alternatives ?? [],
      })
    }
  }
  items.sort((a, b) => (a.value.confidence ?? 0) - (b.value.confidence ?? 0))
  return { items, done: 9, total: items.length + 9, reason_codes: ['misread', 'wrong_region', 'wrong_field', 'document_error', 'other'] }
}
