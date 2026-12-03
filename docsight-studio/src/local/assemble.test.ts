import type { SourceBlock } from '@cueveris/document-intelligence/formats'
import { describe, expect, it } from 'vitest'

import type { Page, SourceFile, Table, TextBlock } from '@/api/types'

import { assembleDocument, nativeEngineOf, readerOf, splitTokens, toBBox } from './assemble'

const source: SourceFile = { sha256: 'a'.repeat(64), path: 'invoice.pdf', media_type: 'application/pdf', size: 10, parent_sha256: null, duplicate_of: null, claimed_media_type: null }
const page = (index: number): Page => ({ index, width_pt: 595.28, height_pt: 841.89, image: { sha256: '', media_type: 'image/jpeg', size: 0, name: '' }, working_image: null, quality: null, virtual: true })
const assemble = (blocks: SourceBlock[], pages = [page(1), page(2)]) =>
  assembleDocument({ source, docId: 'aaaaaaaaaaaaaaaa', pages, blocks, languages: [], readRun: (n) => `sr_page${n}` })

describe('boxes and words', () => {
  it('keeps boxes page-normalised from the top-left, ordered and clamped', () => {
    expect(toBBox([0.1, 0.2, 0.5, 0.25])).toEqual({ x0: 0.1, y0: 0.2, x1: 0.5, y1: 0.25 })
    expect(toBBox([0.5, 0.3, 0.1, 0.2])).toEqual({ x0: 0.1, y0: 0.2, x1: 0.5, y1: 0.3 })
    expect(toBBox([-0.2, 0.1, 1.4, Number.NaN])).toEqual({ x0: 0, y0: 0, x1: 1, y1: 0.1 })
    expect(toBBox(undefined)).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 })
  })

  it('places the words of a line along it by character position', () => {
    const tokens = splitTokens('Total  EUR 119.00', { x0: 0, y0: 0.5, x1: 1, y1: 0.52 }, 0.9)
    expect(tokens.map((token) => token.text)).toEqual(['Total', 'EUR', '119.00'])
    expect(tokens[0]!.bbox).toEqual({ x0: 0, y0: 0.5, x1: 0.29412, y1: 0.52 })
    expect(tokens[2]!.bbox.x1).toBe(1)
    expect(tokens.every((token) => token.confidence === 0.9)).toBe(true)
  })

  it('names the engine that read a block as docsight names engines', () => {
    expect(readerOf({ method: 'native' })).toMatchObject({ engine: 'pdf.pdfjs', level: 0 })
    expect(readerOf({ method: 'native' }, nativeEngineOf('application/vnd.openxmlformats-officedocument.wordprocessingml.document'))).toMatchObject({ engine: 'office.native', level: 0 })
    expect(nativeEngineOf('text/csv')).toBe('office.text')
    expect(nativeEngineOf('application/pdf')).toBe('pdf.pdfjs')
    expect(readerOf({ method: 'ocr', recognizer: 'tesseract' })).toMatchObject({ engine: 'read.tesseract', level: 1 })
    expect(readerOf({ method: 'ocr', recognizer: 'pp-ocrv5' })).toMatchObject({ engine: 'read.ppocr_mobile', level: 1 })
    expect(readerOf({ method: 'ocr', recognizer: 'trocr' })).toMatchObject({ engine: 'read.trocr', level: 1 })
  })
})

describe('a document from the reader’s blocks', () => {
  const blocks: SourceBlock[] = [
    { page: 1, text: 'INVOICE 2026-0042', kind: 'heading', method: 'native', bbox: [0.1, 0.05, 0.6, 0.08] },
    { page: 1, text: 'Date 03.12.2026', kind: 'text', method: 'native', bbox: [0.1, 0.1, 0.4, 0.12] },
    { page: 1, text: 'Item Qty Price', kind: 'table', method: 'native', cells: ['Item', 'Qty', 'Price'], bbox: [0.1, 0.2, 0.9, 0.22] },
    { page: 1, text: 'Paper 2 50.00', kind: 'table', method: 'native', cells: ['Paper', '2', '50.00'], bbox: [0.1, 0.23, 0.9, 0.25] },
    { page: 1, text: 'Customer: ACME', kind: 'text', method: 'native', bbox: [0.1, 0.3, 0.5, 0.32], formField: { label: 'Customer', value: 'ACME' } },
    { page: 2, text: 'Total EUR 119.00', kind: 'text', method: 'ocr', recognizer: 'tesseract', confidence: 0.82, bbox: [0.1, 0.4, 0.6, 0.43] },
    { page: 2, text: 'Handwritten note', kind: 'text', method: 'ocr', recognizer: 'trocr', confidence: 0.6 },
    { page: 3, text: 'beyond the pages read', kind: 'text', method: 'native' },
  ]
  const document = assemble(blocks)

  it('numbers elements per page in reading order with docsight ids', () => {
    expect(document.elements.map((element) => element.id)).toEqual(['p0001-e001', 'p0001-e002', 'p0001-e003', 'p0001-e004', 'p0002-e001', 'p0002-e002'])
    expect(document.elements.map((element) => element.order)).toEqual([0, 1, 2, 3, 0, 1])
    expect(document.doc_id).toBe('aaaaaaaaaaaaaaaa')
  })

  it('makes the first heading of page 1 the title', () => {
    expect((document.elements[0] as TextBlock).role).toBe('title')
  })

  it('joins consecutive table rows into one table whose first row is the header', () => {
    const table = document.elements[2] as Table
    expect(table.kind).toBe('table')
    expect([table.n_rows, table.n_cols]).toEqual([2, 3])
    expect(table.cells.filter((cell) => cell.header).map((cell) => cell.text)).toEqual(['Item', 'Qty', 'Price'])
    expect(table.bbox).toEqual({ x0: 0.1, y0: 0.2, x1: 0.9, y1: 0.25 })
    expect(table.text).toBe('Item\tQty\tPrice\nPaper\t2\t50.00')
  })

  it('makes a filled form field a key and value', () => {
    expect(document.elements[3]).toMatchObject({ kind: 'key_value', key: 'Customer', value: 'ACME' })
  })

  it('records how each element was read, with the run of its page', () => {
    expect(document.elements[0]!.provenance).toMatchObject({ engine: 'pdf.pdfjs', level: 0, stage_run_id: 'sr_page1' })
    expect(document.elements[0]!.confidence).toBe(1)
    const ocr = document.elements[4] as TextBlock
    expect(ocr).toMatchObject({ source: 'ocr', confidence: 0.82, handwritten: false })
    expect(ocr.provenance).toMatchObject({ engine: 'read.tesseract', level: 1, stage_run_id: 'sr_page2' })
    expect(ocr.tokens).toHaveLength(3)
  })

  it('marks handwriting and gives a line without a box the whole page and no words', () => {
    const note = document.elements[5] as TextBlock
    expect(note.handwritten).toBe(true)
    expect(note.bbox).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 })
    expect(note.tokens).toEqual([])
  })

  it('leaves out blocks of pages it was not given', () => {
    expect(document.elements.some((element) => element.page === 3)).toBe(false)
  })

  it('starts a new table on a new page', () => {
    const split = assemble([
      { page: 1, text: 'a b', kind: 'table', method: 'native', cells: ['a', 'b'] },
      { page: 2, text: 'c d', kind: 'table', method: 'native', cells: ['c', 'd'] },
    ])
    expect(split.elements.map((element) => [element.kind, element.id])).toEqual([['table', 'p0001-e001'], ['table', 'p0002-e001']])
  })
})
