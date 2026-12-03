/**
 * Server state for the screens. Every hook is a TanStack Query over one endpoint; screens never call fetch.
 * Events only invalidate these queries (spec/09 "Data flow"); they never carry content.
 */
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { ApiError, createCoalescer, openEventStream } from './client'
import { RUNS_JOBS, api, createEventSource, isServed } from './runtime'
import type { JobCreate, JobEvent, JobRerun, JobStatus, PlanRequest, ReviewSubmission, RollupStatus } from './types'

/** A job that has ended: finished, failed or cancelled. */
export const isEnded = (status: JobStatus | null | undefined) => status === 'finished' || status === 'failed' || status === 'cancelled'

export const queryKeys = {
  jobs: ['jobs'] as const,
  job: (jobId: string) => ['job', jobId] as const,
  documents: (jobId: string, status?: RollupStatus) => ['job', jobId, 'documents', status ?? 'all'] as const,
  document: (jobId: string, docId: string, page?: number) => ['job', jobId, 'document', docId, page ?? 'all'] as const,
  runs: (jobId: string, scope: string) => ['job', jobId, 'runs', scope] as const,
  modelCall: (jobId: string, runId: string) => ['job', jobId, 'model-call', runId] as const,
  decisions: (jobId: string, scope: string) => ['job', jobId, 'decisions', scope] as const,
  results: (jobId: string) => ['job', jobId, 'results'] as const,
  review: (jobId: string) => ['job', jobId, 'review'] as const,
  profiles: ['profiles'] as const,
  pipelines: ['pipelines'] as const,
  stages: ['stages'] as const,
  engines: ['engines'] as const,
}

// ── View state: which job is open ────────────────────────────────────────────────────────────────────────

interface SessionState {
  jobId: string | null
  setJobId: (jobId: string) => void
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      jobId: null,
      setJobId: (jobId) => {
        set({ jobId })
      },
    }),
    { name: 'docsight.studio.session' },
  ),
)

// ── Queries ──────────────────────────────────────────────────────────────────────────────────────────────

export function useJobs() {
  return useQuery({ queryKey: queryKeys.jobs, queryFn: ({ signal }) => api.jobs.list(signal).then((page) => page.items) })
}

/** The open job: the one chosen in the switcher, else the newest. */
export function useCurrentJob() {
  const jobs = useJobs()
  const chosen = useSessionStore((state) => state.jobId)
  const job = jobs.data?.find((item) => item.id === chosen) ?? jobs.data?.[0] ?? null
  return { job, jobs: jobs.data ?? [], isPending: jobs.isPending, error: jobs.error, refetch: jobs.refetch }
}

export function useJob(jobId: string | null) {
  return useQuery({ queryKey: queryKeys.job(jobId ?? ''), queryFn: ({ signal }) => api.jobs.get(jobId!, signal), enabled: jobId !== null })
}

export function useDocuments(jobId: string | null, status?: RollupStatus) {
  return useQuery({
    queryKey: queryKeys.documents(jobId ?? '', status),
    queryFn: ({ signal }) => api.documents.list(jobId!, status, signal).then((page) => page.items),
    enabled: jobId !== null,
  })
}

export function useDocument(jobId: string | null, docId: string | null, page?: number) {
  return useQuery({
    queryKey: queryKeys.document(jobId ?? '', docId ?? '', page),
    queryFn: ({ signal }) => api.documents.get(jobId!, docId!, page, signal),
    enabled: jobId !== null && docId !== null,
    placeholderData: (previous) => previous,
  })
}

export function useStageRuns(jobId: string | null, scope: string | null) {
  return useQuery({
    queryKey: queryKeys.runs(jobId ?? '', scope ?? ''),
    queryFn: ({ signal }) => api.runs.list(jobId!, scope!, signal).then((page) => page.items),
    enabled: jobId !== null && scope !== null,
  })
}

export function useModelCall(jobId: string | null, runId: string | null) {
  return useQuery({
    queryKey: queryKeys.modelCall(jobId ?? '', runId ?? ''),
    queryFn: ({ signal }) => api.runs.modelCall(jobId!, runId!, signal),
    enabled: jobId !== null && runId !== null && isServed('GET /v1/jobs/{job_id}/runs/{run_id}/model-call'),
    retry: false,
  })
}

export function useDecisions(jobId: string | null, scope: string | null) {
  return useQuery({
    queryKey: queryKeys.decisions(jobId ?? '', scope ?? ''),
    queryFn: ({ signal }) => api.decisions.list(jobId!, scope!, signal).then((page) => page.items),
    enabled: jobId !== null && scope !== null,
  })
}

/** The results of an ended job; the service answers 409 before it has ended, so pass `ended` to wait for it. */
export function useResults(jobId: string | null, ended = true) {
  return useQuery({ queryKey: queryKeys.results(jobId ?? ''), queryFn: ({ signal }) => api.results.get(jobId!, signal), enabled: jobId !== null && ended })
}

/** The review queue of an ended job; the service answers 409 before the job has finished. */
export function useReviewQueue(jobId: string | null, ended = true) {
  return useQuery({
    queryKey: queryKeys.review(jobId ?? ''),
    queryFn: ({ signal }) => api.review.get(jobId!, signal),
    enabled: jobId !== null && isServed('GET /v1/jobs/{job_id}/review') && ended,
  })
}

