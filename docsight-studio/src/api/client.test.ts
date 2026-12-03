import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError, buildUrl, createClient, createCoalescer, EVENT_TYPES, openEventStream, type EventSourceLike } from './client'
import type { JobEvent } from './types'

const jsonResponse = (body: unknown, status = 200, type = 'application/json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } })

describe('buildUrl', () => {
  it('joins base, path and the query, skipping empty values', () => {
    expect(buildUrl('', '/v1/jobs', { status: 'flagged', page: 3, empty: '', none: null, missing: undefined })).toBe('/v1/jobs?status=flagged&page=3')
    expect(buildUrl('/api/', '/v1/jobs')).toBe('/api/v1/jobs')
    expect(buildUrl('', '/v1/jobs', { scope: 'page:ab12:3' })).toBe('/v1/jobs?scope=page%3Aab12%3A3')
  })
})

describe('createClient', () => {
  it('sends JSON and parses the reply', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ id: 'job_1' }, 202))
    const client = createClient({ fetch: fetchMock })
    await expect(client.post('/v1/jobs', { json: { inputs: ['a.pdf'] } })).resolves.toEqual({ id: 'job_1' })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/v1/jobs')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe('{"inputs":["a.pdf"]}')
    expect(init?.headers).toMatchObject({ Accept: 'application/json', 'Content-Type': 'application/json' })
  })

  it('sends a form as multipart, leaving the content type to the browser', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }))
    const form = new FormData()
    form.append('language', 'de')
    await createClient({ fetch: fetchMock }).post('/v1/voice/transcriptions', { form })
    const init = fetchMock.mock.calls[0]![1]
    expect(init?.body).toBe(form)
    expect(init?.headers).not.toHaveProperty('Content-Type')
  })

  it('turns problem details into an ApiError that carries the stable code', async () => {
    const problem = { type: 'about:blank', title: 'Unknown job', status: 404, detail: 'There is no job job_9.', code: 'job_not_found' }
    const client = createClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(problem, 404, 'application/problem+json')) })
    const error = await client.get('/v1/jobs/job_9').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 404, code: 'job_not_found', message: 'There is no job job_9.' })
  })

  it('falls back to the title when detail is a validation list, and to the status when the body is not JSON', async () => {
    const validation = { title: 'Unprocessable', detail: [{ loc: ['body', 'inputs'], msg: 'Field required' }] }
    const first = await createClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(validation, 422)) })
      .get('/v1/plan')
      .catch((caught: unknown) => caught)
    expect(first).toMatchObject({ status: 422, code: 'http_422', message: 'Unprocessable' })

    const html = new Response('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway', headers: { 'content-type': 'text/html' } })
    const second = await createClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(html) })
      .get('/v1/jobs')
      .catch((caught: unknown) => caught)
    expect(second).toMatchObject({ status: 502, code: 'http_502', message: 'Bad Gateway' })
  })

  it('reports an unreachable service as network_error and lets an abort through untouched', async () => {
    const down = await createClient({ fetch: vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')) })
      .get('/v1/jobs')
      .catch((caught: unknown) => caught)
    expect(down).toMatchObject({ status: 0, code: 'network_error' })

    const abort = new DOMException('aborted', 'AbortError')
    const aborted = await createClient({ fetch: vi.fn<typeof fetch>().mockRejectedValue(abort) })
      .get('/v1/jobs')
      .catch((caught: unknown) => caught)
    expect(aborted).toBe(abort)
  })

  it('rejects a successful reply that is not JSON, such as index.html served for an API path', async () => {
    const page = new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })
    const error = await createClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(page) })
      .get('/v1/jobs')
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'invalid_response' })
  })

  it('returns nothing for 204', async () => {
    const client = createClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 })) })
    await expect(client.post('/v1/jobs/j/review', { json: {} })).resolves.toBeUndefined()
  })
})

class FakeEventSource implements EventSourceLike {
  static instances: FakeEventSource[] = []
  readyState = 0
  onerror: ((event: Event) => void) | null = null
  onopen: ((event: Event) => void) | null = null
  closed = false
  private readonly listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>()

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  close(): void {
    this.closed = true
    this.readyState = 2
  }
  emit(type: string, id: number, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ lastEventId: String(id), data: JSON.stringify(data) } as MessageEvent<string>)
  }
  fail(readyState: number): void {
    this.readyState = readyState
    this.onerror?.(new Event('error'))
  }
  get types(): string[] {
    return [...this.listeners.keys()]
  }
}

