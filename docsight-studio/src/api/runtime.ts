/**
 * The one place that decides where data comes from.
 *
 *   live (default)   the docsight service on the Studio's own origin: `docsight serve` serves the built Studio at /
 *                    and the API under /v1, so every request is same-origin and carries the session cookie
 *   local            no service at all: the documents are read in this browser by the engine of src/local, which
 *                    answers the same REST paths. The static build for GitHub Pages (VITE_DOCSIGHT_API=local)
 *   mock             the built-in sample data of mock.ts, no network at all: the design gallery (/design), the unit
 *                    tests, and a build made with VITE_DOCSIGHT_API=mock (the offline end-to-end tests)
 *
 * Auth needs nothing here. A service with a token sets an HttpOnly cookie when the browser opens the address with
 * the one-time code that `docsight serve --open` prints (GET /?code=… answers 303 to /), and a same-origin fetch,
 * EventSource or <img> sends that cookie by itself. The token never appears in a URL the Studio builds.
 */
import { BASE_PATH, signInTarget, withoutBase } from './base'
import { createClient, type EventSourceFactory, type EventSourceLike } from './client'
import { createApi, type Api, type PageVariant } from './endpoints'
import { served, type Operation } from './generated'
import type { ExportFormat } from './types'

export type ApiMode = 'mock' | 'live' | 'local'

function chooseMode(): ApiMode {
  const forced: unknown = (import.meta.env as Record<string, unknown>).VITE_DOCSIGHT_API
  if (forced === 'mock' || forced === 'live') return forced
  if ((import.meta.env as Record<string, unknown>).MODE === 'test') return 'mock'
  // The design gallery shows every component on the sample data, whatever the service or the browser holds.
  if (typeof window !== 'undefined' && withoutBase(window.location.pathname).startsWith('/design')) return 'mock'
  if (forced === 'local') return 'local'
  return 'live'
}

export const API_MODE: ApiMode = chooseMode()

/** Whether jobs really run, on the service or in this browser. The sample data only shows what a job looks like. */
export const RUNS_JOBS = API_MODE !== 'mock'

/** What src/local offers this file, written out so that nothing of it is imported statically. */
export interface LocalBackend {
  fetch: typeof fetch
  /** The object URL of a page image the engine has drawn, or null while it has not. */
  pageImageUrl: (jobId: string, docId: string, page: number, variant: PageVariant) => string | null
  /** An EventSource stand-in that delivers a job's events from the engine. */
  eventSource: EventSourceFactory
  /** Builds the export in the browser and saves it as a file. */
  download: (jobId: string, format: ExportFormat) => Promise<void>
}

/**
 * The operations the browser engine (src/local) answers. Kept here, not in the engine's chunk, so that the screens
 * can decide what to show before the engine has loaded. src/local/backend.test.ts checks that the two agree.
 */
export const LOCAL_OPERATIONS: ReadonlySet<Operation> = new Set<Operation>([
  'GET /version',
  'GET /v1/jobs',
  'POST /v1/jobs',
  'GET /v1/jobs/{job_id}',
  'POST /v1/jobs/{job_id}/cancel',
  'GET /v1/jobs/{job_id}/manifest',
  'GET /v1/jobs/{job_id}/events',
  'GET /v1/jobs/{job_id}/documents',
  'GET /v1/jobs/{job_id}/documents/{doc_id}',
  'GET /v1/jobs/{job_id}/runs',
  'GET /v1/jobs/{job_id}/decisions',
  'GET /v1/jobs/{job_id}/results',
  'GET /v1/jobs/{job_id}/review',
  'POST /v1/jobs/{job_id}/review',
  'GET /v1/stages',
  'GET /v1/engines',
  'GET /v1/profiles',
  'POST /v1/plan',
])

/**
 * Whether an operation can be called: the generated contract says which routes of the service still answer only
 * 501 ("arrives in milestone N"), and the browser engine answers the subset above. The sample data serves everything.
 */
export function isServed(operation: Operation): boolean {
  if (API_MODE === 'mock') return true
  if (API_MODE === 'local') return LOCAL_OPERATIONS.has(operation)
  return served[operation]
}

