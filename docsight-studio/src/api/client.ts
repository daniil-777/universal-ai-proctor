/**
 * A thin fetch wrapper for the docsight REST API (spec/08): base URL, JSON and multipart bodies, problem-details
 * errors with their stable `code`, and a server-sent-events helper that resumes after the last event it saw.
 * `fetch` and `EventSource` are injected, so the mock back end and the tests plug in at this one seam.
 */
import type { EventType, JobEvent, ProblemDetails } from './types'

export type Query = Record<string, string | number | boolean | null | undefined>

export interface RequestOptions {
  query?: Query
  /** Sent as JSON. */
  json?: unknown
  /** Sent as multipart/form-data. */
  form?: FormData
  signal?: AbortSignal
  headers?: Record<string, string>
}

/** A failed request. `code` is the DocsightError code when the service sent problem details. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly problem: ProblemDetails

  constructor(status: number, problem: ProblemDetails, fallback: string) {
    super(problem.detail || problem.title || fallback)
    this.name = 'ApiError'
    this.status = status
    this.code = problem.code ?? (status === 0 ? 'network_error' : `http_${status}`)
    this.problem = problem
  }
}

export interface ApiClient {
  url: (path: string, query?: Query) => string
  request: <T>(method: string, path: string, options?: RequestOptions) => Promise<T>
  get: <T>(path: string, options?: RequestOptions) => Promise<T>
  post: <T>(path: string, options?: RequestOptions) => Promise<T>
  put: <T>(path: string, options?: RequestOptions) => Promise<T>
}

export interface ClientOptions {
  /** Empty by default: the Studio is served by the API, so every request is same-origin. */
  baseUrl?: string
  fetch?: typeof fetch
}

export function buildUrl(baseUrl: string, path: string, query?: Query): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined && value !== '') params.set(key, String(value))
  }
  const search = params.toString()
  return `${baseUrl.replace(/\/$/, '')}${path}${search ? `?${search}` : ''}`
}

async function readProblem(response: Response): Promise<ProblemDetails> {
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object') {
      const problem = body as ProblemDetails & { detail?: unknown }
      // FastAPI validation errors carry a list in `detail`; keep the message readable.
      return { ...problem, detail: typeof problem.detail === 'string' ? problem.detail : undefined }
    }
  } catch {
    /* not JSON: fall through to the status text */
  }
  return { status: response.status, title: response.statusText }
}

export function createClient({ baseUrl = '', fetch: fetchImpl }: ClientOptions = {}): ApiClient {
  const url = (path: string, query?: Query) => buildUrl(baseUrl, path, query)

  async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const doFetch = fetchImpl ?? globalThis.fetch.bind(globalThis)
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers }
    let body: BodyInit | undefined
    if (options.form) body = options.form
    else if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.json)
    }
    let response: Response
    try {
      response = await doFetch(url(path, options.query), { method, headers, body, signal: options.signal })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      throw new ApiError(0, { title: 'The docsight service cannot be reached.' }, 'Network error')
    }
    if (!response.ok) throw new ApiError(response.status, await readProblem(response), `Request failed (${response.status})`)
    if (response.status === 204 || response.status === 205) return undefined as T
    const type = response.headers.get('content-type') ?? ''
    if (!type.includes('json')) {
      // A static file server answering an API path with index.html is the usual cause.
      throw new ApiError(response.status, { title: 'The reply was not JSON.', code: 'invalid_response' }, 'Invalid response')
    }
    return (await response.json()) as T
  }

  return {
    url,
    request,
    get: (path, options) => request('GET', path, options),
    post: (path, options) => request('POST', path, options),
    put: (path, options) => request('PUT', path, options),
  }
}

// ── Server-sent events ───────────────────────────────────────────────────────────────────────────────────

export const EVENT_TYPES: readonly EventType[] = [
  'job.created',
  'job.planned',
  'job.awaiting_confirmation',
  'job.finished',
  'job.failed',
  'job.cancelled',
  'stage.started',
  'stage.progress',
  'stage.finished',
  'stage.failed',
  'decision.made',
  'check.failed',
  'review.requested',
]

