/**
 * The REST paths of spec/08 that the Studio calls, answered by the browser engine instead of the docsight service.
 * The shapes are the service's (src/api/types.ts, generated from its OpenAPI); errors are its problem details.
 */
import type { Operation } from '@/api/generated'
import type { EngineInfo, ExportFormat, JobResult, PageOf, PlanResponse, ProfileInfo, StageInfo, VersionInfo, VoiceStatus } from '@/api/types'

import { EngineError, ENGINE_VERSION, type LocalEngine } from './engine'
import { csvText, joinedMarkdown, resultTable, toHtml, xlsxBytes } from './exports'
import { planTask, reviewItems } from './extract'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const problem = (status: number, code: string, detail: string) =>
  new Response(JSON.stringify({ type: 'about:blank', title: TITLES[status] ?? 'Error', status, detail, code }), { status, headers: { 'content-type': 'application/problem+json' } })
const TITLES: Record<number, string> = { 404: 'Not found', 409: 'Conflict', 413: 'Too large', 422: 'Unprocessable content', 501: 'Not available in the browser' }
const page = <T>(items: T[]): PageOf<T> => ({ items, next_cursor: null })

const ENDED = new Set(['finished', 'failed', 'cancelled'])

/** The engines of this build, and the service's heavier ones that it leaves out, with why. */
export const ENGINES: EngineInfo[] = [
  engine('pdf.pdfjs', 'pdf', 0, 'Apache-2.0', true, 'pdf.js 6.5 reads the text layer of a PDF and draws its pages.'),
  engine('read.tesseract', 'read', 1, 'Apache-2.0', true, 'Tesseract.js 7 (LSTM, best_int models for English, German, French, Italian and Spanish), 0.7 to 3 MB per language.'),
  engine('read.ppocr_mobile', 'read', 1, 'Apache-2.0', true, 'PP-OCRv5 mobile detector and English recogniser (12.7 MB) on ONNX Runtime Web, for faint or rotated lines in photos.'),
  engine('layout.xycut', 'layout', 1, 'repository code', true, 'XY-Cut++ reading order, columns, running headers and table rows.'),
  engine('office.native', 'office', 0, 'MIT', true, 'Word, Excel, PowerPoint and OpenDocument files, read from their XML.'),
  engine('office.text', 'office', 0, 'MIT', true, 'Plain text, Markdown, CSV, TSV and HTML.'),
  engine('image.canvas', 'image', 0, 'browser', true, 'Page images drawn with the browser canvas.'),
  engine('read.rapidocr', 'read', 1, 'Apache-2.0', false, 'PP-OCRv6 small (31 MB) with OpenCV needs the docsight service.'),
  engine('speech.faster_whisper', 'speech', 2, 'MIT', false, 'Dictation with Whisper (0.5 to 2.9 GB) needs the docsight service.'),
  engine('llm.openai_compatible', 'llm', 4, 'BSD-3-Clause', false, 'Model calls need the docsight service and a configured model.'),
]

function engine(id: string, capability: string, level: number, licence: string, available: boolean, reason: string): EngineInfo {
  return {
    id, capability, level, licence, remote: false, runs: available ? 'browser' : 'service', max_concurrency: 1, available, reason,
    hint: available ? '' : 'Run docsight on your computer (docsight studio) to use it.', config_schema: {}, error: null,
  } // prettier-ignore
}

export const STAGES: StageInfo[] = ['inventory', 'read', 'render', 'tables', 'assemble', 'extract', 'verify', 'decide', 'deliver'].map((id) => ({
  id, version: '1', config_schema: {}, output: '', error: null,
})) // prettier-ignore

const SERVICE_ONLY = 'Needs the docsight service: its models are too large for a browser tab. Run docsight studio on your computer for this profile.'
export const PROFILES: ProfileInfo[] = [
  { id: 'auto', available: true, reason: 'Picks the browser profile, the only one this build has.', hint: '', needs: [], pages_per_minute: null, max_level: 1, remote: false, resolves_to: 'lite' },
  { id: 'lite', available: true, reason: 'Native PDF text, OCR with Tesseract.js and PP-OCRv5 mobile, and rules: all in this browser, nothing uploaded.', hint: '', needs: [], pages_per_minute: null, max_level: 1, remote: false, resolves_to: null },
  { id: 'standard', available: false, reason: SERVICE_ONLY, hint: '', needs: ['docsight service'], pages_per_minute: null, max_level: 3, remote: false, resolves_to: null },
  { id: 'max', available: false, reason: SERVICE_ONLY, hint: '', needs: ['docsight service'], pages_per_minute: null, max_level: 4, remote: false, resolves_to: null },
  { id: 'cloud', available: false, reason: SERVICE_ONLY, hint: '', needs: ['docsight service'], pages_per_minute: null, max_level: 5, remote: true, resolves_to: null },
]

