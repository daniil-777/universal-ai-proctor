import { describe, expect, it } from 'vitest'

import { ApiError, createClient } from './client'
import { createApi } from './endpoints'
import { createMockFetch, MOCK_JOB_ID, mockPageImage, type MockState } from './mock'
import { STAGE_IDS, type BBox, type Transcription, type VoiceStatus } from './types'

const make = (state: MockState = 'ok') => createApi(createClient({ fetch: createMockFetch({ latency: 0, state: () => state }) }))
const api = make()

const valid = (box: BBox) => box.x0 >= 0 && box.y0 >= 0 && box.x1 <= 1 && box.y1 <= 1 && box.x0 <= box.x1 && box.y0 <= box.y1
const inside = (inner: BBox, outer: BBox, slack = 0.002) => inner.x0 >= outer.x0 - slack && inner.y0 >= outer.y0 - slack && inner.x1 <= outer.x1 + slack && inner.y1 <= outer.y1 + slack

describe('mock back end: shapes the screens rely on', () => {
  it('lists jobs, newest sample first, with a summary that agrees with the results', async () => {
    const jobs = (await api.jobs.list()).items
    const results = await api.results.get(MOCK_JOB_ID)
    expect(jobs[0]).toMatchObject({ id: MOCK_JOB_ID, name: 'inbox-0412', status: 'finished', progress: 1 })
    expect(jobs[0]!.summary.records).toBe(results.records.length)
    const flagged = results.records.flatMap((record) => Object.values(record.fields)).filter((value) => value.status === 'flagged' || value.status === 'rejected').length
    expect(jobs[0]!.summary.review_open).toBe(flagged)
    await expect(api.jobs.get('job_missing')).rejects.toMatchObject({ status: 404, code: 'job_not_found' })
  })

  it('lists every document with a status per page', async () => {
    const documents = (await api.documents.list(MOCK_JOB_ID)).items
    expect(documents).toHaveLength(248)
    for (const document of documents) expect(document.pages).toHaveLength(document.page_count)
    expect(documents[0]).toMatchObject({ path: 'inbox/invoice_07.pdf', page_count: 3, status: 'flagged' })
    const flagged = (await api.documents.list(MOCK_JOB_ID, 'flagged')).items
    expect(flagged.length).toBeGreaterThan(0)
    expect(flagged.every((document) => document.status === 'flagged')).toBe(true)
  })

  it('serves one page of a document with valid, page-normalised geometry', async () => {
    const [first] = (await api.documents.list(MOCK_JOB_ID)).items
    const document = await api.documents.get(MOCK_JOB_ID, first!.doc_id, 1)
    expect(document.pages).toHaveLength(3)
    expect(document.elements.length).toBeGreaterThan(10)
    for (const element of document.elements) {
      expect(element.page).toBe(1)
      expect(valid(element.bbox), element.id).toBe(true)
      expect(element.id).toMatch(/^p0001-e\d{3}$/)
      if (element.kind === 'text') for (const token of element.tokens) expect(inside(token.bbox, element.bbox), `${element.id} ${token.text}`).toBe(true)
      if (element.kind === 'table') {
        expect(element.cells).toHaveLength(element.n_rows * element.n_cols)
        for (const cell of element.cells) expect(inside(cell.bbox!, element.bbox)).toBe(true)
      }
    }
    await expect(api.documents.get(MOCK_JOB_ID, 'nope')).rejects.toMatchObject({ code: 'document_not_found' })
  })

  it('never serves a value without evidence, and every evidence box lies inside its element', async () => {
    const results = await api.results.get(MOCK_JOB_ID)
    expect(results.records.length).toBeGreaterThan(150)
    expect(results.task.fields.map((field) => field.name)).toEqual(['invoice_number', 'invoice_date', 'supplier', 'vat_number', 'net', 'vat', 'total'])
    const statuses = new Set<string>()
    for (const record of results.records) {
      expect(Object.keys(record.fields)).toHaveLength(7)
      for (const [name, value] of Object.entries(record.fields)) {
        statuses.add(value.status)
        if (value.value !== null && value.status !== 'corrected') expect(value.evidence.length, `${record.record_id}.${name}`).toBeGreaterThan(0)
        if (value.status === 'missing') expect(value.value).toBeNull()
        for (const evidence of value.evidence) expect(valid(evidence.bbox)).toBe(true)
      }
    }
    expect([...statuses].sort()).toEqual(['corrected', 'flagged', 'missing', 'ok', 'rejected'])

    const record = results.records[0]!
    const document = await api.documents.get(MOCK_JOB_ID, record.doc_ids[0]!, 1)
    for (const value of Object.values(record.fields)) {
      for (const evidence of value.evidence) {
        const element = document.elements.find((item) => item.id === evidence.element_id)
        expect(element, evidence.element_id).toBeDefined()
        expect(inside(evidence.bbox, element!.bbox)).toBe(true)
      }
    }
  })

  it('orders the review queue worst first and only queues what needs a person', async () => {
    const queue = await api.review.get(MOCK_JOB_ID)
    expect(queue.items.length).toBeGreaterThan(5)
    expect(queue.total).toBe(queue.items.length + queue.done)
    const scores = queue.items.map((item) => item.value.confidence ?? 0)
    expect(scores).toEqual([...scores].sort((a, b) => a - b))
    for (const item of queue.items) {
      expect(['flagged', 'rejected']).toContain(item.value.status)
      expect(item.id).toBe(`field:${item.record_id}:${item.field.name}`)
      expect(item.reason).not.toBe('')
    }
    await expect(api.review.submit(MOCK_JOB_ID, { decisions: [{ id: queue.items[0]!.id, action: 'accept' }] })).resolves.toBeUndefined()
  })

  it('serves stage runs with the stage ids of spec/03, and the model call of an escalated read', async () => {
    const documents = (await api.documents.list(MOCK_JOB_ID)).items
    const scan = documents.find((document) => document.media_type === 'image/jpeg')!
    const runs = (await api.runs.list(MOCK_JOB_ID, `page:${scan.doc_id}:1`)).items
    for (const run of runs) expect(STAGE_IDS).toContain(run.stage)
    const escalated = runs.find((run) => run.stage === 'read' && run.metrics.level === 3)
    expect(escalated).toBeDefined()
    const call = await api.runs.modelCall(MOCK_JOB_ID, escalated!.id)
    expect(call.prompt).toContain('Return exactly the text you see')
    await expect(api.runs.modelCall(MOCK_JOB_ID, runs[0]!.id)).rejects.toMatchObject({ status: 404 })
    const decisions = (await api.decisions.list(MOCK_JOB_ID, `page:${scan.doc_id}:1`)).items
    expect(decisions.map((decision) => decision.rule)).toContain('route.read.low_confidence')
  })

  it('answers the voice and model endpoints with the settled shapes', async () => {
    const fetchMock = createMockFetch({ latency: 0, state: () => 'ok' })
    const status = (await (await fetchMock('/v1/voice')).json()) as VoiceStatus
    expect(Object.keys(status).sort()).toEqual(['available', 'hint', 'languages', 'model', 'model_installed', 'model_size_mb', 'reason'])
    const form = new FormData()
    form.append('file', new Blob(['x'], { type: 'audio/webm' }), 'dictation.webm')
    form.append('language', 'de')
    const reply = (await (await fetchMock('/v1/voice/transcriptions', { method: 'POST', body: form })).json()) as Transcription
    expect(Object.keys(reply).sort()).toEqual(['duration_seconds', 'language', 'language_probability', 'model', 'seconds', 'text'])
    expect(reply.language).toBe('de')
    const model = (await (await fetchMock('/v1/models/whisper-large-v3-turbo')).json()) as Record<string, unknown>
    expect(Object.keys(model).sort()).toEqual(['error', 'id', 'installed', 'licence', 'progress_bytes', 'pulling', 'size_mb', 'total_bytes'])
    expect((await fetchMock('/v1/models/whisper-large-v3-turbo/pull', { method: 'POST' })).status).toBe(202)
  })

  it('answers unknown paths with problem details', async () => {
    const response = await createMockFetch({ latency: 0, state: () => 'ok' })('/v1/nothing')
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({ status: 404, code: 'not_found' })
  })

})