describe('openEventStream', () => {
  beforeEach(() => {
    FakeEventSource.instances = []
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  const open = (lastEventId?: number) => {
    const events: JobEvent[] = []
    const stream = openEventStream('/v1/jobs/job_1/events', {
      onEvent: (event) => events.push(event),
      lastEventId,
      retryMs: 2000,
      createEventSource: (url) => new FakeEventSource(url),
    })
    return { events, stream }
  }

  it('listens for every event type and delivers events in order with their sequence number', () => {
    const { events } = open()
    const source = FakeEventSource.instances[0]!
    expect(source.url).toBe('/v1/jobs/job_1/events')
    expect(source.types.sort()).toEqual([...EVENT_TYPES].sort())
    source.emit('stage.started', 1, { run: 'sr_1', scope: 'page:ab:1' })
    source.emit('stage.finished', 2, { run: 'sr_1', scope: 'page:ab:1', status: 'ok' })
    expect(events.map((event) => [event.seq, event.type, event.scope])).toEqual([
      [1, 'stage.started', 'page:ab:1'],
      [2, 'stage.finished', 'page:ab:1'],
    ])
    expect(events[1]!.data).toMatchObject({ status: 'ok' })
  })

  it('drops events it has already seen, so a replay never repeats work', () => {
    const { events, stream } = open()
    const source = FakeEventSource.instances[0]!
    source.emit('job.created', 1, {})
    source.emit('job.created', 1, {})
    source.emit('job.planned', 2, {})
    expect(events.map((event) => event.seq)).toEqual([1, 2])
    expect(stream.lastEventId()).toBe(2)
  })

  it('leaves the browser alone while it is reconnecting by itself', () => {
    open()
    const source = FakeEventSource.instances[0]!
    source.fail(0)
    vi.advanceTimersByTime(10_000)
    expect(source.closed).toBe(false)
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it('reopens a stream the browser gave up on, resuming after the last event', () => {
    const { events } = open()
    const first = FakeEventSource.instances[0]!
    first.emit('stage.started', 7, {})
    first.fail(2)
    expect(first.closed).toBe(true)
    vi.advanceTimersByTime(1999)
    expect(FakeEventSource.instances).toHaveLength(1)
    vi.advanceTimersByTime(1)
    const second = FakeEventSource.instances[1]!
    expect(second.url).toBe('/v1/jobs/job_1/events?last_event_id=7')
    second.emit('stage.started', 7, {})
    second.emit('stage.finished', 8, {})
    expect(events.map((event) => event.seq)).toEqual([7, 8])
  })

  it('starts after a given event when a job is reopened', () => {
    open(41)
    expect(FakeEventSource.instances[0]!.url).toBe('/v1/jobs/job_1/events?last_event_id=41')
  })

  it('closes for good when the service ends the stream after a terminal event, instead of reconnecting', () => {
    const events: JobEvent[] = []
    let ended = 0
    openEventStream('/v1/jobs/job_1/events', {
      onEvent: (event) => events.push(event),
      endsAfter: (event) => event.type === 'job.finished',
      onEnd: () => (ended += 1),
      createEventSource: (url) => new FakeEventSource(url),
    })
    const source = FakeEventSource.instances[0]!
    source.emit('stage.finished', 1, {})
    source.emit('job.finished', 2, {})
    source.fail(0) // the server closed the response: the browser would reconnect by itself
    vi.advanceTimersByTime(10_000)
    expect(source.closed).toBe(true)
    expect(ended).toBe(1)
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(events.map((event) => event.type)).toEqual(['stage.finished', 'job.finished'])
  })

  it('keeps following a job that was resumed after a terminal event', () => {
    openEventStream('/v1/jobs/job_1/events', {
      onEvent: () => undefined,
      endsAfter: (event) => event.type === 'job.finished',
      createEventSource: (url) => new FakeEventSource(url),
    })
    const source = FakeEventSource.instances[0]!
    source.emit('job.finished', 1, {})
    source.emit('stage.started', 2, {}) // a resume follows: the stream goes on
    source.fail(0)
    expect(source.closed).toBe(false)
  })

  it('stops for good when closed', () => {
    const { stream } = open()
    const source = FakeEventSource.instances[0]!
    source.fail(2)
    stream.close()
    vi.advanceTimersByTime(10_000)
    expect(FakeEventSource.instances).toHaveLength(1)
  })
})

describe('createCoalescer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('turns a burst into one flush per key per window', () => {
    const flush = vi.fn()
    const coalescer = createCoalescer<readonly unknown[]>(flush, 250)
    coalescer.add(['job', 'j1', 'runs'])
    coalescer.add(['job', 'j1', 'runs'])
    coalescer.add(['job', 'j1', 'documents'])
    expect(flush).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(flush).toHaveBeenCalledTimes(1)
    expect(flush.mock.calls[0]![0]).toEqual([
      ['job', 'j1', 'runs'],
      ['job', 'j1', 'documents'],
    ])
    coalescer.add(['job', 'j1', 'runs'])
    vi.advanceTimersByTime(250)
    expect(flush).toHaveBeenCalledTimes(2)
  })

  it('flushes nothing after cancel', () => {
    const flush = vi.fn()
    const coalescer = createCoalescer<string>(flush, 250)
    coalescer.add('a')
    coalescer.cancel()
    vi.advanceTimersByTime(1000)
    expect(flush).not.toHaveBeenCalled()
  })
})
