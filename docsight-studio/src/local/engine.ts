/**
 * The browser engine: runs a job the way the docsight service runs its lite pipeline, in this tab, and keeps what the
 * service would keep (JobInfo, the manifest, documents, stage runs, decisions, records, the review and the events).
 *
 *   inventory   hash, sniff by content, unpack zip archives, find duplicates          (inventory.ts)
 *   read        native PDF text with pdf.js, OCR with Tesseract.js / PP-OCRv5 mobile   (reader.worker.ts)
 *   render      page images for the viewer                                           (reader.worker.ts)
 *   assemble    docsight's document model, reading order, languages                  (assemble.ts)
 *   extract     plan by rules, finders, fuse, checks, decide                          (extract/)
 *   deliver     the job's summary
 *
 * One job runs at a time and one document after another, so a tab never holds more than one file's pages.
 */
import type { OcrLanguage } from '@cueveris/document-intelligence/formats'

import type { Decision, Document, DocumentSummary, Job, JobCreate, Manifest, Page, StageRun } from '@/api/types'

type ManifestFile = Manifest['files'][number]

import { assembleDocument, nativeEngineOf, readerOf } from './assemble'
import { TERMINAL } from './events'
import { EventLog } from './events'
import { applyReview, detectLanguages, extractDocument, planTask, readsValues } from './extract'
import { inventory, LIMITS, sha256Hex, type InventoryItem } from './inventory'
import type { Reader } from './reader'
import { imageKey, type Store, type StoredJob } from './store'

export const ENGINE_VERSION = '0.1.0'

/** What a stage's work gives back: its result, and what its StageRun records. */
interface StageOutcome<T> {
  result: T
  engine?: string
  metrics?: Record<string, number>
  message: string
}
const ENDED = new Set<Job['status']>(['finished', 'failed', 'cancelled'])
/** A4 in points: the page of a file without a page geometry (text, office), as docsight draws virtual pages. */
const A4 = { width: 595.28, height: 841.89 }

export class EngineError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface EngineDeps {
  store: Store
  reader: Reader
  /** The OCR language: the browser's language when Tesseract knows it, else English. */
  language?: OcrLanguage
  now?: () => number
  randomId?: () => string
  objectUrl?: (blob: Blob) => string
}

export function ocrLanguage(languages: readonly string[]): OcrLanguage {
  const known: Record<string, OcrLanguage> = { en: 'eng', de: 'deu', fr: 'fra', it: 'ita', es: 'spa' }
  for (const tag of languages) {
    const found = known[tag.toLowerCase().split('-')[0] ?? '']
    if (found) return found
  }
  return 'eng'
}

const randomHex = () => [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, '0')).join('')

export class LocalEngine {
  readonly log = new EventLog()
  private readonly jobs = new Map<string, StoredJob>()
  private readonly images = new Map<string, string>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly pending: Array<{ jobId: string; files: File[] }> = []
  private running = false
  private readonly now: () => number
  private readonly randomId: () => string
  private readonly objectUrl: (blob: Blob) => string
  readonly ready: Promise<void>

  constructor(private readonly deps: EngineDeps) {
    this.now = deps.now ?? (() => Date.now() / 1000)
    this.randomId = deps.randomId ?? randomHex
    this.objectUrl = deps.objectUrl ?? ((blob) => URL.createObjectURL(blob))
    this.ready = this.load()
  }

  /** Jobs from earlier visits. One that was still running when its tab closed has failed: nothing runs it now. */
  private async load(): Promise<void> {
    for (const job of await this.deps.store.jobs()) {
      this.jobs.set(job.info.id, job)
      this.log.load(job.info.id, job.events)
      if (!ENDED.has(job.info.status)) {
        this.finish(job, 'failed', 'job.interrupted', 'The page was closed before the job finished. Start it again with the same files.')
        await this.save(job)
      }
    }
  }

  // ── Queries ──────────────────────────────────────────────────────────────────────────────────────────

  list(): Job[] {
    return [...this.jobs.values()].map((job) => job.info).sort((a, b) => b.created_at - a.created_at)
  }

