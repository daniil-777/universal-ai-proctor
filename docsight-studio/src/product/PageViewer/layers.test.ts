import { describe, expect, it } from 'vitest'

import type { Element, Evidence, Provenance } from '@/api/types'

import { elementsToLayers, heatColour, inReadingOrder, LAYER_IDS, LAYER_META, ROLE_META, roleOf } from './layers'

const provenance: Provenance = { engine: 'read.rapidocr', engine_version: '3.4.2', level: 1, stage_run_id: 'sr_1', model: null }
const base = { page: 1, order: null, text: '', confidence: null, source: 'ocr' as const, provenance, alternatives: [] }
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 })

const elements: Element[] = [
  { ...base, id: 'p0001-e001', kind: 'text', role: 'title', level: 1, handwritten: false, bbox: box(0.1, 0.05, 0.6, 0.09), order: 1, tokens: [{ text: 'Alpenglow', bbox: box(0.1, 0.05, 0.3, 0.09), confidence: 0.98 }, { text: 'Logistik', bbox: box(0.31, 0.05, 0.5, 0.09), confidence: 0.61 }, { text: 'AG', bbox: box(0.51, 0.05, 0.6, 0.09), confidence: null }] },
  { ...base, id: 'p0001-e002', kind: 'table', bbox: box(0.1, 0.3, 0.9, 0.5), order: 2, n_rows: 2, n_cols: 2, continued_from: null, cells: [{ row: 0, col: 0, row_span: 1, col_span: 1, text: 'Pos', header: true, bbox: box(0.1, 0.3, 0.5, 0.4), confidence: null }, { row: 0, col: 1, row_span: 1, col_span: 1, text: 'Qty', header: true, bbox: box(0.5, 0.3, 0.9, 0.4), confidence: null }, { row: 1, col: 0, row_span: 1, col_span: 1, text: '1', header: false, bbox: box(0.1, 0.4, 0.5, 0.5), confidence: null }, { row: 1, col: 1, row_span: 1, col_span: 1, text: '4', header: false, bbox: null, confidence: null }] },
  { ...base, id: 'p0001-e003', kind: 'key_value', bbox: box(0.6, 0.15, 0.9, 0.17), order: 3, key: 'Total', value: 'CHF 13.00', value_bbox: box(0.75, 0.15, 0.9, 0.17) },
  { ...base, id: 'p0001-e004', kind: 'figure', bbox: box(0.1, 0.6, 0.2, 0.7), figure_type: 'stamp', description: '', data: null, image: null },
  { ...base, id: 'p0001-e005', kind: 'text', role: 'page_number', level: null, handwritten: false, bbox: box(0.8, 0.95, 0.9, 0.97), tokens: [{ text: '1', bbox: box(0.8, 0.95, 0.9, 0.97), confidence: 0.9 }] },
  { ...base, id: 'p0002-e001', page: 2, kind: 'text', role: 'paragraph', level: null, handwritten: false, bbox: box(0.1, 0.1, 0.9, 0.2), tokens: [{ text: 'Terms', bbox: box(0.1, 0.1, 0.2, 0.12), confidence: 1 }] },
]

const evidence: Array<Evidence & { label: string }> = [
  { doc_id: 'd', page: 1, element_id: 'p0001-e003', cell: null, quote: 'CHF 13.00', bbox: box(0.75, 0.15, 0.9, 0.17), match: 1, label: 'total' },
  { doc_id: 'd', page: 2, element_id: 'p0002-e001', cell: null, quote: 'Terms', bbox: box(0.1, 0.1, 0.2, 0.12), match: 1, label: 'terms' },
]

