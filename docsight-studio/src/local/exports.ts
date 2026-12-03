/**
 * The exports of a job, built in the browser the way the service builds them (docsight core/jobs_export.py and
 * core/jobs_text.py): JSON is the result itself; CSV and XLSX are the result table (one row per record with a value
 * and a status column per field, or one row per document when the task made no records); Markdown and HTML are the
 * job's documents, one after the other.
 */
import { strToU8, zipSync } from 'fflate'

import type { Document, DocumentSummary, Element, JobResult, Table } from '@/api/types'

export type Cell = string | number | boolean | null
export interface ResultTable {
  columns: string[]
  rows: Cell[][]
}

export const DOCUMENT_COLUMNS = ['doc_id', 'path', 'media_type', 'status', 'pages', 'doc_type', 'error', 'message']
const FORMULA_START = ['=', '+', '-', '@', '\t', '\r']
const HEADINGS: Record<string, number> = { title: 1, heading: 2 }

const valueOf = (field: unknown): Cell => {
  const value = field && typeof field === 'object' && 'value' in field ? field.value : field
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return JSON.stringify(value)
}

export function recordsTable(result: JobResult): ResultTable {
  const names = [...new Set(result.records.flatMap((record) => Object.keys(record.fields)))].sort()
  const rows = result.records.map((record): Cell[] => [
    record.record_id,
    record.doc_ids.join(' '),
    record.status,
    ...names.flatMap((name): Cell[] => {
      const item = record.fields[name]
      return [valueOf(item), item?.status ?? '']
    }),
  ])
  return { columns: ['record_id', 'doc_ids', 'status', ...names.flatMap((name) => [name, `${name}.status`])], rows }
}

export function documentsTable(documents: readonly DocumentSummary[]): ResultTable {
  return {
    columns: DOCUMENT_COLUMNS,
    rows: documents.map((doc) => [doc.doc_id, doc.path, doc.media_type, doc.status, doc.page_count, doc.doc_type, doc.error, doc.message]),
  }
}

/** The records, or the documents when the task produced no records. */
export function resultTable(result: JobResult, documents: readonly DocumentSummary[]): ResultTable {
  return result.records.length > 0 ? recordsTable(result) : documentsTable(documents)
}

/** A cell no spreadsheet runs: text that starts like a formula gets a leading apostrophe. */
export function safeCell(value: Cell): Cell {
  if (value === null) return ''
  if (typeof value === 'string' && FORMULA_START.some((start) => value.startsWith(start))) return `'${value}`
  return value
}

function csvField(value: Cell): string {
  const text = value === null ? '' : typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** CSV in UTF-8 with a byte-order mark, which spreadsheets need to read it as UTF-8. */
export function csvText(table: ResultTable): string {
  const lines = [table.columns, ...table.rows.map((row) => row.map(safeCell))].map((row) => row.map(csvField).join(','))
  return `\ufeff${lines.join('\n')}\n`
}

const xml = (text: string) =>
  text
    // Characters XML 1.0 cannot hold are dropped, as openpyxl drops them.
    // eslint-disable-next-line no-control-regex -- matching those control characters is the point
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

function column(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

/** One sheet; every text cell is an inline string, never a formula. */
function sheetXml(table: ResultTable): string {
  const rows = [table.columns, ...table.rows].map((row, r) => {
    const cells = row.map((value, c) => {
      const ref = `${column(c)}${r + 1}`
      if (value === null || value === '') return ''
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`
      if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(String(value))}</t></is></c>`
    })
    return `<row r="${r + 1}">${cells.join('')}</row>`
  })
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`
}

/** A workbook with one sheet called "result", as the service sends it. */
export function xlsxBytes(table: ResultTable, title = 'result'): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(title.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml(table)),
  }
  return zipSync(files, { level: 6 })
}

// ── Documents as text ────────────────────────────────────────────────────────────────────────────────────

function grid(table: Table): string[][] {
  const rows = Array.from({ length: table.n_rows }, () => Array.from({ length: table.n_cols }, () => ''))
  for (const cell of table.cells) {
    const row = rows[cell.row]
    if (row && cell.col < row.length) row[cell.col] = cell.text.split(/\s+/).filter(Boolean).join(' ')
  }
  return rows
}

/** The elements of one page in reading order; those without an order come last, top to bottom. */
export function onPage(document: Document, page: number): Element[] {
  return document.elements
    .filter((element) => element.page === page)
    .sort((a, b) => Number(a.order === null) - Number(b.order === null) || (a.order ?? 0) - (b.order ?? 0) || a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
}

function mdElement(element: Element): string {
  if (element.kind === 'table') {
    const rows = grid(element)
    const cell = (text: string) => text.replaceAll('|', '\\|')
    const head = rows[0] ?? []
    return [`| ${head.map(cell).join(' | ')} |`, `|${' --- |'.repeat(head.length)}`, ...rows.slice(1).map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n')
  }
  if (element.kind === 'key_value') return `**${element.key}**: ${element.value}`
  if (element.kind === 'text') {
    const level = HEADINGS[element.role]
    if (level !== undefined) return `${'#'.repeat(Math.min(6, (element.level ?? level) + 1))} ${element.text}`
    if (element.role === 'list_item') return `- ${element.text}`
    if (element.role === 'header' || element.role === 'footer' || element.role === 'page_number') return ''
  }
  return element.text
}

/** The document as Markdown: its source as the title, then every page's elements in reading order. */
export function toMarkdown(document: Document): string {
  const parts = [`# ${document.source.path}`]
  for (const page of document.pages) {
    if (document.pages.length > 1) parts.push(`<!-- page ${page.index} -->`)
    parts.push(...onPage(document, page.index).map(mdElement).filter((text) => text.trim()))
  }
  return `${parts.join('\n\n')}\n`
}

const esc = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;')
const htmlRows = (rows: string[][], tag: string) => rows.map((row) => `<tr>${row.map((cell) => `<${tag}>${esc(cell)}</${tag}>`).join('')}</tr>`).join('')

function htmlElement(element: Element): string {
  const text = esc(element.text)
  if (element.kind === 'table') {
    const rows = grid(element)
    return `<table><thead>${htmlRows(rows.slice(0, 1), 'th')}</thead><tbody>${htmlRows(rows.slice(1), 'td')}</tbody></table>`
  }
  if (element.kind === 'key_value') return `<p><strong>${esc(element.key)}</strong>: ${esc(element.value)}</p>`
  if (element.kind === 'text') {
    const heading = HEADINGS[element.role]
    if (heading !== undefined) {
      const level = Math.min(6, (element.level ?? heading) + 1)
      return `<h${level}>${text}</h${level}>`
    }
    if (element.role === 'list_item') return `<ul><li>${text}</li></ul>`
    if (element.role === 'header' || element.role === 'footer' || element.role === 'page_number') return ''
  }
  return text ? `<p>${text}</p>` : ''
}

const HTML_HEAD = (title: string) =>
  `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${title}</title></head>`

/** The documents as one HTML page without scripts or outside resources. */
export function toHtml(documents: readonly Document[]): string {
  if (documents.length === 0) return ''
  const bodies = documents.map((document) => {
    const sections = document.pages.map((page) => `<section data-page="${page.index}">${onPage(document, page.index).map(htmlElement).join('')}</section>`)
    return `<h1>${esc(document.source.path)}</h1>${sections.join('')}`
  })
  return `${HTML_HEAD(esc(documents[0]!.source.path))}<body>${bodies.join('<hr>')}</body></html>\n`
}

export function joinedMarkdown(documents: readonly Document[]): string {
  return documents.map(toMarkdown).join('\n\n---\n\n')
}
