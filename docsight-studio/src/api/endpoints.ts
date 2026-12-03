/**
 * Typed calls for the REST paths of spec/08. Every path goes through `route()`, whose template must be a path of
 * the generated contract (generated.ts): a route the API drops or renames fails the type check here, not at run time.
 * The hooks in hooks.ts call only these functions.
 */
import type { ApiClient } from './client'
import type { paths } from './generated'
import type {
  ApiReviewQueue,
  ApiReviewSubmit,
  Decision,
  Document,
  DocumentSummary,
  EngineInfo,
  ExportFormat,
  FieldSpec,
  FieldValue,
  Job,
  JobCreate,
  JobRerun,
  JobResult,
  Manifest,
  ModelCall,
  PageOf,
  PipelineInfo,
  PlanRequest,
  PlanResponse,
  ProfileInfo,
  ReviewItem,
  ReviewQueue,
  ReviewSubmission,
  RollupStatus,
  StageInfo,
  StageRun,
  VersionInfo,
  VoiceStatus,
} from './types'

export type PageVariant = 'original' | 'working'
export type ApiPath = keyof paths

/** Fills `{name}` in a path of the contract with encoded values. */
export function route<P extends ApiPath>(template: P, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name]
    if (value === undefined) throw new Error(`route ${template}: no value for {${name}}`)
    return encodeURIComponent(String(value))
  })
}

/** Reason codes offered when a value is corrected or not in the document; the service stores the code as given. */
export const REASON_CODES = ['misread', 'wrong_region', 'wrong_field', 'document_error', 'other'] as const

/**
 * The service's review queue as the Review screens show it: each item gets the field's spec from the job's task,
 * the document's path, and the failed checks as its reason. The sample data already serves the screens' shape.
 */
export function reviewFromApi(queue: ApiReviewQueue | ReviewQueue, fields: readonly FieldSpec[], paths: ReadonlyMap<string, string>): ReviewQueue {
  if ('total' in queue) return queue
  const items = queue.items.map((item): ReviewItem => {
    const spec = fields.find((field) => field.name === item.field)
    const failed = item.checks.filter((check) => check.status === 'fail' || check.status === 'warn').map((check) => check.message || check.check)
    const value: FieldValue = {
      evidence: item.evidence,
      value: (item.value ?? null) as FieldValue['value'],
      raw: item.raw,
      confidence: item.confidence,
      status: item.status,
      checks: item.checks,
      provenance: null,
    }
    return {
      id: `${item.record_id}\u0000${item.field}`,
      record_id: item.record_id,
      doc_id: item.doc_id,
      doc_path: paths.get(item.doc_id) ?? item.doc_id,
      field: spec ?? { name: item.field, description: '', type: 'string', unit: null, required: false, critical: false, hints: [], checks: [] },
      value,
      reason: failed.join(' ') || item.status,
      alternatives: [],
    }
  })
  return { items, done: queue.reviewed, total: queue.reviewed + items.length, reason_codes: [...REASON_CODES] }
}

/** The screens' decisions as the service's actions (POST /v1/jobs/{id}/review). */
export function reviewToApi(body: ReviewSubmission): ApiReviewSubmit {
  return {
    actions: body.decisions.map((decision) => {
      const [record_id = '', field = ''] = decision.id.split('\u0000')
      const reviewer = 'studio'
      if (decision.action === 'accept') return { record_id, field, action: 'accept', reviewer }
      if (decision.action === 'not_in_document') return { record_id, field, action: 'not_in_document', reason: decision.reason_code, reviewer }
      return { record_id, field, action: 'correct', value: decision.value, page: decision.evidence?.page ?? null, bbox: decision.evidence?.bbox ?? null, reason: decision.reason_code, reviewer }
    }),
  }
}

/** The most items the service sends in one page (ApiConfig.max_limit); lists are followed page by page. */
const PAGE_LIMIT = 500
/** A guard against a cursor that never ends. */
const MAX_PAGES = 40

