/**
 * Sample documents for the mock back end: a tiny layout engine that produces, from one description of a page,
 * both the canonical elements (boxes, tokens, tables) and a matching page image as an SVG data URL.
 * Because image and geometry come from the same numbers, overlays line up exactly, as they do with real data.
 * No binary assets: everything is drawn at run time.
 */
import type { BBox, CascadeLevel, Element, Figure, KeyValue, Provenance, Reading, Source, Table, TableCell, TextBlock, TextRole, Token } from '../types'

/** A4 at 150 dpi: the size of the working image. */
export const PAGE_WIDTH = 1240
export const PAGE_HEIGHT = 1754

/** Deterministic pseudo-random numbers (mulberry32), so the sample data never changes between runs. */
export function prng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NARROW = new Set("ijl.,:;'|!I[]() ".split(''))
const SLIM = new Set('ftr-/"'.split(''))
const WIDE_LOWER = new Set('mw'.split(''))
const WIDE_UPPER = new Set('MW@%'.split(''))

/** Approximate advance width of a sans-serif glyph, in em. Good enough: the SVG forces the exact width. */
function charWidth(char: string): number {
  if (NARROW.has(char)) return 0.28
  if (SLIM.has(char)) return 0.34
  if (WIDE_LOWER.has(char)) return 0.8
  if (WIDE_UPPER.has(char)) return 0.88
  if (char >= '0' && char <= '9') return 0.556
  if (char >= 'A' && char <= 'Z') return 0.68
  return 0.53
}

export function textWidth(text: string, fontSize: number, bold = false): number {
  let width = 0
  for (const char of text) width += charWidth(char)
  return width * fontSize * (bold ? 1.06 : 1)
}

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const round = (value: number) => Math.round(value * 100) / 100
const norm = (x0: number, y0: number, x1: number, y1: number): BBox => ({
  x0: Math.max(0, x0 / PAGE_WIDTH),
  y0: Math.max(0, y0 / PAGE_HEIGHT),
  x1: Math.min(1, x1 / PAGE_WIDTH),
  y1: Math.min(1, y1 / PAGE_HEIGHT),
})

function union(boxes: BBox[]): BBox {
  return {
    x0: Math.min(...boxes.map((box) => box.x0)),
    y0: Math.min(...boxes.map((box) => box.y0)),
    x1: Math.max(...boxes.map((box) => box.x1)),
    y1: Math.max(...boxes.map((box) => box.y1)),
  }
}

export interface PageSpec {
  docId: string
  page: number
  /** How the page reached us: decides engines, levels and confidences. */
  kind: 'digital' | 'scan'
  seed: number
}

interface TextOptions {
  size?: number
  bold?: boolean
  width?: number
  align?: 'left' | 'right'
  lineHeight?: number
  level?: number
  handwritten?: boolean
  colour?: string
}

export interface BuiltPage {
  elements: Element[]
  /**
   * The page image as an SVG data URL. `original` is the page as rendered: for a scan, tinted paper, slightly
   * rotated, with grain. `working` is the page after enhance, upright and clean; all boxes refer to it.
   */
  image: (variant: 'original' | 'working') => string
}

/** Builds one page: call the drawing methods top to bottom, then `finish()`. */
export class PageBuilder {
  private readonly elements: Element[] = []
  private readonly svg: string[] = []
  private readonly random: () => number
  private counter = 0

  /** `draw: false` skips the picture and builds the elements only (enough for results and the review queue). */
  constructor(
    private readonly spec: PageSpec,
    private readonly draw = true,
  ) {
    this.random = prng(spec.seed * 7919 + spec.page * 104729)
  }

  private paint(markup: string): void {
    if (this.draw) this.svg.push(markup)
  }

  private nextId(): string {
    this.counter += 1
    return `p${String(this.spec.page).padStart(4, '0')}-e${String(this.counter).padStart(3, '0')}`
  }