  job(jobId: string): StoredJob {
    const job = this.jobs.get(jobId)
    if (!job) throw new EngineError(404, 'job.not_found', `There is no job ${jobId} in this browser.`)
    return job
  }

  document(jobId: string, docId: string): Document {
    const document = this.job(jobId).documents[docId]
    if (!document) throw new EngineError(404, 'document.not_found', `There is no document ${docId} in job ${jobId}.`)
    return document
  }

  /** Makes object URLs for a document's page images, so that `pageImageUrl` can answer at once. */
  async loadImages(jobId: string, docId: string): Promise<void> {
    for (const page of this.document(jobId, docId).pages) {
      const key = imageKey(jobId, docId, page.index)
      if (this.images.has(key) || page.image.size === 0) continue
      const blob = await this.deps.store.getBlob(key)
      if (blob) this.images.set(key, this.objectUrl(blob))
    }
  }

  pageImageUrl(jobId: string, docId: string, page: number): string | null {
    return this.images.get(imageKey(jobId, docId, page)) ?? null
  }

  // ── Commands ─────────────────────────────────────────────────────────────────────────────────────────

  /** POST /v1/jobs with uploaded files (multipart), as the Studio's Ask screen sends it. */
  async create(body: FormData | JobCreate): Promise<Job> {
    await this.ready
    if (!(body instanceof FormData)) {
      throw new EngineError(422, 'input.paths_unavailable', 'The browser version reads the files you drop or pick. Paths on a server are not available here.')
    }
    const files = body.getAll('files').filter((value): value is File => value instanceof File)
    if (files.length === 0) throw new EngineError(422, 'input.empty', 'Add at least one file.')
    if (files.length > LIMITS.files) throw new EngineError(413, 'input.too_many_files', `A job holds at most ${LIMITS.files} files in the browser.`)
    const text = (name: string) => {
      const value = body.get(name)
      return typeof value === 'string' ? value.trim() : ''
    }
    const ask = text('ask')
    const now = this.now()
    const id = `job_${this.randomId()}`
    const task = planTask(ask || null)
    const info: Job = {
      id,
      name: text('name') || (ask ? ask.slice(0, 80) : files.length === 1 ? files[0]!.name : `${files.length} files`),
      status: 'queued',
      progress: 0,
      profile: 'lite',
      created_at: now,
      updated_at: now,
      finished_at: null,
      task,
      summary: { documents: 0, pages: 0, records: 0, fields: {}, review_open: 0, seconds: 0, cost: null },
      counts: { attempt: 1, documents_done: 0, documents_total: null, pages_done: 0, pages_total: 0, fraction: 0, stage: null, updated_at: now },
      inputs: files.map((file) => file.name),
      ask,
      attempts: 1,
      error: null,
      message: '',
    }
    const job: StoredJob = {
      info,
      manifest: { schema_version: 1, job_id: id, roots: [], files: [], skipped: [], summary: emptyManifestSummary() },
      documents: {},
      summaries: {},
      runs: [],
      decisions: [],
      records: [],
      reviewed: 0,
      events: [],
    }
    this.jobs.set(id, job)
    this.log.load(id, [])
    this.emit(job, 'job.created', 'corpus', { inputs: [], uploads: files.length })
    this.emit(job, 'job.planned', 'corpus', { task, planner: task.planner, fields: task.fields.length })
    await this.save(job)
    this.pending.push({ jobId: id, files })
    // The job as it was accepted, as the service's 202 answer shows it; it starts running at once.
    const accepted = structuredClone(info)
    void this.drain()
    return accepted
  }

  cancel(jobId: string): Job {
    const job = this.job(jobId)
    if (ENDED.has(job.info.status)) throw new EngineError(409, 'job.ended', `Job ${jobId} has already ended.`)
    const queued = this.pending.findIndex((item) => item.jobId === jobId)
    if (queued >= 0) {
      this.pending.splice(queued, 1)
      this.finish(job, 'cancelled', null, 'Cancelled before it ran.')
      void this.save(job)
    } else {
      this.controllers.get(jobId)?.abort()
    }
    return job.info
  }

