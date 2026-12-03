/**
 * The mock back end: a `fetch` implementation that answers the REST paths of spec/08 from built-in sample data
 * (src/api/sample). It exists so the Studio can be built and reviewed before the service does; the screens
 * never import it. They talk to `client.ts`, and `runtime.ts` decides whether that client gets the real fetch
 * or this one.
 *
 * Append ?state=loading, ?state=error or ?state=empty to any Studio URL to see those states.
 */
import { DICTATION, jobs, MOCK_JOB_ID, PROFILES, VOICE } from './sample/catalogue'
import { buildPage, DOC_COUNT, documentOf, seedById, seeds, summaryOf } from './sample/corpus'
import { fieldCounts, records, reviewQueue, TASK } from './sample/results'
import { decisionsOf, MODEL_CALL, runsOf } from './sample/trace'
import type { JobResult, ModelCall, ModelStatus, PageOf, PlanResponse, ProblemDetails, ReviewQueue, Transcription } from './types'

export { MOCK_JOB_ID }

/** The picture of a page. In the product this is GET …/pages/{n}/image?variant=&width=. */
export function mockPageImage(docId: string, page: number, variant: 'original' | 'working'): string | null {
  const seed = seedById.get(docId)
  if (!seed || page < 1 || page > seed.pageCount) return null
  return buildPage(seed, page, true).image(variant)
}

export type MockState = 'ok' | 'loading' | 'error' | 'empty'

export interface MockOptions {
  /** Artificial delay in milliseconds, so loading states are visible. */
  latency?: number
  /** Forces every request into one state. Defaults to the `state` query parameter of the page. */
  state?: () => MockState
}