export function createApi(client: ApiClient) {
  const job = (jobId: string) => route('/v1/jobs/{job_id}', { job_id: jobId })

  /** Every item of a paged list, following `next_cursor`. */
  async function all<T>(path: string, query: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<PageOf<T>> {
    const items: T[] = []
    let cursor: string | null = null
    for (let n = 0; n < MAX_PAGES; n += 1) {
      const page: PageOf<T> = await client.get<PageOf<T>>(path, { query: { ...query, limit: PAGE_LIMIT, cursor: cursor ?? undefined }, signal })
      items.push(...page.items)
      cursor = page.next_cursor
      if (!cursor) break
    }
    return { items, next_cursor: cursor }
  }

  return {
    client,
    version: (signal?: AbortSignal) => client.get<VersionInfo>(route('/version'), { signal }),
    jobs: {
      list: (signal?: AbortSignal) => client.get<PageOf<Job>>(route('/v1/jobs'), { query: { limit: 100 }, signal }),
      get: (jobId: string, signal?: AbortSignal) => client.get<Job>(job(jobId), { signal }),
      /** Paths under an allowed root (JSON), or uploaded files (multipart: `files`, `ask`, `profile`, `name`…). */
      create: (body: JobCreate | FormData, idempotencyKey?: string) =>
        client.post<Job>(route('/v1/jobs'), {
          ...(body instanceof FormData ? { form: body } : { json: body }),
          headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
        }),
      cancel: (jobId: string) => client.post<Job>(route('/v1/jobs/{job_id}/cancel', { job_id: jobId })),
      resume: (jobId: string) => client.post<Job>(route('/v1/jobs/{job_id}/resume', { job_id: jobId })),
      /** Runs a stage again for a scope; the earlier runs stay beside the new one. */
      rerun: (jobId: string, body: JobRerun) => client.post<Job>(route('/v1/jobs/{job_id}/rerun', { job_id: jobId }), { json: body }),
      manifest: (jobId: string, signal?: AbortSignal) => client.get<Manifest>(route('/v1/jobs/{job_id}/manifest', { job_id: jobId }), { signal }),
      eventsUrl: (jobId: string) => client.url(route('/v1/jobs/{job_id}/events', { job_id: jobId })),
    },
    documents: {
      list: (jobId: string, status?: RollupStatus, signal?: AbortSignal) =>
        all<DocumentSummary>(route('/v1/jobs/{job_id}/documents', { job_id: jobId }), { status }, signal),
      get: (jobId: string, docId: string, page?: number, signal?: AbortSignal) =>
        client.get<Document>(route('/v1/jobs/{job_id}/documents/{doc_id}', { job_id: jobId, doc_id: docId }), { query: { page }, signal }),
      /** Page images are requested at the width they are shown at (spec/09 "Data flow"). */
      pageImageUrl: (jobId: string, docId: string, page: number, variant: PageVariant, width: number): string | null =>
        client.url(route('/v1/jobs/{job_id}/documents/{doc_id}/pages/{n}/image', { job_id: jobId, doc_id: docId, n: page }), {
          variant,
          width: Math.max(16, Math.round(width)),
        }),
    },
    runs: {
      list: (jobId: string, scope: string, signal?: AbortSignal) => all<StageRun>(route('/v1/jobs/{job_id}/runs', { job_id: jobId }), { scope }, signal),
      /** The recorded prompt and reply of one stage run. The service answers 501 until model-made values (M07). */
      modelCall: (jobId: string, runId: string, signal?: AbortSignal) =>
        client.get<ModelCall>(route('/v1/jobs/{job_id}/runs/{run_id}/model-call', { job_id: jobId, run_id: runId }), { signal }),
    },
    decisions: {
      list: (jobId: string, scope: string, signal?: AbortSignal) =>
        all<Decision>(route('/v1/jobs/{job_id}/decisions', { job_id: jobId }), { scope }, signal),
    },
    results: {
      get: (jobId: string, signal?: AbortSignal) =>
        client.get<JobResult>(route('/v1/jobs/{job_id}/results', { job_id: jobId }), { query: { format: 'json' }, signal }),
      exportUrl: (jobId: string, format: ExportFormat) => client.url(route('/v1/jobs/{job_id}/results', { job_id: jobId }), { format }),
    },
    review: {
      get: async (jobId: string, signal?: AbortSignal): Promise<ReviewQueue> => {
        const [queue, info, docs] = await Promise.all([
          client.get<ApiReviewQueue | ReviewQueue>(route('/v1/jobs/{job_id}/review', { job_id: jobId }), { signal }),
          client.get<Job>(job(jobId), { signal }),
          all<DocumentSummary>(route('/v1/jobs/{job_id}/documents', { job_id: jobId }), {}, signal),
        ])
        return reviewFromApi(queue, info.task?.fields ?? [], new Map(docs.items.map((doc) => [doc.doc_id, doc.path])))
      },
      submit: (jobId: string, body: ReviewSubmission) =>
        client.post<unknown>(route('/v1/jobs/{job_id}/review', { job_id: jobId }), { json: reviewToApi(body) }),
    },
    stages: (signal?: AbortSignal) => all<StageInfo>(route('/v1/stages'), {}, signal),
    engines: (signal?: AbortSignal) => all<EngineInfo>(route('/v1/engines'), {}, signal),
    pipelines: (signal?: AbortSignal) => client.get<PageOf<PipelineInfo>>(route('/v1/pipelines'), { signal }),
    /** ASSUMED shape; the service answers 501 until the planner (M07). */
    profiles: (signal?: AbortSignal) => client.get<ProfileInfo[]>(route('/v1/profiles'), { signal }),
    /** ASSUMED shape; the service answers 501 until the planner (M07). */
    plan: (body: PlanRequest, signal?: AbortSignal) => client.post<PlanResponse>(route('/v1/plan'), { json: body, signal }),
    voice: {
      status: (signal?: AbortSignal) => client.get<VoiceStatus>(route('/v1/voice'), { signal }),
    },
  }
}

export type Api = ReturnType<typeof createApi>