/** The part of the mock module this file uses, written out so that nothing of it is imported statically. */
interface MockModule {
  createMockFetch: () => typeof fetch
  mockPageImage: (docId: string, page: number, variant: 'original' | 'working') => string | null
}
let mock: MockModule | null = null
let mockFetch: typeof fetch | null = null
let mockLoading: Promise<void> | null = null

/** The sample data is its own chunk, fetched only in mock mode: the live Studio never downloads it. */
function loadMock(): Promise<void> {
  mockLoading ??= import('./mock').then((module: MockModule) => {
    mock = module
    mockFetch = module.createMockFetch()
  })
  return mockLoading
}

let local: LocalBackend | null = null
let localLoading: Promise<LocalBackend> | null = null

/** The browser engine is its own chunk as well, fetched only in local mode. */
function loadLocal(): Promise<LocalBackend> {
  localLoading ??= import('../local').then((module: { createLocalBackend: () => LocalBackend }) => {
    local = module.createLocalBackend()
    return local
  })
  return localLoading
}

/**
 * In hosted mode the service answers 401 `api.signin_required` to a browser without a signed-in account, naming the
 * host application's sign-in page; the Studio goes there. Any other 401 is left to the screen that asked.
 */
async function signInWhenAsked(response: Response): Promise<void> {
  if (response.status !== 401 || typeof window === 'undefined') return
  const target = signInTarget(await response.clone().json().catch(() => null), window.location.href)
  if (target) window.location.assign(target)
}

/** The fetch every request goes through, including the voice hook's. Same-origin, so the session cookie goes along. */
export const apiFetch: typeof fetch =
  API_MODE === 'mock'
    ? async (input, init) => {
        await loadMock()
        return mockFetch!(input, init)
      }
    : API_MODE === 'local'
      ? async (input, init) => (await loadLocal()).fetch(input, init)
      : async (input, init) => {
          const response = await globalThis.fetch(input, { credentials: 'same-origin', ...init })
          await signInWhenAsked(response)
          return response
        }

/**
 * An EventSource stand-in that attaches to the engine's once its chunk has loaded. The engine replays a job's events
 * after the last one seen, so nothing is lost while it loads.
 */
function deferredEventSource(url: string): EventSourceLike {
  const waiting = loadLocal().then((backend) => backend.eventSource(url))
  const listeners: Array<[string, (event: MessageEvent<string>) => void]> = []
  let closed = false
  const proxy: EventSourceLike = {
    readyState: 0,
    onerror: null,
    onopen: null,
    addEventListener: (type, listener) => void listeners.push([type, listener]),
    close: () => {
      closed = true
      proxy.readyState = 2
      void waiting.then((source) => source.close())
    },
  }
  void waiting.then((source) => {
    if (closed) return source.close()
    for (const [type, listener] of listeners) source.addEventListener(type, listener)
    source.onopen = (event) => {
      proxy.readyState = source.readyState
      proxy.onopen?.(event)
    }
    source.onerror = (event) => {
      proxy.readyState = source.readyState
      proxy.onerror?.(event)
    }
  })
  return proxy
}

/** The EventSource of the job event streams: the browser's own, or the engine's in local mode. */
export const createEventSource: EventSourceFactory | undefined = API_MODE === 'local' ? deferredEventSource : undefined

const base = createApi(createClient({ baseUrl: BASE_PATH, fetch: apiFetch }))

export const api: Api =
  API_MODE === 'mock'
    ? // A page image is only asked for after its document has been fetched, so the sample data is loaded by then.
      { ...base, documents: { ...base.documents, pageImageUrl: (_jobId, docId, page, variant) => mock?.mockPageImage(docId, page, variant) ?? null } }
    : API_MODE === 'local'
      ? // The same holds for the engine: a document is fetched, and its pages drawn, before its images are asked for.
        { ...base, documents: { ...base.documents, pageImageUrl: (jobId, docId, page, variant) => local?.pageImageUrl(jobId, docId, page, variant) ?? null } }
      : base

/** Saves a job's export: the service sends it as a download, and the browser engine builds it here. */
export async function exportResults(jobId: string, format: ExportFormat): Promise<void> {
  if (API_MODE === 'local') return (await loadLocal()).download(jobId, format)
  window.location.assign(api.results.exportUrl(jobId, format))
}