export function useSubmitReview(jobId: string | null) {
  return useMutation({ mutationFn: (body: ReviewSubmission) => api.review.submit(jobId!, body) })
}

/**
 * Starts a job: files as multipart, or paths the server can read as JSON. On success the new job becomes the open
 * one and the job list is refetched, so every workspace follows it.
 */
export function useCreateJob() {
  const queryClient = useQueryClient()
  const setJobId = useSessionStore((state) => state.setJobId)
  return useMutation({
    mutationFn: ({ body, idempotencyKey }: { body: JobCreate | FormData; idempotencyKey?: string }) => api.jobs.create(body, idempotencyKey),
    onSuccess: (job) => {
      queryClient.setQueryData(queryKeys.job(job.id), job)
      setJobId(job.id)
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs })
    },
  })
}

/** The stages with their configuration schemas (GET /v1/stages). */
export function useStages(enabled = true) {
  return useQuery({ queryKey: queryKeys.stages, queryFn: ({ signal }) => api.stages(signal).then((page) => page.items), staleTime: 5 * 60_000, enabled: enabled && isServed('GET /v1/stages') })
}

/** The engines with their availability (GET /v1/engines). */
export function useEngines(enabled = true) {
  return useQuery({ queryKey: queryKeys.engines, queryFn: ({ signal }) => api.engines(signal).then((page) => page.items), staleTime: 5 * 60_000, enabled: enabled && isServed('GET /v1/engines') })
}

/** Re-runs a stage for a scope. The job becomes active again, so its event stream reopens and the new runs arrive. */
export function useRerun(jobId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: JobRerun) => api.jobs.rerun(jobId!, body),
    onSuccess: (job) => {
      queryClient.setQueryData(queryKeys.job(job.id), job)
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs })
      void queryClient.invalidateQueries({ queryKey: ['job', job.id, 'runs'] })
    },
  })
}

/** The pipelines the service ships or keeps (GET /v1/pipelines). */
export function usePipelines() {
  return useQuery({ queryKey: queryKeys.pipelines, queryFn: ({ signal }) => api.pipelines(signal).then((page) => page.items), staleTime: 5 * 60_000 })
}

export function useProfiles() {
  return useQuery({ queryKey: queryKeys.profiles, queryFn: ({ signal }) => api.profiles(signal), staleTime: 5 * 60_000, enabled: isServed('GET /v1/profiles') })
}

export function usePlan() {
  return useMutation({ mutationFn: (body: PlanRequest) => api.plan(body) })
}

/** The URL of a page image at a given width, or null while ids are missing. */
export function pageImageUrl(jobId: string | null, docId: string | null, page: number, variant: 'original' | 'working', width: number): string | null {
  if (!jobId || !docId) return null
  return api.documents.pageImageUrl(jobId, docId, page, variant, width)
}

// ── Events ───────────────────────────────────────────────────────────────────────────────────────────────

/** Which queries an event makes stale. Events carry ids, not content: the client refetches by key. */
export function keysInvalidatedBy(event: JobEvent, jobId: string): QueryKey[] {
  const job = queryKeys.job(jobId)
  if (event.type.startsWith('job.')) return [queryKeys.jobs, job]
  if (event.type.startsWith('stage.')) return [job, ['job', jobId, 'runs'], ['job', jobId, 'documents'], ['job', jobId, 'document']]
  if (event.type === 'decision.made') return [['job', jobId, 'decisions']]
  if (event.type === 'check.failed') return [queryKeys.results(jobId)]
  return [queryKeys.review(jobId), job]
}

const TERMINAL_EVENTS: ReadonlySet<string> = new Set(['job.finished', 'job.failed', 'job.cancelled'])
const ACTIVE_STATUSES: ReadonlySet<JobStatus> = new Set(['queued', 'planning', 'running'])

/** The last event sequence number seen per job, so a stream opened again resumes instead of replaying. */
const lastSeen = new Map<string, number>()

/**
 * One EventSource per open job. Each event invalidates the queries it touches; a burst is coalesced into one
 * refetch per query per 250 ms. The stream resumes after the last event seen (`?last_event_id=`); the service ends
 * it after the job's terminal event, and it opens again when the job becomes active again (a resume or a re-run).
 * Does nothing on sample data, which has no stream. In local mode the engine in this browser delivers the events.
 */
export function useJobEvents(jobId: string | null, status?: JobStatus | null): void {
  const queryClient = useQueryClient()
  const active = status ? ACTIVE_STATUSES.has(status) : true
  useEffect(() => {
    if (!jobId || !RUNS_JOBS) return
    // An ended job whose events were all seen has nothing more to say; one opened for the first time replays once.
    if (!active && lastSeen.has(jobId)) return
    const coalescer = createCoalescer<QueryKey>((keys) => {
      for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
    })
    const stream = openEventStream(api.jobs.eventsUrl(jobId), {
      lastEventId: lastSeen.get(jobId) ?? 0,
      createEventSource,
      endsAfter: (event) => TERMINAL_EVENTS.has(event.type),
      onEvent: (event) => {
        lastSeen.set(jobId, Math.max(lastSeen.get(jobId) ?? 0, event.seq))
        for (const key of keysInvalidatedBy(event, jobId)) coalescer.add(key)
      },
    })
    return () => {
      stream.close()
      coalescer.cancel()
    }
  }, [jobId, active, queryClient])
}

/** Retry once for a server or network failure, never for a client error. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
  return failureCount < 1
}
