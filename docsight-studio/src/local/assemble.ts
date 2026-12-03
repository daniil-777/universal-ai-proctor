/**
 * The reader's output in docsight's document model (Document, spec/03): every block becomes an element of its page,
 * in the reader's reading order. Boxes are page-normalised to [0, 1] from the top-left, as docsight's are and as the
 * readers already give them; ids are docsight's `p0001-e001`, numbered in reading order.
 *
 *   native or OCR line        TextBlock (paragraph, heading, list_item or caption), with word tokens
 *   rows of a table           one Table per run of consecutive rows on a page; the first row is the header
 *   filled form widget        KeyValue (the widget's caption and value)
 *
 * The readers give boxes per line, not per word. Word tokens are placed along their line by character position,
 * which is close for print and is marked by the engine name `layout.line_split`.
 */
import type { SourceBlock } from '@cueveris/document-intelligence/formats'

import type { BBox, Document, Element, KeyValue, Page, Provenance, SourceFile, Table, TableCell, TextBlock, TextRole, Token } from '@/api/types'

/**
 * The engine that reads a file's own text, by docsight's naming: pdf.js for a PDF's text layer, `office.text` for
 * plain text, Markdown, CSV and HTML, and `office.native` for Word, Excel, PowerPoint and OpenDocument files.
 */
export function nativeEngineOf(mediaType: string): string {
  if (mediaType === 'application/pdf') return 'pdf.pdfjs'
  if (mediaType.startsWith('text/') || mediaType === 'application/xhtml+xml') return 'office.text'
  return 'office.native'
}

/** The engine that read a block, by docsight's naming (`<stage>.<engine>`), and its cascade level. */
export function readerOf(block: Pick<SourceBlock, 'method' | 'recognizer'>, native = 'pdf.pdfjs'): { engine: string; level: 0 | 1; model: string | null } {
  if (block.method === 'native') return { engine: native, level: 0, model: null }
  if (block.recognizer === 'pp-ocrv5') return { engine: 'read.ppocr_mobile', level: 1, model: 'PP-OCRv5 mobile' }
  if (block.recognizer === 'trocr') return { engine: 'read.trocr', level: 1, model: 'trocr-small-handwritten' }
  return { engine: 'read.tesseract', level: 1, model: 'tesseract LSTM best_int' }
}

export const ENGINE_VERSIONS: Record<string, string> = {
  'pdf.pdfjs': '6.5.438',
  'office.native': '1',
  'office.text': '1',
  'read.tesseract': '7.0.0',
  'read.ppocr_mobile': 'v5',
  'read.trocr': 'small',
  'layout.line_split': '1',
}

const ROLES: Record<SourceBlock['kind'], TextRole> = {
  text: 'paragraph',
  heading: 'heading',
  list: 'list_item',
  table: 'paragraph',
  caption: 'caption',
  diagram: 'paragraph',
}

const round = (value: number) => Math.round(value * 1e5) / 1e5

/** A reader's box as a BBox: clamped to the page, ordered, and the whole page when the reader gave none. */
export function toBBox(box: readonly number[] | undefined): BBox {
  if (!box || box.length !== 4) return { x0: 0, y0: 0, x1: 1, y1: 1 }
  const clamp = (value: number | undefined) => round(Math.min(1, Math.max(0, Number.isFinite(value) ? value! : 0)))
  const [a, b, c, d] = box.map(clamp) as [number, number, number, number]
  return { x0: Math.min(a, c), y0: Math.min(b, d), x1: Math.max(a, c), y1: Math.max(b, d) }
}

/** Words of a line, each with a box placed by its character position along the line. */
export function splitTokens(text: string, box: BBox, confidence: number | null): Token[] {
  const tokens: Token[] = []
  const length = Math.max(1, text.length)
  const width = box.x1 - box.x0
  for (const match of text.matchAll(/\S+/g)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    tokens.push({ text: match[0], bbox: { x0: round(box.x0 + (width * start) / length), y0: box.y0, x1: round(box.x0 + (width * end) / length), y1: box.y1 }, confidence })
  }
  return tokens
}

export function union(boxes: readonly BBox[]): BBox {
  return {
    x0: Math.min(...boxes.map((box) => box.x0)),
    y0: Math.min(...boxes.map((box) => box.y0)),
    x1: Math.max(...boxes.map((box) => box.x1)),
    y1: Math.max(...boxes.map((box) => box.y1)),
  }
}