describe('mock back end: forced states', () => {
  it('error: every data request fails with problem details', async () => {
    const error = await make('error')
      .results.get(MOCK_JOB_ID)
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 503, code: 'service_unavailable' })
  })

  it('empty: lists are empty, nothing fails', async () => {
    const empty = make('empty')
    expect((await empty.jobs.list()).items).toEqual([])
    expect((await empty.documents.list(MOCK_JOB_ID)).items).toEqual([])
    expect((await empty.results.get(MOCK_JOB_ID)).records).toEqual([])
    expect((await empty.review.get(MOCK_JOB_ID)).items).toEqual([])
  })

  it('loading: a request stays pending until it is aborted', async () => {
    const controller = new AbortController()
    const pending = make('loading').jobs.list(controller.signal)
    let settled = false
    void pending.then(
      () => (settled = true),
      () => (settled = true),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('voice keeps answering in every state, so the request field can always be tried', async () => {
    const response = await createMockFetch({ latency: 0, state: () => 'error' })('/v1/voice')
    expect(response.status).toBe(200)
  })
})

describe('page images', () => {
  it('are SVG data URLs: no request, no binary asset', async () => {
    const [first, second] = (await api.documents.list(MOCK_JOB_ID)).items
    const working = mockPageImage(first!.doc_id, 1, 'working')
    expect(working).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
    expect(decodeURIComponent(working!)).toContain('Alpenglow')
    // A digital page has one rendering; a scan has an original that differs from its working image.
    expect(mockPageImage(first!.doc_id, 1, 'original')).toBe(working)
    expect(mockPageImage(second!.doc_id, 1, 'original')).not.toBe(mockPageImage(second!.doc_id, 1, 'working'))
    expect(mockPageImage(first!.doc_id, 9, 'working')).toBeNull()
    expect(mockPageImage('0'.repeat(16), 1, 'working')).toBeNull()
  })
})