  /** POST /v1/jobs/{id}/review: the service's effects (jobs_review.py), then the summary counted again. */
  async review(jobId: string, actions: Array<Parameters<typeof applyReview>[2] & { record_id: string }>): Promise<void> {
    const job = this.job(jobId)
    if (!ENDED.has(job.info.status)) throw new EngineError(409, 'job.running', `Job ${jobId} has not ended; its review comes when it has.`)
    for (const action of actions) {
      const index = job.records.findIndex((record) => record.record_id === action.record_id)
      const record = job.records[index]
      if (!record) throw new EngineError(422, 'review.unknown_record', `Job ${jobId} has no record ${action.record_id}.`)
      if (!job.info.task?.fields.some((field) => field.name === action.field) && !(action.field in record.fields)) {
        throw new EngineError(422, 'review.unknown_field', `Record ${action.record_id} has no field ${action.field}.`)
      }
      if (action.action === 'correct' && !action.reason) throw new EngineError(422, 'review.reason_required', 'A correction needs a reason.')
      job.records[index] = applyReview(record, job.info.task!, action, record.doc_ids[0] ?? record.record_id)
      job.reviewed += 1
    }
    this.summarise(job)
    job.info.updated_at = this.now()
    await this.save(job)
  }

  // ── Running ──────────────────────────────────────────────────────────────────────────────────────────

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      for (let next = this.pending.shift(); next; next = this.pending.shift()) {
        const job = this.jobs.get(next.jobId)
        if (!job || ENDED.has(job.info.status)) continue
        const controller = new AbortController()
        this.controllers.set(job.info.id, controller)
        try {
          await this.run(job, next.files, controller.signal)
        } catch (error) {
          if (controller.signal.aborted) this.finish(job, 'cancelled', null, 'Cancelled. Finished documents stay.')
          else this.finish(job, 'failed', 'job.failed', error instanceof Error ? error.message : String(error))
        } finally {
          this.controllers.delete(job.info.id)
          await this.save(job)
        }
      }
    } finally {
      this.running = false
    }
  }

  private async run(job: StoredJob, files: File[], signal: AbortSignal): Promise<void> {
    const started = this.now()
    this.setStatus(job, 'running', 'inventory')
    const items = await this.stage(job, 'inventory', 'corpus', null, async () => {
      const found = await inventory(files)
      return { result: found, metrics: { files: found.length, documents: found.filter((item) => item.status === 'ok').length }, message: '' }
    })
    job.manifest = manifestOf(job.info.id, items)
    const documents = items.filter((item) => item.status === 'ok')
    for (const item of items.filter((entry) => entry.status !== 'ok' && entry.status !== 'container' && entry.status !== 'duplicate')) {
      job.summaries[item.docId || `failed-${item.source.path}`] = summaryOf(item, 0, item.status === 'failed' ? 'failed' : 'skipped', [], item.reason)
    }
    job.info.counts = { ...job.info.counts, documents_total: documents.length, updated_at: this.now() }
    await this.save(job)

    const readValues = job.info.task !== null && readsValues(job.info.task)
    for (const item of documents) {
      signal.throwIfAborted()
      job.summaries[item.docId] = summaryOf(item, 0, 'pending', [], '')
      try {
        await this.readDocument(job, item, readValues, signal)
      } catch (error) {
        if (signal.aborted) throw error
        const message = error instanceof Error ? error.message : String(error)
        job.summaries[item.docId] = { ...summaryOf(item, 0, 'failed', [], message), error: 'read.failed' }
      }
      job.info.counts = { ...job.info.counts, documents_done: job.info.counts.documents_done + 1, updated_at: this.now() }
      job.info.counts.fraction = Math.min(0.99, job.info.counts.documents_done / Math.max(1, documents.length))
      job.info.progress = job.info.counts.fraction
      job.info.updated_at = this.now()
      await this.save(job)
    }

    await this.stage(job, 'deliver', 'corpus', null, () => {
      this.summarise(job, this.now() - started)
      return { result: null, metrics: { documents: job.info.summary.documents, records: job.info.summary.records }, message: '' }
    })
    this.finish(job, 'finished', null, '')
  }

  private async readDocument(job: StoredJob, item: InventoryItem, readValues: boolean, signal: AbortSignal): Promise<void> {
    const { docId, file } = item
    const docScope = `doc:${docId}`
    const language = this.deps.language ?? 'eng'
    const native = nativeEngineOf(item.source.media_type)
    const read = await this.stage(job, 'read', docScope, null, async (runId) => {
      const result = await this.deps.reader.read(file, {
        language,
        signal,
        onProgress: (page, pages) => this.emit(job, 'stage.progress', docScope, { stage: 'read', scope: docScope, run: runId, done: page, total: pages }),
      })
      const ocr = result.document.blocks.filter((block) => block.method === 'ocr').length
      return {
        result,
        engine: ocr > 0 ? readerOf(result.document.blocks.find((block) => block.method === 'ocr')!).engine : native,
        metrics: { pages: result.document.pages, blocks: result.document.blocks.length, ocr_blocks: ocr, level: ocr > 0 ? 1 : 0 },
        message: result.document.warnings.join(' '),
      }
    })
    const document = read.document
    const pageCount = Math.min(document.pages, LIMITS.pages)
    job.info.counts = { ...job.info.counts, pages_total: job.info.counts.pages_total + pageCount, stage: 'render', updated_at: this.now() }

    // Page images, one at a time: the readers draw the same raster they read.
    const pages: Page[] = []
    let unsaved = 0
    await this.stage(job, 'render', docScope, 'image.canvas', async () => {
      for (let index = 1; index <= pageCount; index++) {
        signal.throwIfAborted()
        const image = item.kind === 'pdf' || item.kind === 'image' ? await this.deps.reader.preview(file, index, signal).catch(() => null) : null
        const size = read.sizes?.[index - 1]
        let ref: Page['image'] = { sha256: '', media_type: 'image/jpeg', size: 0, name: '' }
        if (image) {
          const bytes = new Uint8Array(await image.blob.arrayBuffer())
          ref = { sha256: await sha256Hex(bytes), media_type: image.blob.type || 'image/jpeg', size: bytes.byteLength, name: `page-${String(index).padStart(4, '0')}.jpg` }
          // Kept for later visits when the browser lets it; the image is shown from memory either way.
          await this.deps.store.putBlob(imageKey(job.info.id, docId, index), image.blob).catch(() => (unsaved += 1))
          const key = imageKey(job.info.id, docId, index)
          const old = this.images.get(key)
          if (old && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(old)
          this.images.set(key, this.objectUrl(image.blob))
        }
        // PDF pages keep their size in points; an image is taken at 96 dpi; text and office files get A4.
        const width = size?.width ?? (image ? image.width * 0.75 : A4.width)
        const height = size?.height ?? (image ? image.height * 0.75 : A4.height)
        pages.push({ index, width_pt: round2(width), height_pt: round2(height), image: ref, working_image: null, quality: null, virtual: image === null })
        job.info.counts = { ...job.info.counts, pages_done: job.info.counts.pages_done + 1, updated_at: this.now() }
        this.emit(job, 'stage.progress', docScope, { stage: 'render', scope: docScope, done: index, total: pageCount })
      }
      return { result: null, metrics: { pages: pageCount }, message: unsaved ? `This browser did not keep ${unsaved} page image(s); they are shown until the page is closed.` : '' }
    })

    // Per page: how it was read, as the service records its route.
    const readRuns = new Map<number, string>()
    for (const page of pages) {
      const blocks = document.blocks.filter((block) => block.page === page.index)
      const ocr = blocks.filter((block) => block.method === 'ocr')
      const own = blocks.length - ocr.length
      const engine = ocr.length > own ? readerOf(ocr[0]!).engine : native
      const confidences = ocr.map((block) => block.confidence).filter((value): value is number => typeof value === 'number')
      const mean = confidences.length ? round2(confidences.reduce((sum, value) => sum + value, 0) / confidences.length) : null
      const scope = `page:${docId}:${page.index}`
      const run = this.record(job, {
        stage: 'read', scope, engine, status: blocks.length ? 'ok' : 'skipped', seconds: 0,
        metrics: { level: engine === native ? 0 : 1, blocks: blocks.length, chars: blocks.reduce((sum, block) => sum + block.text.length, 0), ...(mean === null ? {} : { mean_confidence: mean }) },
        message: blocks.length === 0 ? 'No text on this page.' : engine === native ? `Read ${blocks.length} lines from the file's own text.` : `Read ${blocks.length} lines with OCR in this browser${mean === null ? '' : `, mean confidence ${mean}`}.`,
      }) // prettier-ignore
      readRuns.set(page.index, run.id)
      const tableRows = blocks.filter((block) => block.kind === 'table').length
      this.record(job, {
        stage: 'tables', scope, engine: tableRows ? 'table.rows' : null, status: tableRows ? 'ok' : 'skipped', seconds: 0,
        metrics: tableRows ? { level: engine === native ? 0 : 1, rows: tableRows } : {}, message: tableRows ? '' : 'No table rows on this page.',
      }) // prettier-ignore
      const decision: Decision =
        engine === native
          ? { id: `dc_${docId.slice(0, 8)}_${page.index}_read`, scope, kind: 'route', chosen: native, reason: native === 'pdf.pdfjs' ? 'The page has a text layer, so it is read from the file itself.' : 'The file holds its own text, so it is read from the file itself.', signals: { has_text_layer: true, blocks: blocks.length }, rule: 'route.read.native', alternatives: ['read.tesseract'] }
          : { id: `dc_${docId.slice(0, 8)}_${page.index}_read`, scope, kind: 'route', chosen: engine, reason: `The page has no usable text layer, so it is read with OCR in this browser (${engine}).`, signals: { has_text_layer: own > 0, blocks: blocks.length, ...(mean === null ? {} : { mean_confidence: mean }) }, rule: 'route.read.ocr', alternatives: engine === 'read.tesseract' ? ['read.ppocr_mobile'] : ['read.tesseract'] }
      this.decide(job, decision)
    }

    const assembled = await this.stage(job, 'assemble', docScope, null, () => {
      const source = { ...item.source }
      const draft = assembleDocument({ source, docId, pages, blocks: document.blocks.filter((block) => block.page <= pageCount), languages: [], readRun: (page) => readRuns.get(page) ?? '' })
      draft.languages = detectLanguages(draft.elements.map((element) => element.text))
      return { result: draft, metrics: { elements: draft.elements.length }, message: '' }
    })
    job.documents[docId] = assembled
    const kind: 'digital' | 'scan' | 'photo' = item.kind === 'image' ? 'photo' : 'digital'
    const pageKinds = pages.map((page) => {
      const blocks = document.blocks.filter((block) => block.page === page.index)
      return { index: page.index, status: 'ok' as const, kind: blocks.some((block) => block.method === 'ocr') && kind === 'digital' ? ('scan' as const) : kind }
    })

    if (readValues && job.info.task) {
      const task = job.info.task
      const outcome = await this.stage(job, 'extract', docScope, 'rules', () => {
        const found = extractDocument(task, assembled)
        return { result: found, metrics: { fields: found.record ? Object.keys(found.record.fields).length : 0 }, message: found.record ? '' : 'The document is not of a type the task asks for.' }
      })
      assembled.doc_type = outcome.docType
      await this.stage(job, 'verify', docScope, null, () => ({ result: null, metrics: { checks: outcome.record?.checks.length ?? 0 }, message: '' }))
      if (outcome.record) job.records = [...job.records.filter((record) => record.record_id !== outcome.record!.record_id), outcome.record]
      await this.stage(job, 'decide', docScope, null, () => {
        for (const decision of outcome.decisions) this.decide(job, decision)
        return { result: null, metrics: { decisions: outcome.decisions.length }, message: '' }
      })
    }
    job.summaries[docId] = { ...summaryOf(item, pageCount, 'ok', pageKinds, ''), doc_type: assembled.doc_type }
    job.manifest.files = job.manifest.files.map((entry) => (entry.doc_id === docId ? { ...entry, page_count: pageCount, pages } : entry))
    job.manifest.summary.pages += pageCount
    job.manifest.summary.pages_rendered += pages.filter((page) => !page.virtual).length
  }

  // ── Records of what happened ─────────────────────────────────────────────────────────────────────────

  /** Runs one stage for a scope: stage.started, then stage.finished or stage.failed, and its StageRun. */
  private async stage<T>(
    job: StoredJob,
    stage: string,
    scope: string,
    engine: string | null,
    work: (runId: string) => StageOutcome<T> | Promise<StageOutcome<T>>,
  ): Promise<T> {
    const id = `sr_${this.randomId().slice(0, 12)}`
    const startedAt = this.now()
    job.info.counts = { ...job.info.counts, stage, updated_at: startedAt }
    this.emit(job, 'stage.started', scope, { run: id, stage, scope })
    try {
      const done = await work(id)
      const seconds = round3(this.now() - startedAt)
      job.runs.push(runOf(id, stage, scope, 'ok', startedAt, seconds, done.engine ?? engine, done.metrics ?? {}, done.message, null))
      this.emit(job, 'stage.finished', scope, { run: id, stage, scope, status: 'ok' })
      return done.result
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError'
      const message = aborted ? 'Cancelled.' : error instanceof Error ? error.message : String(error)
      const code = aborted ? 'job.cancelled' : `${stage}.failed`
      job.runs.push(runOf(id, stage, scope, 'failed', startedAt, round3(this.now() - startedAt), engine, {}, message, code))
      this.emit(job, 'stage.failed', scope, { run: id, stage, scope, error: message, code })
      throw error
    }
  }

  private record(job: StoredJob, run: Pick<StageRun, 'stage' | 'scope' | 'engine' | 'status' | 'seconds' | 'metrics' | 'message'>): StageRun {
    const item = runOf(`sr_${this.randomId().slice(0, 12)}`, run.stage, run.scope, run.status, this.now(), run.seconds, run.engine, run.metrics, run.message, null)
    job.runs.push(item)
    return item
  }

  private decide(job: StoredJob, decision: Decision): void {
    job.decisions.push(decision)
    this.emit(job, 'decision.made', decision.scope, { ...decision })
  }

  private emit(job: StoredJob, type: Parameters<EventLog['emit']>[1], scope: string, data: Record<string, unknown>): void {
    this.log.emit(job.info.id, type, scope, data)
  }

  private setStatus(job: StoredJob, status: Job['status'], stage: string | null): void {
    job.info.status = status
    job.info.updated_at = this.now()
    job.info.counts = { ...job.info.counts, stage, updated_at: job.info.updated_at }
  }

  private finish(job: StoredJob, status: 'finished' | 'failed' | 'cancelled', code: string | null, message: string): void {
    if (ENDED.has(job.info.status)) return
    const now = this.now()
    job.info.status = status
    job.info.error = code
    job.info.message = message
    job.info.updated_at = now
    job.info.finished_at = now
    if (status === 'finished') {
      job.info.progress = 1
      job.info.counts = { ...job.info.counts, fraction: 1, stage: null, updated_at: now }
    } else {
      job.info.counts = { ...job.info.counts, stage: null, updated_at: now }
      // A document still being read when the job stopped was not read; the finished ones stay and are counted.
      for (const [docId, summary] of Object.entries(job.summaries)) {
        if (summary.state === 'pending') job.summaries[docId] = { ...summary, state: 'skipped', status: 'unreadable', error: code ?? 'job.cancelled', message: message || 'The job stopped before this document was read.' }
      }
      this.summarise(job)
    }
    const type = status === 'finished' ? 'job.finished' : status === 'failed' ? 'job.failed' : 'job.cancelled'
    this.emit(job, type, 'corpus', { attempt: job.info.attempts, ...(code ? { code } : {}), message })
  }

  /** The job's summary, counted from its records as the service counts it. */
  private summarise(job: StoredJob, seconds?: number): void {
    const fields: Record<string, number> = {}
    let open = 0
    for (const record of job.records) {
      for (const value of Object.values(record.fields)) {
        fields[value.status] = (fields[value.status] ?? 0) + 1
        if (value.status === 'flagged' || value.status === 'rejected') open += 1
      }
    }
    job.info.summary = {
      documents: Object.keys(job.documents).length,
      pages: Object.values(job.documents).reduce((sum, document) => sum + document.pages.length, 0),
      records: job.records.length,
      fields,
      review_open: open,
      seconds: seconds === undefined ? job.info.summary.seconds : round2(seconds),
      cost: null,
    }
  }

  /**
   * Keeps the job for later visits. A browser that refuses (storage full, or a private window that keeps nothing)
   * does not stop the job: it goes on in memory, and `unsaved` says that a reload would lose it.
   */
  private async save(job: StoredJob): Promise<void> {
    job.events = [...this.log.events(job.info.id)]
    try {
      await this.deps.store.putJob(job)
      this.unsaved.delete(job.info.id)
    } catch {
      this.unsaved.add(job.info.id)
    }
  }

  /** Jobs this browser did not let the engine keep. */
  readonly unsaved = new Set<string>()

  /** Whether a job's event stream has ended. */
  ended(jobId: string): boolean {
    return this.log.events(jobId).some((event) => TERMINAL.has(event.type))
  }
}