describe('elementsToLayers', () => {
  const layers = elementsToLayers(elements, 1, evidence)

  it('draws one region per element of the page, with its role and reading order', () => {
    expect(layers.regions.map((region) => [region.id, region.role, region.order])).toEqual([
      ['p0001-e001', 'title', 1],
      ['p0001-e002', 'table', 2],
      ['p0001-e003', 'key_value', 3],
      ['p0001-e004', 'figure', null],
      ['p0001-e005', 'furniture', null],
    ])
  })

  it('draws exactly one word box per token the service sent', () => {
    const tokens = elements.filter((element) => element.page === 1).reduce((sum, element) => sum + (element.kind === 'text' ? element.tokens.length : 0), 0)
    expect(layers.words).toHaveLength(tokens)
    expect(layers.words[1]).toMatchObject({ elementId: 'p0001-e001', text: 'Logistik', confidence: 0.61 })
    expect(new Set(layers.words.map((word) => word.id)).size).toBe(layers.words.length)
  })

  it('draws a cell box for every table cell that has geometry', () => {
    expect(layers.tables).toHaveLength(1)
    expect(layers.tables[0]!.cells).toHaveLength(3)
  })

  it('keeps only the evidence of this page and links it to its element', () => {
    expect(layers.evidence).toHaveLength(1)
    expect(layers.evidence[0]).toMatchObject({ label: 'total', elementId: 'p0001-e003' })
  })

  it('returns empty layers for a page without elements', () => {
    expect(elementsToLayers(elements, 7)).toEqual({ regions: [], words: [], tables: [], evidence: [] })
  })
})

describe('roles and legend', () => {
  it('maps every element kind and text role to a legend entry', () => {
    const text = (role: string) => roleOf({ ...elements[0]!, role } as Element)
    expect([text('title'), text('heading'), text('paragraph'), text('list_item'), text('caption'), text('header'), text('footer'), text('page_number'), text('code')]).toEqual([
      'title',
      'title',
      'paragraph',
      'list',
      'caption',
      'furniture',
      'furniture',
      'furniture',
      'paragraph',
    ])
    expect(roleOf({ ...base, id: 'f', kind: 'formula', bbox: box(0, 0, 1, 1), latex: 'x' })).toBe('formula')
    expect(roleOf({ ...base, id: 'c', kind: 'checkbox', bbox: box(0, 0, 1, 1), label: '', checked: null })).toBe('checkbox')
  })

  it('gives every role and every layer its own colour token and a label', () => {
    const roleColours = Object.values(ROLE_META).map((meta) => meta.colour)
    expect(new Set(roleColours).size).toBe(roleColours.length)
    for (const meta of Object.values(ROLE_META)) expect(meta.colour).toMatch(/^var\(--ds-overlay-[a-z-]+\)$/)
    expect(Object.keys(LAYER_META).sort()).toEqual([...LAYER_IDS].sort())
  })
})

describe('inReadingOrder', () => {
  it('sorts by order, then top to bottom and left to right, with unordered regions last', () => {
    const regions = elementsToLayers(elements, 1).regions
    const shuffled = [regions[3]!, regions[1]!, regions[4]!, regions[0]!, regions[2]!]
    expect(inReadingOrder(shuffled).map((region) => region.id)).toEqual(['p0001-e001', 'p0001-e002', 'p0001-e003', 'p0001-e004', 'p0001-e005'])
  })
})

describe('heatColour', () => {
  it('runs from the low colour through the middle one to the high one', () => {
    expect(heatColour(0.2)).toBe('color-mix(in oklab, var(--ds-overlay-heat-mid) 0%, var(--ds-overlay-heat-low))')
    expect(heatColour(0.75)).toBe('color-mix(in oklab, var(--ds-overlay-heat-mid) 100%, var(--ds-overlay-heat-low))')
    expect(heatColour(0.85)).toBe('color-mix(in oklab, var(--ds-overlay-heat-high) 50%, var(--ds-overlay-heat-mid))')
    expect(heatColour(0.99)).toBe('color-mix(in oklab, var(--ds-overlay-heat-high) 100%, var(--ds-overlay-heat-mid))')
    expect(heatColour(7)).toBe(heatColour(1))
    expect(heatColour(-1)).toBe(heatColour(0))
  })
})