/** The subset of EventSource this helper uses; lets tests pass a fake. */
export interface EventSourceLike {
  readyState: number
  addEventListener: (type: string, listener: (event: MessageEvent<string>) => void) => void
  onerror: ((event: Event) => void) | null
  onopen: ((event: Event) => void) | null
  close: () => void
}
export type EventSourceFactory = (url: string) => EventSourceLike

export interface EventStreamOptions {
  /** Called for every event, in order. */
  onEvent: (event: JobEvent) => void
  onOpen?: () => void
  /** Called when the stream is down and the helper is about to reopen it. */
  onDisconnect?: () => void
  /** Resume after this sequence number (the last one a previous stream delivered). */
  lastEventId?: number
  /** Delay before reopening a stream the browser has given up on. Default 2 s. */
  retryMs?: number
  /**
   * An event after which the service ends the stream (a job's terminal event). When the connection drops right
   * after one, the stream is closed for good instead of reconnecting to a job that has ended; `onEnd` is called.
   */
  endsAfter?: (event: JobEvent) => boolean
  onEnd?: () => void
  createEventSource?: EventSourceFactory
}

const CLOSED = 2

/**
 * One event stream for one job: GET /v1/jobs/{id}/events.
 *
 * A dropped connection is resumed by the browser, which sends `Last-Event-ID` by itself. When the browser gives
 * up (the server answered with an error, readyState CLOSED), or when a stream is opened fresh after a reload,
 * no header can be set on an EventSource, so the position travels as `?last_event_id=<seq>`.
 * ASSUMED: the service accepts that query parameter as a synonym of the header.
 * Events with a `seq` at or below the last one seen are dropped, so a replay never repeats work.
 */
export function openEventStream(url: string, options: EventStreamOptions): { close: () => void; lastEventId: () => number } {
  const create: EventSourceFactory = options.createEventSource ?? ((target) => new EventSource(target))
  let last = options.lastEventId ?? 0
  let source: EventSourceLike | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let ended = false

  const connect = () => {
    if (closed) return
    const separator = url.includes('?') ? '&' : '?'
    const current = create(last > 0 ? `${url}${separator}last_event_id=${last}` : url)
    source = current
    const handle = (type: EventType) => (message: MessageEvent<string>) => {
      const seq = Number(message.lastEventId)
      if (Number.isFinite(seq) && seq > 0) {
        if (seq <= last) return
        last = seq
      }
      let data: Record<string, unknown> = {}
      try {
        const parsed: unknown = JSON.parse(message.data)
        if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>
      } catch {
        /* a payload that is not JSON still invalidates queries by its type */
      }
      const scope = typeof data.scope === 'string' ? data.scope : 'corpus'
      const jobId = typeof data.job_id === 'string' ? data.job_id : ''
      const ts = typeof data.ts === 'number' ? data.ts : Date.now() / 1000
      const event: JobEvent = { seq: Number.isFinite(seq) ? seq : last, ts, job_id: jobId, type, scope, data }
      ended = options.endsAfter?.(event) ?? false
      options.onEvent(event)
    }
    for (const type of EVENT_TYPES) current.addEventListener(type, handle(type))
    current.onopen = () => options.onOpen?.()
    current.onerror = () => {
      if (closed) return
      // The service ends the stream after a job's terminal event: done, do not reconnect.
      if (ended) {
        closed = true
        current.close()
        options.onEnd?.()
        return
      }
      // CONNECTING: the browser is already retrying and will send Last-Event-ID itself. Leave it alone.
      if (current.readyState !== CLOSED) return
      options.onDisconnect?.()
      current.close()
      timer = setTimeout(connect, options.retryMs ?? 2000)
    }
  }
  connect()

  return {
    close: () => {
      closed = true
      clearTimeout(timer)
      source?.close()
    },
    lastEventId: () => last,
  }
}

/**
 * Coalesces a burst of events into one callback per key per window (spec/09: "one refetch per query per 250 ms").
 * Keys are JSON-serialised query keys.
 */
export function createCoalescer<K>(flush: (keys: K[]) => void, windowMs = 250) {
  const pending = new Map<string, K>()
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    add(key: K) {
      pending.set(JSON.stringify(key), key)
      timer ??= setTimeout(() => {
        timer = undefined
        const keys = [...pending.values()]
        pending.clear()
        flush(keys)
      }, windowMs)
    },
    cancel() {
      clearTimeout(timer)
      timer = undefined
      pending.clear()
    },
  }
}