const round2 = (value: number) => Math.round(value * 100) / 100
const round3 = (value: number) => Math.round(value * 1000) / 1000

function runOf(id: string, stage: string, scope: string, status: StageRun['status'], startedAt: number, seconds: number, engine: string | null, metrics: Record<string, number>, message: string, errorCode: string | null): StageRun {
  return { id, stage, stage_version: '1', scope, cache_key: '', status, started_at: startedAt, seconds, engine, metrics, message, output_sha256: null, error_code: errorCode }
}

function summaryOf(item: InventoryItem, pageCount: number, state: DocumentSummary['state'], pages: DocumentSummary['pages'], message: string): DocumentSummary {
  const status: DocumentSummary['status'] = state === 'ok' ? 'ok' : state === 'pending' ? 'pending' : 'unreadable'
  return { doc_id: item.docId || item.source.path, path: item.source.path, media_type: item.source.media_type, doc_type: null, page_count: pageCount, status, pages, state, error: state === 'failed' ? item.error ?? 'read.failed' : state === 'skipped' ? 'input.unsupported' : null, message }
}

function emptyManifestSummary(): Manifest['summary'] {
  return { files: 0, documents: 0, duplicates: 0, containers: 0, unsupported: 0, failed: 0, type_mismatches: 0, pages: 0, pages_rendered: 0, bytes: 0, by_media_type: {}, skipped: 0, not_unpacked: 0 }
}

export function manifestOf(jobId: string, items: readonly InventoryItem[]): Manifest {
  const files: ManifestFile[] = items.map((item) => ({
    source: item.source, doc_id: item.docId, kind: item.kind, status: item.status, reason: item.reason, error: item.error,
    depth: item.depth, root: 0, signals: {}, not_unpacked: false, page_count: null, pages: [],
  })) // prettier-ignore
  const summary = emptyManifestSummary()
  summary.files = items.length
  for (const item of items) {
    if (item.status === 'ok') summary.documents += 1
    if (item.status === 'duplicate') summary.duplicates += 1
    if (item.status === 'container') summary.containers += 1
    if (item.status === 'unsupported') summary.unsupported += 1
    if (item.status === 'failed') summary.failed += 1
    if (item.source.claimed_media_type) summary.type_mismatches += 1
    summary.bytes += item.source.size
    summary.by_media_type[item.source.media_type] = (summary.by_media_type[item.source.media_type] ?? 0) + 1
  }
  return { schema_version: 1, job_id: jobId, roots: [], files, summary, skipped: [] }
}
