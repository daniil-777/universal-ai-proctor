import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import type { Document, JobResult, TaskSpec } from '@/api/types'

import { csvText, documentsTable, joinedMarkdown, recordsTable, resultTable, safeCell, toHtml, xlsxBytes } from './exports'

const provenance = { engine: 'test', engine_version: '1', level: 0 as const, stage_run_id: 'r1', model: null }
const field = (value: string | number | null, status: 'ok' | 'flagged' | 'missing') => ({ value, raw: value === null ? null : String(value), status, confidence: 0.9, evidence: [], checks: [], provenance: null })
const task = { intent: 'invoice number and total', task: 'extract', fields: [] } as unknown as TaskSpec

const result: JobResult = {
  schema_version: 1,
  job_id: 'job_1',
  task,
  records: [
    { record_id: 'rec_1', doc_ids: ['doc_a'], status: 'flagged', checks: [], fields: { total: field(119, 'ok'), invoice_number: field('=HYPERLINK("x")', 'flagged') } },
    { record_id: 'rec_2', doc_ids: ['doc_b'], status: 'ok', checks: [], fields: { total: field(null, 'missing') } },
  ],
  answers: [],
  documents: ['doc_a', 'doc_b'],
  summary: {},
}

const document = (path: string): Document => ({
  schema_version: 1,
  doc_id: 'doc_a',
  source: { sha256: 'a'.repeat(64), path, media_type: 'application/pdf', size: 10, parent_sha256: null, duplicate_of: null, claimed_media_type: null },
  doc_type: null,
  languages: ['en'],
  pages: [1, 2].map((index) => ({ index, width_pt: 612, height_pt: 792, image: { sha256: 'b'.repeat(64), media_type: 'image/png', size: 1, name: 'p.png' }, working_image: null, quality: null, virtual: false })),
  relations: [],
  elements: [
    { kind: 'text', id: 'e2', page: 1, bbox: { x0: 0, y0: 50, x1: 10, y1: 60 }, order: 1, text: 'Total <EUR> 119.00', confidence: 1, source: 'native', provenance, alternatives: [], role: 'paragraph', level: null, handwritten: false, tokens: [] },
    { kind: 'text', id: 'e1', page: 1, bbox: { x0: 0, y0: 10, x1: 10, y1: 20 }, order: 0, text: 'Invoice', confidence: 1, source: 'native', provenance, alternatives: [], role: 'title', level: null, handwritten: false, tokens: [] },
    { kind: 'text', id: 'e3', page: 1, bbox: { x0: 0, y0: 780, x1: 10, y1: 790 }, order: 2, text: 'Page 1', confidence: 1, source: 'native', provenance, alternatives: [], role: 'page_number', level: null, handwritten: false, tokens: [] },
    { kind: 'table', id: 't1', page: 2, bbox: { x0: 0, y0: 0, x1: 10, y1: 10 }, order: 0, text: '', confidence: 1, source: 'native', provenance, alternatives: [], n_rows: 2, n_cols: 2, continued_from: null, cells: [
      { row: 0, col: 0, row_span: 1, col_span: 1, text: 'Item', header: true, bbox: null, confidence: 1 },
      { row: 0, col: 1, row_span: 1, col_span: 1, text: 'Price', header: true, bbox: null, confidence: 1 },
      { row: 1, col: 0, row_span: 1, col_span: 1, text: 'A|B', header: false, bbox: null, confidence: 1 },
      { row: 1, col: 1, row_span: 1, col_span: 1, text: '  119.00 ', header: false, bbox: null, confidence: 1 },
    ] },
  ],
})

describe('result table', () => {
  it('has a value and a status column per field, in name order', () => {
    const table = recordsTable(result)
    expect(table.columns).toEqual(['record_id', 'doc_ids', 'status', 'invoice_number', 'invoice_number.status', 'total', 'total.status'])
    expect(table.rows[0]).toEqual(['rec_1', 'doc_a', 'flagged', '=HYPERLINK("x")', 'flagged', 119, 'ok'])
    expect(table.rows[1]).toEqual(['rec_2', 'doc_b', 'ok', null, '', null, 'missing'])
  })

  it('lists the documents when the task made no records', () => {
    const docs = [{ doc_id: 'doc_a', path: 'a.pdf', media_type: 'application/pdf', doc_type: null, page_count: 2, status: 'ok' as const, pages: [], state: 'ok' as const, error: null, message: '' }]
    expect(resultTable({ ...result, records: [] }, docs)).toEqual(documentsTable(docs))
    expect(documentsTable(docs).rows[0]).toEqual(['doc_a', 'a.pdf', 'application/pdf', 'ok', 2, null, null, ''])
  })
})

describe('CSV', () => {
  it('starts with a byte-order mark, quotes what needs it and never lets a cell run as a formula', () => {
    const text = csvText(recordsTable(result))
    expect(text.startsWith('﻿record_id,doc_ids,status,')).toBe(true)
    expect(text).toContain(`rec_1,doc_a,flagged,"'=HYPERLINK(""x"")",flagged,119,ok`)
    expect(text.endsWith('\n')).toBe(true)
    for (const start of ['=', '+', '-', '@', '\t', '\r']) expect(safeCell(`${start}1`)).toBe(`'${start}1`)
    expect(safeCell(-5)).toBe(-5)
  })
})

describe('XLSX', () => {
  it('is a workbook whose text cells are inline strings, never formulas', () => {
    const files = unzipSync(xlsxBytes(recordsTable(result)))
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'])
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!)
    expect(sheet).toContain('<c r="D2" t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;x&quot;)</t></is></c>')
    expect(sheet).toContain('<c r="F2"><v>119</v></c>')
    expect(sheet).not.toContain('<f>')
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('<sheet name="result"')
  })
})

describe('documents as text', () => {
  it('writes Markdown in reading order with headings and tables, without page furniture', () => {
    const text = joinedMarkdown([document('scans/invoice.pdf')])
    expect(text).toBe('# scans/invoice.pdf\n\n<!-- page 1 -->\n\n## Invoice\n\nTotal <EUR> 119.00\n\n<!-- page 2 -->\n\n| Item | Price |\n| --- | --- |\n| A\\|B | 119.00 |\n')
  })

  it('writes one HTML page that runs nothing and escapes the text', () => {
    const page = toHtml([document('a.pdf'), document('b.pdf')])
    expect(page).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
    expect(page).toContain('<h2>Invoice</h2><p>Total &lt;EUR&gt; 119.00</p>')
    expect(page).toContain('<hr><h1>b.pdf</h1>')
    expect(page).not.toContain('<script')
    expect(toHtml([])).toBe('')
  })
})
