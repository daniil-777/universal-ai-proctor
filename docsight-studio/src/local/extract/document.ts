/**
 * The texts of a document a finder may scan, and evidence for a span of one of them (`core/packs_evidence.py`,
 * `core/packs_cues.py` `document_text` and `packs/finance/finding.py` `texts`).
 *
 * Offsets are UTF-16 code units, as JavaScript slices strings; Python counts code points. They agree on text
 * without characters outside the Basic Multilingual Plane.
 */
import type { BBox, Document, Element, Evidence, TextBlock } from '@/api/types'

import { strip } from './py'

/** `Text`: the text of an element, or of one table cell with its address (`r3c2`). */
export interface Text {
  element: Element
  text: string
  cell: string | null
}

/** `cell_id`: the address of a table cell as evidence names it, zero-based. */
export function cellId(row: number, col: number): string {
  return `r${row}c${col}`
}

/** `Document.on_page`: the elements of one page in reading order; those without an order last, top to bottom. */
export function onPage(document: Document, page: number): Element[] {
  const key = (e: Element): [number, number, number, number] =>
    [e.order === null || e.order === undefined ? 1 : 0, e.order ?? 0, e.bbox.y0, e.bbox.x0]
  return document.elements.filter((e) => e.page === page).sort((a, b) => {
    const [x, y] = [key(a), key(b)]
    for (let i = 0; i < x.length; i += 1) {
      const d = (x[i] ?? 0) - (y[i] ?? 0)
      if (d !== 0) return d
    }
    return 0
  })
}

/** `text_of`: an element's text, else a key and its value, else a checkbox label. */
export function textOf(element: Element): string {
  if (element.text) return element.text
  if (element.kind === 'key_value') return strip(`${element.key} ${element.value}`)
  if (element.kind === 'checkbox') return element.label
  return ''
}

/** `iter_texts`: the non-empty texts page by page in reading order; table cells one by one. */
export function iterTexts(document: Document, pages: ReadonlySet<number> | null = null): Text[] {
  const out: Text[] = []
  for (const page of [...new Set(document.elements.map((e) => e.page))].sort((a, b) => a - b)) {
    if (pages !== null && !pages.has(page)) continue
    for (const element of onPage(document, page)) {
      if (element.kind === 'table') {
        for (const cell of [...element.cells].sort((a, b) => a.row - b.row || a.col - b.col)) {
          if (strip(cell.text)) out.push({ element, text: cell.text, cell: cellId(cell.row, cell.col) })
        }
        continue
      }
      const text = textOf(element)
      if (strip(text)) out.push({ element, text, cell: null })
    }
  }
  return out
}

/** `FinderLimits.max_chars`: characters of one text that a finder scans. */
export const MAX_CHARS = 20_000

/** `finding.texts`: the texts in reading order, each cut at `MAX_CHARS` characters (code points). */
export function finderTexts(document: Document, cells = true): Text[] {
  return iterTexts(document).filter((item) => cells || item.cell === null).map((item) => {
    const head = [...item.text]
    return head.length > MAX_CHARS ? { ...item, text: head.slice(0, MAX_CHARS).join('') } : item
  })
}

function tokenBox(block: TextBlock, start: number, end: number): BBox | null {
  let cursor = 0
  const boxes: BBox[] = []
  for (const token of block.tokens) {
    const at = token.text ? block.text.indexOf(token.text, cursor) : -1
    if (at < 0) return null
    cursor = at + token.text.length
    if (at < end && cursor > start) boxes.push(token.bbox)
  }
  if (!boxes.length) return null
  return {
    x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)),
  }
}

/**
 * `evidence_at`: the evidence for `text.text[start:end]`: page, element, cell, quote and a box narrowed to the
 * words of the span when the element has word boxes. Throws when the span is empty or outside the text.
 */
export function evidenceAt(docId: string, text: Text, start: number, end: number): Evidence {
  if (!(start >= 0 && start < end && end <= text.text.length) || !strip(text.text.slice(start, end))) {
    throw new Error(`no text to cite at ${start}:${end}`)
  }
  const quote = text.text.slice(start, end)
  const element = text.element
  let box = element.bbox
  if (text.cell !== null && element.kind === 'table') {
    const found = element.cells.find((c) => cellId(c.row, c.col) === text.cell)
    box = found?.bbox ?? box
  } else if (element.kind === 'text' && element.tokens.length) {
    box = tokenBox(element, start, end) ?? box
  } else if (element.kind === 'key_value' && element.value_bbox && element.value.includes(strip(quote))) {
    box = element.value_bbox
  }
  return { doc_id: docId, page: element.page, element_id: element.id, cell: text.cell, quote, bbox: box, match: 1.0 }
}

/** `document_text` of the cues: the text of the first pages, one text per line, cut at `chars` code points. */
export function documentText(document: Document, pages: number, chars: number): string {
  const wanted = new Set(Array.from({ length: pages }, (_, i) => i + 1))
  const text = iterTexts(document, wanted).map((item) => item.text).join('\n')
  return text.length <= chars ? text : [...text].slice(0, chars).join('')
}
