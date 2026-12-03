import type { ExtractedDocument, SourceBlock } from '@cueveris/document-intelligence/formats'
import { describe, expect, it } from 'vitest'

import { LOCAL_OPERATIONS } from '@/api/runtime'
import { served, type Operation } from '@/api/generated'
import type { Document, Job, JobResult, Page as ApiPage, StageRun } from '@/api/types'

import { exportOf, operationOf, route } from './backend'
import { LocalEngine, ocrLanguage } from './engine'
import type { PageImage, ReadFile, Reader, ReadOptions } from './reader'
import { MemoryStore } from './store'

const PDF = new TextEncoder().encode('%PDF-1.7\n% a digital invoice\n')
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

const native = (text: string, top: number, kind: SourceBlock['kind'] = 'text'): SourceBlock => ({ page: 1, text, kind, method: 'native', bbox: [0.1, top, 0.7, top + 0.03] })
const ocr = (text: string, top: number): SourceBlock => ({ page: 1, text, kind: 'text', method: 'ocr', recognizer: 'tesseract', confidence: 0.91, bbox: [0.1, top, 0.7, top + 0.04] })

/** Stands in for the reading worker: a digital invoice for PDFs, a scanned one for images. */
class FakeReader implements Reader {
  reads: string[] = []
  gate: Promise<void> = Promise.resolve()
  constructor(private readonly fail: (name: string) => boolean = () => false) {}
  async read(file: File, options: ReadOptions): Promise<ReadFile> {
    this.reads.push(file.name)
    await this.gate
    options.signal?.throwIfAborted()
    if (this.fail(file.name)) throw new Error('The reader could not open this file.')
    options.onProgress?.(1, 1, 'reading')
    const blocks = file.name.endsWith('.pdf')
      ? [native('INVOICE', 0.05, 'heading'), native('Invoice number: 2026-0042', 0.12), native('Invoice date: 03.12.2026', 0.16), native('Total: EUR 119.00', 0.6)]
      : [ocr('INVOICE', 0.05), ocr('Invoice number: 2026-0043', 0.12), ocr('Total: EUR 59.50', 0.6)]
    const document: ExtractedDocument = { name: file.name, pages: 1, blocks, warnings: [] }
    return { document, sizes: file.name.endsWith('.pdf') ? [{ width: 595.28, height: 841.89 }] : null }
  }
  preview(): Promise<PageImage | null> {
    return Promise.resolve({ blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' }), width: 1240, height: 1754 })
  }
  dispose(): void {}
}

function setup(reader: Reader = new FakeReader(), store = new MemoryStore()) {
  let clock = 1_000
  let ids = 0
  const engine = new LocalEngine({ store, reader, now: () => (clock += 0.5), randomId: () => (++ids).toString(16).padStart(16, '0'), objectUrl: () => `blob:page-${++ids}` })
  return { engine, store, reader }
}

const upload = (ask: string, ...files: File[]) => {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.append('ask', ask)
  return form
}
const invoicePdf = () => new File([PDF], 'invoice.pdf', { type: 'application/pdf' })
const scanPng = () => new File([PNG], 'scan.png', { type: 'image/png' })

async function ended(engine: LocalEngine, jobId: string) {
  for (let i = 0; i < 200 && !engine.ended(jobId); i++) await new Promise((resolve) => setTimeout(resolve, 0))
  expect(engine.ended(jobId)).toBe(true)
}

const call = async <T,>(engine: LocalEngine, method: string, path: string, payload: unknown = null) => {
  const [pathname = '', search = ''] = path.split('?')
  const response = await route(engine, method, pathname, new URLSearchParams(search), payload)
  return { status: response.status, body: (await response.json()) as T }
}

describe('a job read in the browser', () => {
  it('runs every stage for each document and finishes with the documents, runs and decisions', async () => {
    const { engine } = setup()
    const job = await engine.create(upload('invoice number and total', invoicePdf(), scanPng()))
    expect(job).toMatchObject({ status: 'queued', profile: 'lite', ask: 'invoice number and total', inputs: ['invoice.pdf', 'scan.png'] })
    await ended(engine, job.id)

    const stored = engine.job(job.id)
    expect(stored.info).toMatchObject({ status: 'finished', progress: 1, error: null })
    expect(stored.info.counts).toMatchObject({ documents_total: 2, documents_done: 2, pages_total: 2, pages_done: 2, fraction: 1 })
    const summaries = Object.values(stored.summaries)
    expect(summaries.map((summary) => [summary.path, summary.status, summary.page_count])).toEqual([['invoice.pdf', 'ok', 1], ['scan.png', 'ok', 1]])

    const [pdfId, pngId] = summaries.map((summary) => summary.doc_id) as [string, string]
    const pdf = engine.document(job.id, pdfId)
    expect(pdf.pages[0]).toMatchObject({ index: 1, width_pt: 595.28, height_pt: 841.89, virtual: false })
    expect(pdf.elements[0]).toMatchObject({ id: 'p0001-e001', role: 'title', text: 'INVOICE' })
    // An image is taken at 96 dpi: 1240 × 1754 px is 930 × 1315.5 pt.
    expect(engine.document(job.id, pngId).pages[0]).toMatchObject({ width_pt: 930, height_pt: 1315.5 })
    expect(engine.pageImageUrl(job.id, pdfId, 1)).toMatch(/^blob:/)

    const stages = (scope: string) => stored.runs.filter((run) => run.scope === scope).map((run) => run.stage)
    expect(stages('corpus')).toEqual(['inventory', 'deliver'])
    expect(stages(`doc:${pdfId}`)).toEqual(expect.arrayContaining(['read', 'render', 'assemble']))
    expect(stages(`page:${pdfId}:1`)).toEqual(['read', 'tables'])
    const routeOf = (docId: string) => stored.decisions.find((decision) => decision.scope === `page:${docId}:1` && decision.kind === 'route')
    expect(routeOf(pdfId)).toMatchObject({ chosen: 'pdf.pdfjs', rule: 'route.read.native' })
    expect(routeOf(pngId)).toMatchObject({ chosen: 'read.tesseract', rule: 'route.read.ocr' })

    const types = engine.log.events(job.id).map((event) => event.type)
    expect(types.slice(0, 2)).toEqual(['job.created', 'job.planned'])
    expect(types.at(-1)).toBe('job.finished')
    expect(engine.log.events(job.id).map((event) => event.seq)).toEqual(types.map((_, i) => i + 1))
  })

  it('reads the values the ask names and keeps their evidence on the page', async () => {
    const { engine } = setup()
    const job = await engine.create(upload('invoice number and total', invoicePdf()))
    await ended(engine, job.id)
    const stored = engine.job(job.id)
    expect(stored.info.task?.fields.map((field) => field.name)).toEqual(expect.arrayContaining(['invoice_number', 'total_amount']))
    expect(stored.records).toHaveLength(1)
    const record = stored.records[0]!
    expect(record.fields.invoice_number?.value).toBe('2026-0042')
    // docsight keeps numbers in a record as text, the way str(Decimal) writes them.
    expect(record.fields.total_amount?.value).toBe('119.00')
    const evidence = record.fields.invoice_number?.evidence[0]
    expect(evidence?.page).toBe(1)
    expect(evidence?.element_id).toMatch(/^p0001-e\d{3}$/)
    expect(stored.info.summary.records).toBe(1)
  })

  it('keeps a document the reader cannot open in the job, as unreadable, and reads the rest', async () => {
    const { engine } = setup(new FakeReader((name) => name === 'scan.png'))
    const job = await engine.create(upload('', invoicePdf(), scanPng()))
    await ended(engine, job.id)
    const stored = engine.job(job.id)
    expect(stored.info.status).toBe('finished')
    expect(Object.values(stored.summaries).map((summary) => [summary.path, summary.status, summary.error])).toEqual([
      ['invoice.pdf', 'ok', null],
      ['scan.png', 'unreadable', 'read.failed'],
    ])
    expect(stored.runs.find((run) => run.stage === 'read' && run.status === 'failed')?.error_code).toBe('read.failed')
  })

  it('finishes a job when the browser refuses to keep page images or the job itself', async () => {
    class RefusingStore extends MemoryStore {
      override putBlob(): Promise<void> {
        return Promise.reject(new DOMException('IndexedDB transaction failed', 'UnknownError'))
      }
      override putJob(): Promise<void> {
        return Promise.reject(new DOMException('The quota has been exceeded.', 'QuotaExceededError'))
      }
    }
    const { engine } = setup(new FakeReader(), new RefusingStore())
    const job = await engine.create(upload('invoice number and total', invoicePdf()))
    await ended(engine, job.id)
    const stored = engine.job(job.id)
    expect(stored.info.status).toBe('finished')
    expect(Object.values(stored.summaries).map((summary) => summary.status)).toEqual(['ok'])
    const docId = Object.keys(stored.documents)[0]!
    expect(engine.pageImageUrl(job.id, docId, 1)).toMatch(/^blob:/)
    expect(stored.runs.find((run) => run.stage === 'render')?.message).toMatch(/did not keep 1 page image/)
    expect(engine.unsaved.has(job.id)).toBe(true)
  })

  it('cancels a running job, marking the document it was reading', async () => {
    const reader = new FakeReader()
    let release!: () => void
    reader.gate = new Promise((resolve) => (release = resolve))
    const { engine } = setup(reader)
    const job = await engine.create(upload('', invoicePdf()))
    for (let i = 0; i < 50 && reader.reads.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 0))
    engine.cancel(job.id)
    release()
    await ended(engine, job.id)
    const stored = engine.job(job.id)
    expect(stored.info.status).toBe('cancelled')
    expect(Object.values(stored.summaries).map((summary) => [summary.state, summary.error])).toEqual([['skipped', 'job.cancelled']])
    expect(engine.log.events(job.id).at(-1)?.type).toBe('job.cancelled')
    expect(() => engine.cancel(job.id)).toThrow(/already ended/)
  })

  it('marks a job that was running when the page closed as interrupted on the next visit', async () => {
    const reader = new FakeReader()
    reader.gate = new Promise(() => {})
    const first = setup(reader)
    const job = await first.engine.create(upload('', invoicePdf()))
    const again = setup(new FakeReader(), first.store)
    await again.engine.ready
    expect(again.engine.job(job.id).info).toMatchObject({ status: 'failed', error: 'job.interrupted' })
    expect(again.engine.log.events(job.id).map((event) => event.type).at(-1)).toBe('job.failed')
  })

  it('refuses a job without files, and paths of a server', async () => {
    const { engine } = setup()
    await expect(engine.create(upload('totals'))).rejects.toMatchObject({ status: 422, code: 'input.empty' })
    await expect(engine.create({ inputs: ['/srv/docs'] })).rejects.toMatchObject({ status: 422, code: 'input.paths_unavailable' })
  })

  it('takes the OCR language from the browser’s languages', () => {
    expect(ocrLanguage(['de-CH', 'en'])).toBe('deu')
    expect(ocrLanguage(['pt-BR', 'fr'])).toBe('fra')
    expect(ocrLanguage(['ja'])).toBe('eng')
  })
})

describe('the service’s REST paths, answered in the browser', () => {
  it('answers jobs, documents, runs, decisions, results and review as the service does', async () => {
    const { engine } = setup()
    const created = await call<Job>(engine, 'POST', '/v1/jobs', upload('invoice number and total', invoicePdf()))
    expect(created.status).toBe(202)
    const jobId = created.body.id
    expect((await call(engine, 'GET', `/v1/jobs/${jobId}/results`)).status).toBe(409)
    await ended(engine, jobId)

    expect((await call<{ items: Job[] }>(engine, 'GET', '/v1/jobs')).body.items.map((job) => job.id)).toEqual([jobId])
    expect((await call<{ items: Job[] }>(engine, 'GET', '/v1/jobs?status=running')).body.items).toEqual([])
    const docs = await call<{ items: Array<{ doc_id: string }> }>(engine, 'GET', `/v1/jobs/${jobId}/documents`)
    const docId = docs.body.items[0]!.doc_id
    const document = await call<Document>(engine, 'GET', `/v1/jobs/${jobId}/documents/${docId}`)
    expect(document.body.pages.map((page: ApiPage) => page.index)).toEqual([1])

    // A page shows its own runs and those of its document, as the service lists them.
    const runs = await call<{ items: StageRun[] }>(engine, 'GET', `/v1/jobs/${jobId}/runs?scope=page:${docId}:1`)
    expect(new Set(runs.body.items.map((run) => run.scope))).toEqual(new Set([`page:${docId}:1`, `doc:${docId}`]))

    const result = await call<JobResult>(engine, 'GET', `/v1/jobs/${jobId}/results`)
    expect(result.body).toMatchObject({ schema_version: 1, job_id: jobId, documents: [docId] })
    expect(result.body.records).toHaveLength(1)

    const review = await call<{ items: unknown[]; reviewed: number }>(engine, 'GET', `/v1/jobs/${jobId}/review`)
    expect(review.status).toBe(200)
    const recordId = result.body.records[0]!.record_id
    const corrected = await call<{ reviewed: number }>(engine, 'POST', `/v1/jobs/${jobId}/review`, {
      actions: [{ record_id: recordId, field: 'total_amount', action: 'correct', value: 120, reason: 'checked the paper copy' }],
    })
    expect(corrected.status).toBe(200)
    expect(corrected.body.reviewed).toBe(1)
    expect(engine.job(jobId).records[0]!.fields.total_amount).toMatchObject({ value: 120, status: 'corrected' })
    const unknown = await call(engine, 'POST', `/v1/jobs/${jobId}/review`, { actions: [{ record_id: 'nope', field: 'total_amount', action: 'accept' }] })
    expect(unknown).toMatchObject({ status: 422, body: { code: 'review.unknown_record' } })
  })

  it('answers every operation the screens may call in local mode, and only those', async () => {
    const { engine } = setup()
    const created = await call<Job>(engine, 'POST', '/v1/jobs', upload('', invoicePdf()))
    await ended(engine, created.body.id)
    const docId = Object.keys(engine.job(created.body.id).documents)[0]!
    const fill = (operation: Operation) =>
      operation
        .split(' ')[1]!
        .replace('{job_id}', created.body.id)
        .replace('{doc_id}', docId)
        .replace(/\{[a-z_0-9]+\}/g, 'x')
    for (const operation of Object.keys(served) as Operation[]) {
      const [method] = operation.split(' ') as [string]
      if (operation === 'POST /v1/jobs' || operation.endsWith('/events')) continue
      const payload = operation.endsWith('/review') ? { actions: [] } : operation === 'POST /v1/plan' ? { ask: 'totals' } : null
      const answer = await call<{ code?: string }>(engine, method, fill(operation), payload)
      const answered = answer.status !== 501 && answer.status !== 404
      expect([operation, answered || LOCAL_OPERATIONS.has(operation) === false]).toEqual([operation, true])
      if (LOCAL_OPERATIONS.has(operation)) expect([operation, answer.status < 300 || answer.status === 409]).toEqual([operation, true])
    }
    expect(operationOf('GET', `/v1/jobs/${created.body.id}/documents/${docId}`)).toBe('GET /v1/jobs/{job_id}/documents/{doc_id}')
  })

  it('says which routes need the docsight service', async () => {
    const { engine } = setup()
    expect(await call(engine, 'GET', '/v1/models')).toMatchObject({ status: 501, body: { code: 'api.not_in_browser' } })
    expect(await call(engine, 'GET', '/v1/jobs/job_nope')).toMatchObject({ status: 404, body: { code: 'job.not_found' } })
  })

  it('builds every export of a finished job in the browser', async () => {
    const { engine } = setup()
    const job = await engine.create(upload('invoice number and total', invoicePdf()))
    expect(() => exportOf(engine, job.id, 'csv')).toThrow(/not ended/)
    await ended(engine, job.id)
    const text = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer())
    const csvBytes = new Uint8Array(await exportOf(engine, job.id, 'csv').data.arrayBuffer())
    expect([...csvBytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const csv = await text(exportOf(engine, job.id, 'csv').data)
    expect(csv).toContain('2026-0042')
    expect(JSON.parse(await text(exportOf(engine, job.id, 'json').data))).toMatchObject({ job_id: job.id })
    expect(await text(exportOf(engine, job.id, 'md').data)).toContain('INVOICE')
    expect(await text(exportOf(engine, job.id, 'html').data)).toContain('Content-Security-Policy')
    const xlsx = new Uint8Array(await exportOf(engine, job.id, 'xlsx').data.arrayBuffer())
    expect([xlsx[0], xlsx[1]]).toEqual([0x50, 0x4b])
    expect(exportOf(engine, job.id, 'xlsx').name).toBe(`${job.id}.xlsx`)
  })

  it('streams a job’s events to a late subscriber from the start', async () => {
    const { engine } = setup()
    const job = await engine.create(upload('', invoicePdf()))
    await ended(engine, job.id)
    const logged = engine.log.events(job.id)
    const source = engine.log.source(`/docsight/v1/jobs/${job.id}/events?last_event_id=0`)
    const seen: string[] = []
    for (const type of new Set(logged.map((event) => event.type))) source.addEventListener(type, (event) => seen.push(event.lastEventId))
    await new Promise((resolve) => (source.onerror = () => resolve(null)))
    expect(seen).toEqual(logged.map((event) => String(event.seq)))
    expect(source.readyState).toBe(2)
  })
})
