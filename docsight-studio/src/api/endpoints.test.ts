import { describe, expect, it } from 'vitest'

import { createClient } from './client'
import { createApi, route } from './endpoints'
import { served } from './generated'

describe('route', () => {
  it('fills the parameters of a path of the contract, encoded', () => {
    expect(route('/v1/jobs/{job_id}/documents/{doc_id}', { job_id: 'job_1', doc_id: 'a/b' })).toBe('/v1/jobs/job_1/documents/a%2Fb')
    expect(route('/v1/jobs')).toBe('/v1/jobs')
  })

  it('refuses a missing parameter', () => {
    expect(() => route('/v1/jobs/{job_id}', {})).toThrow(/job_id/)
  })
})

describe('the generated contract', () => {
  it('knows which routes the service serves and which answer 501 for now', () => {
    expect(served['GET /v1/jobs/{job_id}/documents']).toBe(true)
    expect(served['GET /v1/jobs/{job_id}/runs']).toBe(true)
    expect(served['GET /v1/jobs/{job_id}/decisions']).toBe(true)
    expect(served['GET /v1/jobs/{job_id}/events']).toBe(true)
    expect(served['POST /v1/jobs']).toBe(true)
    expect(typeof served['GET /v1/jobs/{job_id}/review']).toBe('boolean')
  })
})

describe('createApi', () => {
  it('follows next_cursor until a list is complete, asking for the largest page', async () => {
    const urls: string[] = []
    const pages: Record<string, unknown> = {
      '': { items: [{ id: 'sr_1' }, { id: 'sr_2' }], next_cursor: 'sr_2' },
      sr_2: { items: [{ id: 'sr_3' }], next_cursor: null },
    }
    const fetchMock: typeof fetch = (input) => {
      const text = typeof input === 'string' ? input : ''
      urls.push(text)
      const body = pages[new URLSearchParams(text.split('?')[1] ?? '').get('cursor') ?? '']
      return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }))
    }
    const api = createApi(createClient({ fetch: fetchMock }))
    const runs = await api.runs.list('job_1', 'page:doc:1')
    expect(runs.items.map((run) => run.id)).toEqual(['sr_1', 'sr_2', 'sr_3'])
    expect(urls).toEqual(['/v1/jobs/job_1/runs?scope=page%3Adoc%3A1&limit=500', '/v1/jobs/job_1/runs?scope=page%3Adoc%3A1&limit=500&cursor=sr_2'])
  })

  it('asks for a page image at the shown width, rounded, never below the 16 pixels the API accepts', () => {
    const api = createApi(createClient())
    expect(api.documents.pageImageUrl('job_1', 'doc', 2, 'working', 640.4)).toBe('/v1/jobs/job_1/documents/doc/pages/2/image?variant=working&width=640')
    expect(api.documents.pageImageUrl('job_1', 'doc', 1, 'original', 3)).toBe('/v1/jobs/job_1/documents/doc/pages/1/image?variant=original&width=16')
  })

  it('starts a job from files as multipart and from server paths as JSON, with an idempotency key', async () => {
    const seen: Array<{ type: string | null; key: string | null; body: unknown }> = []
    const fetchMock: typeof fetch = (_input, init) => {
      const headers = new Headers(init?.headers)
      seen.push({ type: headers.get('content-type'), key: headers.get('idempotency-key'), body: init?.body })
      return Promise.resolve(new Response(JSON.stringify({ id: 'job_1' }), { status: 202, headers: { 'content-type': 'application/json' } }))
    }
    const api = createApi(createClient({ fetch: fetchMock }))
    const form = new FormData()
    form.append('files', new File(['%PDF'], 'a.pdf'))
    await api.jobs.create(form, 'key-1')
    await api.jobs.create({ inputs: ['/data/inbox'], profile: 'lite' })
    expect(seen[0]).toMatchObject({ type: null, key: 'key-1' })
    expect(seen[0]!.body).toBe(form)
    expect(seen[1]).toMatchObject({ type: 'application/json', key: null })
    expect(JSON.parse(String(seen[1]!.body))).toEqual({ inputs: ['/data/inbox'], profile: 'lite' })
  })
})

describe('review', () => {
  it('shows the service queue with the field spec, the path and a reason, and sends decisions back as actions', async () => {
    const { reviewFromApi, reviewToApi } = await import('./endpoints')
    const bbox = { x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.2 }
    const queue = reviewFromApi(
      {
        job_id: 'job_1',
        reviewed: 1,
        items: [
          {
            record_id: 'r1',
            doc_id: 'd1',
            field: 'total',
            value: '12.50',
            raw: '12,50',
            status: 'flagged',
            confidence: 0.6,
            evidence: [{ doc_id: 'd1', page: 1, element_id: 'p0001-e001', cell: null, quote: '12,50', bbox, match: 1 }],
            checks: [{ check: 'sum', status: 'fail', message: 'Lines do not add up.', data: {} }],
          },
        ],
      },
      [{ name: 'total', description: 'Total', type: 'number', unit: 'EUR', required: true, critical: true, hints: [], checks: [] }],
      new Map([['d1', '/in/a.pdf']]),
    )
    expect(queue).toMatchObject({ done: 1, total: 2 })
    expect(queue.items[0]).toMatchObject({ record_id: 'r1', doc_path: '/in/a.pdf', reason: 'Lines do not add up.', field: { unit: 'EUR' }, value: { raw: '12,50', status: 'flagged' } })
    const id = queue.items[0]!.id
    expect(reviewToApi({ decisions: [{ id, action: 'correct', value: 12.5, evidence: { page: 1, bbox }, reason_code: 'misread' }] })).toEqual({
      actions: [{ record_id: 'r1', field: 'total', action: 'correct', value: 12.5, page: 1, bbox, reason: 'misread', reviewer: 'studio' }],
    })
  })
})
