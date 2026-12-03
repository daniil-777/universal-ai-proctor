/** Stage runs, decisions and one recorded model call for the pages of the sample corpus. */
import type { CascadeLevel, Decision, ModelCall, StageId, StageRun } from '../types'
import { T0, type DocSeed } from './corpus'

export function runsOf(seed: DocSeed, page: number): StageRun[] {
  const scope = `page:${seed.docId}:${page}`
  const scan = seed.source === 'scan'
  const key = (stage: string) => (seed.docId + stage.padEnd(8, '0')).padEnd(64, 'a').slice(0, 64)
  let at = T0 + seed.index * 4
  const run = (stage: StageId, status: StageRun['status'], seconds: number, engine: string | null, level: CascadeLevel | null, message = '', runScope = scope): StageRun => {
    const item: StageRun = { id: `sr_${seed.docId.slice(0, 6)}${page}${stage}${level ?? ''}`, stage, stage_version: '1', scope: runScope, cache_key: key(stage), status, started_at: at, seconds, engine, metrics: level === null ? {} : { level }, message, output_sha256: null, error_code: null }
    at += seconds
    return item
  }
  const table = seed.kind !== 'contract' && (page === 1 || seed.kind === 'statement')
  const runs = [
    run('render', 'cached', 0.004, scan ? 'image.pillow' : 'pdf.pdfium', 0, '', `doc:${seed.docId}`),
    run('assess', 'ok', 0.11, null, null),
    scan ? run('enhance', 'ok', 0.38, 'enhance.opencv', 1, 'Deskewed by 1.4°, contrast stretched.') : run('enhance', 'skipped', 0, null, null, 'Digital page: nothing to enhance.'),
    run('layout', 'ok', scan ? 0.42 : 0.06, 'layout.heuristic', 1),
    run('read', 'ok', scan ? 0.91 : 0.02, scan ? 'read.rapidocr' : 'pdf.pdfium', scan ? 1 : 0),
  ]
  if (scan) runs.push(run('read', 'ok', 3.8, 'parse.openai_compatible', 3, 'Re-read 1 region: mean OCR confidence 0.62 is below 0.85.'))
  runs.push(table ? run('tables', 'ok', scan ? 1.12 : 0.05, scan ? 'table.ruled' : 'table.lines', scan ? 1 : 0) : run('tables', 'skipped', 0, null, null, 'No table regions on this page.'))
  runs.push(run('figures', page === 1 || page === seed.pageCount ? 'ok' : 'skipped', 0.08, null, null))
  if (seed.index === 0 && page === 2) runs[3] = { ...runs[3]!, status: 'failed', message: "LayoutError('no text regions found in the lower half')", seconds: 0.31 }
  return runs
}

export function decisionsOf(seed: DocSeed, page: number): Decision[] {
  const scope = `page:${seed.docId}:${page}`
  const id = (name: string) => `dc_${seed.docId.slice(0, 6)}${page}${name}`
  if (seed.source === 'digital') {
    return [
      { id: id('read'), scope, kind: 'route', chosen: 'pdf.pdfium', reason: 'The text layer agrees with a quick OCR sample, so the page is read from the file itself.', signals: { has_text_layer: true, text_layer_trusted: true, sample_similarity: 0.97 }, rule: 'route.read.native', alternatives: ['read.rapidocr'] },
      { id: id('tables'), scope, kind: 'route', chosen: 'table.lines', reason: 'The table has ruling lines, so its grid is taken from the vector lines of the PDF.', signals: { ruling_lines: 14 }, rule: 'route.tables.lines', alternatives: ['table.ruled'] },
    ]
  }
  return [
    { id: id('enhance'), scope, kind: 'repair', chosen: 'enhance.opencv', reason: 'The scan is skewed by 1.4 degrees and has low contrast, so it is straightened before reading.', signals: { skew_deg: 1.4, blur: 0.21, contrast: 0.58 }, rule: 'route.enhance.needed', alternatives: [] },
    { id: id('read'), scope, kind: 'route', chosen: 'read.rapidocr', reason: 'A scan without a text layer and with blur 0.21 is read with OCR at level 1.', signals: { kind: 'scan', blur: 0.21, has_text_layer: false }, rule: 'route.read.ocr', alternatives: ['read.tesseract', 'parse.openai_compatible'] },
    { id: id('escalate'), scope, kind: 'escalate', chosen: 'parse.openai_compatible', reason: 'Escalated read from L1 to L3: mean OCR confidence 0.62 is below 0.85.', signals: { mean_confidence: 0.62, threshold: 0.85, region: 'p0001-e007' }, rule: 'route.read.low_confidence', alternatives: ['read.trocr'] },
    { id: id('hand'), scope, kind: 'route', chosen: 'read.trocr', reason: 'One region looks handwritten, so it goes to the handwriting reader.', signals: { handwriting_ratio: 0.04 }, rule: 'route.read.handwriting', alternatives: [] },
  ]
}

export const MODEL_CALL: Omit<ModelCall, 'stage_run_id'> = {
  model: 'granite-docling-258m',
  prompt:
    'You read one region of a scanned page.\nReturn exactly the text you see, in reading order, as Markdown.\nUse an HTML table for tabular content. Do not add, translate or correct anything.\nIf a character cannot be read, write a single question mark in its place.\n\n<image region="p0001-e007" page="1" width="620" height="44">',
  reply: 'Invoice date 14.03.2026',
  input_tokens: 412,
  output_tokens: 9,
  seconds: 3.62,
  cost: null,
}