export const VOICE: VoiceStatus = {
  available: false,
  reason: 'Dictation needs the docsight service: its speech model (Whisper) is too large for a browser tab.',
  hint: 'Type the request instead.',
  model: 'whisper-large-v3-turbo',
  model_installed: false,
  model_size_mb: 1547,
  languages: [],
}

export const VERSION: VersionInfo = { version: `${ENGINE_VERSION}+browser`, schema_version: 1, pipeline_version: 1 }

/** Which of the Studio's operations a request is, for the check that this file and runtime.ts agree. */
export function operationOf(method: string, path: string): Operation | null {
  const parts = path.split('/').filter(Boolean)
  const shape = parts.map((part, i) => (parts[0] === 'v1' && parts[1] === 'jobs' && i === 2 ? '{job_id}' : parts[3] === 'documents' && i === 4 ? '{doc_id}' : part)).join('/')
  return `${method} /${shape}` as Operation
}

export function body(init: RequestInit | undefined): unknown {
  const raw = init?.body
  if (raw instanceof FormData) return raw
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as unknown
    } catch {
      return null
    }
  }
  return null
}

export interface Download {
  data: Blob
  name: string
}

/** A job's export as a file, as GET /v1/jobs/{id}/results?format= sends it. */
export function exportOf(engine: LocalEngine, jobId: string, format: ExportFormat): Download {
  const job = engine.job(jobId)
  if (!ENDED.has(job.info.status)) throw new EngineError(409, 'job.running', `Job ${jobId} has not ended; its results come when it has.`)
  const result = resultOf(engine, jobId)
  const documents = result.documents.map((docId) => job.documents[docId]).filter((document) => document !== undefined)
  const table = () => resultTable(result, Object.values(job.summaries))
  const name = `${jobId}.${format}`
  if (format === 'json') return { data: new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }), name }
  if (format === 'csv') return { data: new Blob([csvText(table())], { type: 'text/csv;charset=utf-8' }), name }
  if (format === 'xlsx') return { data: new Blob([xlsxBytes(table()) as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name }
  if (format === 'md') return { data: new Blob([joinedMarkdown(documents)], { type: 'text/markdown;charset=utf-8' }), name }
  return { data: new Blob([toHtml(documents)], { type: 'text/html;charset=utf-8' }), name }
}

export function resultOf(engine: LocalEngine, jobId: string): JobResult {
  const job = engine.job(jobId)
  return {
    schema_version: 1,
    job_id: jobId,
    task: job.info.task ?? planTask(null),
    records: job.records,
    answers: [],
    documents: Object.keys(job.documents),
    summary: { ...job.info.summary, reviewed: job.reviewed, documents_by_status: countBy(Object.values(job.summaries).map((summary) => summary.status)) },
  }
}

const countBy = (values: readonly string[]) => values.reduce<Record<string, number>>((counts, value) => ({ ...counts, [value]: (counts[value] ?? 0) + 1 }), {})

/** Answers one request. */
export async function route(engine: LocalEngine, method: string, path: string, query: URLSearchParams, payload: unknown): Promise<Response> {
  await engine.ready
  try {
    return await answer(engine, method, path, query, payload)
  } catch (error) {
    if (error instanceof EngineError) return problem(error.status, error.code, error.message)
    return problem(500, 'internal', error instanceof Error ? error.message : String(error))
  }
}

async function answer(engine: LocalEngine, method: string, path: string, query: URLSearchParams, payload: unknown): Promise<Response> {
  if (method === 'GET' && path === '/version') return json(VERSION)
  if (method === 'GET' && (path === '/health' || path === '/ready')) return json({ status: 'ok' })
  const parts = path.split('/').filter(Boolean)
  if (parts[0] !== 'v1') return problem(404, 'not_found', `No such path: ${path}`)
  const [, resource, id, sub, subId, tail] = parts

  if (resource === 'stages' && method === 'GET' && !id) return json(page(STAGES))
  if (resource === 'engines' && method === 'GET' && !id) return json(page(ENGINES))
  if (resource === 'profiles' && method === 'GET' && !id) return json(PROFILES)
  if (resource === 'pipelines' && method === 'GET' && !id) return json(page([]))
  if (resource === 'voice' && method === 'GET' && !id) return json(VOICE)
  if (resource === 'plan' && method === 'POST') {
    const request = (payload ?? {}) as { ask?: string | null; inputs?: string[] }
    const inputs = Array.isArray(request.inputs) ? request.inputs : []
    const reply: PlanResponse = {
      task: planTask(request.ask ?? null),
      manifest: { files: inputs.length, pages: null, bytes: 0, by_media_type: {}, duplicates: 0, unsupported: 0 },
      estimate: { seconds: Math.max(5, inputs.length * 8), cost: null, currency: null, max_level: 1, remote: false },
    }
    return json(reply)
  }
  if (resource !== 'jobs') return problem(501, 'api.not_in_browser', `${method} ${path} needs the docsight service.`)

  if (!id) {
    if (method === 'POST') return json(await engine.create(payload as FormData), 202)
    if (method === 'GET') {
      const status = query.get('status')
      return json(page(engine.list().filter((job) => !status || job.status === status)))
    }
  }
  if (!id) return problem(405, 'api.method', `${method} ${path} is not allowed.`)
  const job = engine.job(id)
  if (!sub && method === 'GET') return json(job.info)
  if (sub === 'cancel' && method === 'POST') return json(engine.cancel(id), 202)
  if (sub === 'manifest' && method === 'GET') return json(job.manifest)
  if (sub === 'documents' && method === 'GET') {
    if (!subId) {
      const status = query.get('status')
      return json(page(Object.values(job.summaries).filter((summary) => !status || summary.status === status)))
    }
    if (!tail) {
      const document = engine.document(id, subId)
      await engine.loadImages(id, subId)
      const only = Number(query.get('page'))
      return json(only > 0 ? { ...document, elements: document.elements.filter((element) => element.page === only) } : document)
    }
    return problem(404, 'image.not_served', 'Page images are shown from this browser; there is no image route.')
  }
  if (sub === 'runs' && method === 'GET' && !subId) return json(page(job.runs.filter(matches(query.get('scope')))))
  if (sub === 'decisions' && method === 'GET') return json(page(job.decisions.filter(matches(query.get('scope')))))
  if (sub === 'results' && method === 'GET') {
    if (!ENDED.has(job.info.status)) return problem(409, 'job.running', `Job ${id} has not ended; its results come when it has.`)
    const result = resultOf(engine, id)
    const status = query.get('status')
    return json(status ? { ...result, records: result.records.filter((record) => record.status === status) } : result)
  }
  if (sub === 'review') {
    if (!ENDED.has(job.info.status)) return problem(409, 'job.running', `Job ${id} has not ended; its review comes when it has.`)
    if (method === 'POST') {
      const actions = (payload as { actions?: unknown } | null)?.actions
      if (!Array.isArray(actions)) return problem(422, 'input.invalid', 'Send {"actions": [...]}.')
      await engine.review(id, actions as Parameters<LocalEngine['review']>[1])
    }
    return json({ job_id: id, items: reviewItems(engine.job(id).records), reviewed: engine.job(id).reviewed })
  }
  if (sub === 'events') return problem(406, 'api.events', 'Job events are delivered by the engine’s event source.')
  return problem(501, 'api.not_in_browser', `${method} ${path} needs the docsight service.`)
}

/**
 * Which stage runs and decisions a scope shows: a page shows its own and its document's (the document's are drawn
 * once for every page, as the service lists them); a document shows all of its own; the corpus shows everything.
 */
function matches(scope: string | null) {
  return (item: { scope: string }) => {
    if (!scope || scope === 'corpus') return true
    const [kind, docId] = scope.split(':')
    if (kind === 'page') return item.scope === scope || item.scope === `doc:${docId}` || item.scope.startsWith(`field:${docId}:`)
    if (kind === 'doc') return item.scope === scope || item.scope.startsWith(`page:${docId}:`) || item.scope.startsWith(`field:${docId}:`)
    return item.scope === scope
  }
}