function stateFromLocation(): MockState {
  if (typeof window === 'undefined') return 'ok'
  const value = new URLSearchParams(window.location.search).get('state')
  return value === 'loading' || value === 'error' || value === 'empty' ? value : 'ok'
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' } })
const problem = (status: number, title: string, detail: string, code: string) => json({ type: 'about:blank', title, status, detail, code } satisfies ProblemDetails, status)
const page = <T>(items: T[]): PageOf<T> => ({ items, next_cursor: null })

function route(method: string, path: string, query: URLSearchParams, body: unknown, state: MockState): Response {
  const empty = state === 'empty'
  const parts = path.split('/').filter(Boolean) // ['v1', 'jobs', ...]
  if (parts[0] !== 'v1') return problem(404, 'Not found', `No such path: ${path}`, 'not_found')
  const [, resource, id, sub, subId, tail] = parts

  if (resource === 'voice') {
    if (!id && method === 'GET') return json(VOICE)
    if (id === 'transcriptions' && method === 'POST') {
      const field = body instanceof FormData ? body.get('language') : null
      const language = typeof field === 'string' ? field : 'auto'
      const reply: Transcription = { text: DICTATION[language] ?? DICTATION.auto!, language: language === 'auto' ? 'en' : language, language_probability: language === 'auto' ? 0.98 : null, duration_seconds: 4.2, seconds: 0.9, model: VOICE.model }
      return json(reply)
    }
  }
  if (resource === 'models' && id) {
    if (sub === 'pull' && method === 'POST') return json({ id, installed: true, pulling: false, progress_bytes: 0, total_bytes: 0, error: null, licence: 'MIT', size_mb: 1620 } satisfies ModelStatus, 202)
    if (!sub && method === 'GET') return json({ id, installed: true, pulling: false, progress_bytes: 1_620_000_000, total_bytes: 1_620_000_000, error: null, licence: 'MIT', size_mb: 1620 } satisfies ModelStatus)
  }
  if (resource === 'profiles' && method === 'GET') return json(PROFILES)
  if (resource === 'plan' && method === 'POST') {
    const request = (body ?? {}) as { ask?: string | null; inputs?: string[] }
    const reply: PlanResponse = {
      task: request.ask ? { ...TASK, intent: request.ask } : { ...TASK, intent: '', task: 'convert', fields: [], questions: [], record_checks: [] },
      manifest: { files: DOC_COUNT, pages: null, bytes: 48_300_000, by_media_type: { 'application/pdf': 201, 'image/jpeg': 47 }, duplicates: 3, unsupported: 0 },
      estimate: { seconds: 740, cost: null, currency: null, max_level: 3, remote: false },
    }
    return json(reply)
  }
  if (resource !== 'jobs') return problem(404, 'Not found', `No such path: ${path}`, 'not_found')

  if (!id) return json(page(empty ? [] : jobs()))
  const job = jobs().find((item) => item.id === id)
  if (!job) return problem(404, 'Unknown job', `There is no job ${id}.`, 'job_not_found')
  const hasData = job.id === MOCK_JOB_ID && !empty
  if (!sub) return json(job)

  if (sub === 'documents') {
    if (!subId) {
      let list = hasData ? seeds.map(summaryOf) : []
      const status = query.get('status')
      if (status) list = list.filter((item) => item.status === status)
      return json(page(list))
    }
    const seed = hasData ? seedById.get(subId) : undefined
    if (!seed) return problem(404, 'Unknown document', `There is no document ${subId} in this job.`, 'document_not_found')
    if (!tail) return json(documentOf(seed, query.get('page') ? Number(query.get('page')) : null))
  }
  if (sub === 'runs') {
    if (subId && tail === 'model-call') {
      return subId.endsWith('read3') ? json({ ...MODEL_CALL, stage_run_id: subId } satisfies ModelCall) : problem(404, 'No model call', 'This stage run did not call a model.', 'model_call_not_found')
    }
    const scope = query.get('scope') ?? ''
    const [kind, docId, pageIndex] = scope.split(':')
    const seed = hasData && kind === 'page' && docId ? seedById.get(docId) : undefined
    return json(page(seed ? runsOf(seed, Number(pageIndex)) : []))
  }
  if (sub === 'decisions') {
    const [kind, docId, pageIndex] = (query.get('scope') ?? '').split(':')
    const seed = hasData && kind === 'page' && docId ? seedById.get(docId) : undefined
    return json(page(seed ? decisionsOf(seed, Number(pageIndex)) : []))
  }
  if (sub === 'results') {
    const all = hasData ? records() : []
    const status = query.get('status')
    const result: JobResult = {
      schema_version: 1,
      job_id: job.id,
      task: TASK,
      records: status ? all.filter((record) => Object.values(record.fields).some((value) => value.status === status)) : all,
      answers: [],
      documents: hasData ? seeds.map((seed) => seed.docId) : [],
      summary: { fields: hasData ? fieldCounts() : {}, seconds: job.summary.seconds },
    }
    return json(result)
  }
  if (sub === 'review') {
    if (method === 'POST') return new Response(null, { status: 204 })
    return json(hasData ? reviewQueue() : ({ items: [], done: 0, total: 0, reason_codes: [] } satisfies ReviewQueue))
  }
  return problem(404, 'Not found', `No such path: ${path}`, 'not_found')
}

/** A drop-in for `fetch` that serves the sample data. */
export function createMockFetch({ latency = 180, state = stateFromLocation }: MockOptions = {}): typeof fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      // Requests are same-origin and relative; drop an origin if one is present and split path from query.
      const raw = (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).replace(/^[a-z]+:\/\/[^/]+/i, '')
      const [pathname = '', search = ''] = raw.split('?')
      const url = { pathname, searchParams: new URLSearchParams(search) }
      const method = (init?.method ?? 'GET').toUpperCase()
      const signal = init?.signal
      const current = state()
      const abort = () => reject(new DOMException('The request was aborted.', 'AbortError'))
      if (signal?.aborted) return abort()
      signal?.addEventListener('abort', abort, { once: true })
      // Voice keeps working in every forced state, so the request field can always be tried.
      const forced = url.pathname.startsWith('/v1/voice') || url.pathname.startsWith('/v1/profiles') ? 'ok' : current
      if (forced === 'loading') return // never settles: the screen stays in its loading state
      let body: unknown = init?.body
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body)
        } catch {
          /* keep the raw text */
        }
      }
      setTimeout(() => {
        if (signal?.aborted) return
        if (forced === 'error') resolve(problem(503, 'Service unavailable', 'The docsight service did not answer. Check that it is running, then try again.', 'service_unavailable'))
        else resolve(route(method, url.pathname, url.searchParams, body, forced))
      }, latency)
    })
}