export interface AssembleInput {
  source: SourceFile
  docId: string
  pages: Page[]
  blocks: readonly SourceBlock[]
  languages: string[]
  /** The id of the stage run that read each page. */
  readRun: (page: number) => string
}

export function assembleDocument({ source, docId, pages, blocks, languages, readRun }: AssembleInput): Document {
  const known = new Set(pages.map((page) => page.index))
  const native = nativeEngineOf(source.media_type)
  const elements: Element[] = []
  const order = new Map<number, number>()
  const nextOrder = (page: number) => {
    const value = order.get(page) ?? 0
    order.set(page, value + 1)
    return value
  }
  /** docsight's element id: page and position in reading order, `p0001-e001`. */
  const idOf = (page: number, position: number) => `p${String(page).padStart(4, '0')}-e${String(position + 1).padStart(3, '0')}`
  let rows: Array<{ block: SourceBlock; box: BBox }> = []

  const provenanceOf = (block: SourceBlock): Provenance => {
    const reader = readerOf(block, native)
    return { engine: reader.engine, engine_version: ENGINE_VERSIONS[reader.engine] ?? '1', level: reader.level, stage_run_id: readRun(block.page), model: reader.model }
  }
  const confidenceOf = (block: SourceBlock) => (block.method === 'native' ? 1 : (block.confidence ?? null))

  const flushTable = () => {
    if (rows.length === 0) return
    const first = rows[0]!.block
    const nCols = Math.max(1, ...rows.map(({ block }) => block.cells?.length ?? 1))
    const cells: TableCell[] = rows.flatMap(({ block, box }, row) =>
      (block.cells ?? [block.text]).map((text, col) => ({ row, col, row_span: 1, col_span: 1, text, header: row === 0, bbox: (block.cells?.length ?? 1) === 1 ? box : null, confidence: confidenceOf(block) })),
    )
    const bbox = union(rows.map((row) => row.box))
    const confidences = rows.map(({ block }) => confidenceOf(block)).filter((value): value is number => value !== null)
    const position = nextOrder(first.page)
    const table: Table = {
      kind: 'table',
      id: idOf(first.page, position),
      page: first.page,
      bbox,
      order: position,
      text: rows.map(({ block }) => (block.cells ?? [block.text]).join('\t')).join('\n'),
      confidence: confidences.length ? Math.min(...confidences) : null,
      source: first.method === 'native' ? 'native' : 'ocr',
      provenance: provenanceOf(first),
      alternatives: [],
      n_rows: rows.length,
      n_cols: nCols,
      cells,
      continued_from: null,
    }
    elements.push(table)
    rows = []
  }

  for (const block of blocks) {
    if (!known.has(block.page)) continue
    const box = toBBox(block.bbox)
    const isRow = block.kind === 'table' && Array.isArray(block.cells) && block.cells.length > 0
    if (isRow && rows.length > 0 && rows[0]!.block.page === block.page) {
      rows.push({ block, box })
      continue
    }
    flushTable()
    if (isRow) {
      rows.push({ block, box })
      continue
    }
    const position = nextOrder(block.page)
    const id = idOf(block.page, position)
    const confidence = confidenceOf(block)
    if (block.formField) {
      const field: KeyValue = {
        kind: 'key_value', id, page: block.page, bbox: box, order: position, text: block.text, confidence,
        source: block.method === 'native' ? 'native' : 'ocr', provenance: provenanceOf(block), alternatives: [],
        key: block.formField.label, value: block.formField.value, value_bbox: box,
      } // prettier-ignore
      elements.push(field)
      continue
    }
    const text: TextBlock = {
      kind: 'text', id, page: block.page, bbox: box, order: position, text: block.text, confidence,
      source: block.method === 'native' ? 'native' : 'ocr', provenance: provenanceOf(block), alternatives: [],
      role: ROLES[block.kind] ?? 'paragraph', level: null, handwritten: block.recognizer === 'trocr',
      tokens: block.bbox ? splitTokens(block.text, box, confidence) : [],
    } // prettier-ignore
    elements.push(text)
  }
  flushTable()

  // The first heading of the first page is the document's title.
  const title = elements.find((element): element is TextBlock => element.kind === 'text' && element.page === 1 && element.role === 'heading')
  if (title) title.role = 'title'

  return { schema_version: 1, doc_id: docId, source, doc_type: null, languages, pages, elements, relations: [] }
}