  private provenance(engine: string, level: CascadeLevel, stage: string): Provenance {
    return {
      engine,
      engine_version: engine.startsWith('pdf.') ? '5.3.0' : engine.startsWith('read.rapidocr') ? '3.4.2' : '0.1.0',
      level,
      stage_run_id: `sr_${this.spec.docId.slice(0, 6)}${this.spec.page}${stage}`,
      model: null,
    }
  }

  private get source(): Source {
    return this.spec.kind === 'digital' ? 'native' : 'ocr'
  }

  private confidence(): number | null {
    if (this.spec.kind === 'digital') return null
    const roll = this.random()
    // Mostly confident OCR, with a tail of doubtful words.
    if (roll < 0.06) return round(0.42 + this.random() * 0.2)
    if (roll < 0.18) return round(0.66 + this.random() * 0.18)
    return round(0.9 + this.random() * 0.09)
  }

  /** Lays out words on lines inside `width`, draws them and returns their tokens. */
  private words(text: string, x: number, y: number, options: TextOptions): { tokens: Token[]; bottom: number } {
    const size = options.size ?? 17
    const bold = options.bold ?? false
    const lineHeight = options.lineHeight ?? Math.round(size * 1.45)
    const maxWidth = options.width ?? PAGE_WIDTH - x - 110
    const space = size * 0.3
    const lines: Array<Array<{ word: string; width: number }>> = [[]]
    let lineWidth = 0
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const width = textWidth(word, size, bold)
      const line = lines[lines.length - 1]!
      if (line.length > 0 && lineWidth + space + width > maxWidth) {
        lines.push([{ word, width }])
        lineWidth = width
      } else {
        lineWidth += (line.length > 0 ? space : 0) + width
        line.push({ word, width })
      }
    }
    const tokens: Token[] = []
    const family = options.handwritten ? "'Bradley Hand','Segoe Script','Comic Sans MS',cursive" : 'Helvetica,Arial,sans-serif'
    const fill = options.colour ?? (options.handwritten ? '#1a3a8f' : '#1c1c1c')
    lines.forEach((line, index) => {
      const total = line.reduce((sum, item) => sum + item.width, 0) + space * Math.max(0, line.length - 1)
      let cursor = options.align === 'right' ? x + maxWidth - total : x
      const baseline = y + index * lineHeight + size * 0.8
      for (const item of line) {
        this.paint(
          `<text x="${round(cursor)}" y="${round(baseline)}" font-family="${family}" font-size="${size}"${bold ? ' font-weight="700"' : ''}${options.handwritten ? ' font-style="italic"' : ''} fill="${fill}" textLength="${round(item.width)}" lengthAdjust="spacingAndGlyphs">${xml(item.word)}</text>`,
        )
        tokens.push({
          text: item.word,
          bbox: norm(cursor - 1, baseline - size * 0.82, cursor + item.width + 1, baseline + size * 0.24),
          confidence: this.confidence(),
        })
        cursor += item.width + space
      }
    })
    return { tokens, bottom: y + lines.length * lineHeight }
  }

  private base(bbox: BBox, text: string, tokens: Token[], engine: string, level: CascadeLevel, stage: string) {
    const scores = tokens.map((token) => token.confidence).filter((value): value is number => value !== null)
    return {
      id: this.nextId(),
      page: this.spec.page,
      bbox,
      order: this.counter,
      text,
      confidence: scores.length ? round(scores.reduce((sum, value) => sum + value, 0) / scores.length) : null,
      source: this.source,
      provenance: this.provenance(engine, level, stage),
      alternatives: [] as Reading[],
    }
  }

  private get reader(): { engine: string; level: CascadeLevel } {
    return this.spec.kind === 'digital' ? { engine: 'pdf.pdfium', level: 0 } : { engine: 'read.rapidocr', level: 1 }
  }

  /** A block of text with a role. Returns the y coordinate below it. */
  text(role: TextRole, x: number, y: number, text: string, options: TextOptions = {}): number {
    const { tokens, bottom } = this.words(text, x, y, options)
    const block: TextBlock = {
      ...this.base(union(tokens.map((token) => token.bbox)), text, tokens, this.reader.engine, this.reader.level, 'read'),
      kind: 'text',
      role,
      level: options.level ?? null,
      handwritten: options.handwritten ?? false,
      tokens,
    }
    if (options.handwritten) {
      block.source = this.spec.kind === 'digital' ? 'ocr' : this.source
      block.provenance = { ...this.provenance('read.trocr', 2, 'read'), model: 'trocr-base-handwritten' }
      block.confidence = 0.71
    }
    this.elements.push(block)
    return bottom
  }

  /** A key and its value on one line, with a box for the value alone. */
  keyValue(x: number, y: number, key: string, value: string, options: TextOptions & { gap?: number } = {}): number {
    const size = options.size ?? 17
    const keyPart = this.words(key, x, y, { ...options, size, bold: false, colour: '#4a4a4a', width: 400 })
    const keyWidth = options.gap ?? textWidth(key, size) + size * 0.9
    const valuePart = this.words(value, x + keyWidth, y, { ...options, size, width: 520 })
    const tokens = [...keyPart.tokens, ...valuePart.tokens]
    const element: KeyValue = {
      ...this.base(union(tokens.map((token) => token.bbox)), `${key} ${value}`, tokens, this.reader.engine, this.reader.level, 'figures'),
      kind: 'key_value',
      key,
      value,
      value_bbox: union(valuePart.tokens.map((token) => token.bbox)),
    }
    this.elements.push(element)
    return Math.max(keyPart.bottom, valuePart.bottom)
  }

  /** A ruled table. `widths` are column widths in pixels; the first row is the header. */
  table(x: number, y: number, widths: number[], rows: string[][], options: { rowHeight?: number; size?: number; align?: Array<'left' | 'right'> } = {}): number {
    const rowHeight = options.rowHeight ?? 40
    const size = options.size ?? 16
    const totalWidth = widths.reduce((sum, width) => sum + width, 0)
    const height = rowHeight * rows.length
    const lines: string[] = []
    const cells: TableCell[] = []
    const tokens: Token[] = []
    this.paint(`<rect x="${x}" y="${y}" width="${totalWidth}" height="${rowHeight}" fill="#eef1f4"/>`)
    for (let row = 0; row <= rows.length; row += 1) {
      const lineY = y + row * rowHeight
      lines.push(`M${x} ${lineY}H${x + totalWidth}`)
    }
    let columnX = x
    for (let col = 0; col <= widths.length; col += 1) {
      lines.push(`M${columnX} ${y}V${y + height}`)
      columnX += widths[col] ?? 0
    }
    this.paint(`<path d="${lines.join('')}" stroke="#5c5c5c" stroke-width="1.2" fill="none"/>`)
    rows.forEach((cellsOfRow, row) => {
      let cellX = x
      cellsOfRow.forEach((text, col) => {
        const width = widths[col] ?? 0
        const right = options.align?.[col] === 'right'
        const part = this.words(text, cellX + 10, y + row * rowHeight + (rowHeight - size * 1.45) / 2 + 2, {
          size,
          bold: row === 0,
          width: width - 20,
          align: right ? 'right' : 'left',
        })
        tokens.push(...part.tokens)
        const scores = part.tokens.map((token) => token.confidence).filter((value): value is number => value !== null)
        cells.push({
          row,
          col,
          row_span: 1,
          col_span: 1,
          text,
          header: row === 0,
          bbox: norm(cellX, y + row * rowHeight, cellX + width, y + (row + 1) * rowHeight),
          confidence: scores.length ? round(Math.min(...scores)) : null,
        })
        cellX += width
      })
    })
    const engine = this.spec.kind === 'digital' ? 'table.lines' : 'table.ruled'
    const table: Table = {
      ...this.base(norm(x, y, x + totalWidth, y + height), rows.map((row) => row.join(' | ')).join('\n'), tokens, engine, this.spec.kind === 'digital' ? 0 : 1, 'tables'),
      kind: 'table',
      n_rows: rows.length,
      n_cols: widths.length,
      cells,
      continued_from: null,
    }
    this.elements.push(table)
    return y + height
  }

  /** A figure drawn as a simple shape: a logo mark, a signature stroke or a round stamp. */
  figure(type: 'logo' | 'signature' | 'stamp', x: number, y: number, width: number, height: number, description: string): void {
    if (type === 'logo') {
      this.paint(
        `<rect x="${x}" y="${y}" width="${height}" height="${height}" rx="10" fill="#24476b"/><path d="M${x + height * 0.25} ${y + height * 0.7}L${x + height * 0.5} ${y + height * 0.28}L${x + height * 0.75} ${y + height * 0.7}Z" fill="#fff"/>`,
      )
    } else if (type === 'signature') {
      const midY = y + height * 0.6
      this.paint(
        `<path d="M${x} ${midY}c${width * 0.08} ${-height * 0.9} ${width * 0.14} ${height * 0.5} ${width * 0.22} ${-height * 0.1}s${width * 0.1} ${-height * 0.6} ${width * 0.18} ${height * 0.05}s${width * 0.12} ${height * 0.3} ${width * 0.2} ${-height * 0.2}s${width * 0.14} ${-height * 0.1} ${width * 0.36} ${height * 0.02}" stroke="#1a3a8f" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
      )
    } else {
      const radius = Math.min(width, height) / 2
      this.paint(
        `<g transform="rotate(-12 ${x + radius} ${y + radius})" opacity="0.72"><circle cx="${x + radius}" cy="${y + radius}" r="${radius - 2}" fill="none" stroke="#b3261e" stroke-width="3"/><circle cx="${x + radius}" cy="${y + radius}" r="${radius - 12}" fill="none" stroke="#b3261e" stroke-width="1.5"/><text x="${x + radius}" y="${y + radius + 7}" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-size="20" font-weight="700" fill="#b3261e">PAID</text></g>`,
      )
    }
    const figure: Figure = {
      ...this.base(norm(x, y, x + width, y + height), '', [], this.spec.kind === 'digital' ? 'layout.heuristic' : 'layout.heuristic', 1, 'figures'),
      kind: 'figure',
      figure_type: type,
      description,
      data: type === 'logo' ? null : { present: true },
      image: null,
    }
    figure.confidence = this.spec.kind === 'digital' ? 0.98 : 0.9
    this.elements.push(figure)
  }

  /** A thin rule, part of the picture only. */
  rule(x: number, y: number, width: number): void {
    this.paint(`<path d="M${x} ${y}H${x + width}" stroke="#9a9a9a" stroke-width="1"/>`)
  }

  /** Records what another engine read in the same place, for the Alternatives tab. */
  alternative(elementIndex: number, reading: Reading): void {
    this.elements[elementIndex]?.alternatives.push(reading)
  }

  get count(): number {
    return this.elements.length
  }

  finish(): BuiltPage {
    const { svg, spec, elements } = this
    const cache = new Map<string, string>()
    const image = (variant: 'original' | 'working') => {
      const hit = cache.get(variant)
      if (hit) return hit
      const body = svg.join('')
      const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}">`
      const markup =
        variant === 'working' || spec.kind === 'digital'
          ? `${open}<rect width="100%" height="100%" fill="#fff"/>${body}</svg>`
          : `${open}<defs><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="${spec.seed % 97}"/><feColorMatrix values="0 0 0 0 0.25  0 0 0 0 0.22  0 0 0 0 0.16  0 0 0 0.16 0"/></filter><linearGradient id="shade" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity="0.1"/><stop offset="0.12" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="#8f8a80"/><g transform="rotate(1.4 ${PAGE_WIDTH / 2} ${PAGE_HEIGHT / 2}) translate(6 -8)"><rect width="100%" height="100%" fill="#efe9dc"/>${body}<rect width="100%" height="100%" fill="url(#shade)"/></g><rect width="100%" height="100%" filter="url(#grain)"/></svg>`
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
      cache.set(variant, url)
      return url
    }
    return { elements, image }
  }
}
