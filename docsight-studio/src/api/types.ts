/**
 * The API shapes the Studio consumes. Where the OpenAPI document (docs/openapi.json, the contract of spec/08)
 * defines a shape, it is taken from the generated file (generated.ts, `npm run gen:api`), never written here.
 * The service serialises every field of its Pydantic models, defaults included, so a response type makes every
 * property present (`Served`); `null` stays where the API allows it.
 *
 * What is still written by hand is marked ASSUMED: shapes of routes that answer 501 today (plan, profiles,
 * model calls, review) and the per-field values of a record, which the API types as an open object.
 */
import type { components } from './generated'

type Schemas = components['schemas']

/** A response shape: every property present, recursively (the API sends defaults too). */
export type Served<T> = T extends readonly (infer U)[]
  ? Served<U>[]
  : T extends object
    ? { -readonly [K in keyof T]-?: Served<T[K]> }
    : T

// ── Geometry and provenance ──────────────────────────────────────────────────────────────────────────────

/** Page-normalised box: floats in [0, 1], origin top-left, x right, y down, on the page's working image. */
export type BBox = Served<Schemas['BBox']>
export type ArtifactRef = Served<Schemas['ArtifactRef']>
export type Provenance = Served<Schemas['Provenance']>
export type CascadeLevel = Provenance['level']
export type Reading = Served<Schemas['Reading']>
export type Token = Served<Schemas['Token']>

// ── Elements: a union discriminated on `kind` ────────────────────────────────────────────────────────────

export type TextBlock = Served<Schemas['TextBlock']>
export type TextRole = TextBlock['role']
export type Source = TextBlock['source']
export type TableCell = Served<Schemas['TableCell']>
export type Table = Served<Schemas['Table']>
export type Figure = Served<Schemas['Figure']>
export type FigureType = Figure['figure_type']
export type Formula = Served<Schemas['Formula']>
export type KeyValue = Served<Schemas['KeyValue']>
export type Checkbox = Served<Schemas['Checkbox']>
export type Element = TextBlock | Table | Figure | Formula | KeyValue | Checkbox
export type ElementKind = Element['kind']

// ── Values and evidence ──────────────────────────────────────────────────────────────────────────────────

export type Evidence = Served<Schemas['Evidence']>
export type CheckResult = Served<Schemas['CheckResult']>

/** ASSUMED: the API types a record's fields as an open object; this is model/result.py's FieldValue. */
export type FieldStatus = 'ok' | 'flagged' | 'rejected' | 'missing' | 'corrected'

export interface FieldValue<T = string | number | boolean | null> {
  evidence: Evidence[]
  value: T | null
  /** The text as written in the document, before normalisation. */
  raw: string | null
  confidence: number | null
  status: FieldStatus
  checks: CheckResult[]
  provenance: Provenance | null
}

// ── Documents ────────────────────────────────────────────────────────────────────────────────────────────

export type SourceFile = Served<Schemas['SourceFile']>
export type PageQuality = Served<Schemas['PageQuality']>
export type Page = Served<Schemas['Page']>
export type Relation = Served<Schemas['Relation']>
export type Document = Omit<Served<Schemas['Document']>, 'elements'> & { elements: Element[] }
export type DocumentSummary = Served<Schemas['DocumentSummary']>
export type RollupStatus = DocumentSummary['status']
export type Manifest = Served<Schemas['Manifest']>
export type PipelineInfo = Served<Schemas['PipelineInfo']>
export type StageInfo = Served<Schemas['StageInfo']>
export type EngineInfo = Served<Schemas['EngineInfo']>
export type JobRerun = Schemas['JobRerun']

// ── Task and plan ────────────────────────────────────────────────────────────────────────────────────────

export type FieldSpec = Served<Schemas['FieldSpec']>
export type Budget = Served<Schemas['Budget']>
export type TaskSpec = Served<Schemas['TaskSpec']>
export type TaskType = TaskSpec['task']

/** The body of POST /v1/jobs as JSON (api/schemas.py JobCreate). The document refers to it without defining it. */
export interface JobCreate {
  inputs: string[]
  ask?: string | null
  output_schema?: Record<string, unknown> | null
  profile?: ProfileId
  confirm_plan?: boolean
  budget?: Partial<Budget>
  configs?: Record<string, Record<string, unknown>>
  use_cache?: boolean
  pipeline?: string | null
  name?: string | null
}

/** ASSUMED below: /v1/profiles and /v1/plan answer 501 until the planner (M07). */
export type ProfileId = 'auto' | 'lite' | 'standard' | 'max' | 'cloud'

/**
 * ASSUMED. GET /v1/profiles: what `docsight doctor` prints (spec/12 "Profiles and automatic selection"),
 * as data for the profile picker. Not in the REST table of spec/08 yet.
 */
export interface ProfileInfo {
  id: ProfileId
  available: boolean
  /** Why it is unavailable, or what it would need; empty when available. */
  reason: string
  /** The one command that would unlock it; empty when available. */
  hint: string
  /** What it runs on, as short facts: "CPU only", "8 GB memory", "Document VLM on a local server". */
  needs: string[]
  /** Scanned pages per minute on this machine, measured or estimated; null when unknown. */
  pages_per_minute: number | null
  /** Highest cascade level it uses without asking. */
  max_level: CascadeLevel
  /** True when content can leave this machine. */
  remote: boolean
  /** For `auto`: the profile it would pick here. */
  resolves_to: ProfileId | null
}

/** ASSUMED. Body of POST /v1/plan and of POST /v1/jobs (JSON form), after seed/api/app.py JobCreate. */
export interface PlanRequest {
  /** Paths under an allowed root, or ids of uploaded files. */
  inputs: string[]
  ask: string | null
  output_schema: Record<string, unknown> | null
  profile: ProfileId
  confirm_plan: boolean
  budget?: Partial<Budget>
}

/** ASSUMED. Reply of POST /v1/plan: "intent plus paths gives a TaskSpec and an estimate". */
export interface PlanResponse {
  task: TaskSpec
  manifest: PlanManifestSummary
  estimate: Estimate
}

/** ASSUMED. The inventory in numbers; also the summary part of GET /v1/jobs/{id}/manifest. */
export interface PlanManifestSummary {
  files: number
  /** Null until rendering has counted them. */
  pages: number | null
  bytes: number
  /** Count per sniffed media type. */
  by_media_type: Record<string, number>
  duplicates: number
  unsupported: number
}

/** ASSUMED. */
export interface Estimate {
  seconds: number
  /** In the currency of the configured price table; null when the run is free. */
  cost: number | null
  currency: string | null
  max_level: CascadeLevel
  remote: boolean
}

// ── Jobs, runs, decisions, events ────────────────────────────────────────────────────────────────────────

export type Job = Served<Schemas['JobInfo']>
export type JobStatus = Job['status']
export type JobSummary = Served<Schemas['JobSummary']>
export type JobProgress = Served<Schemas['JobProgress']>

export interface PageOf<T> {
  items: T[]
  next_cursor: string | null
}

/** The stages of spec/03, in pipeline order. The API serves a stage as a plain string; this only orders them. */
export const STAGE_IDS = [
  'inventory',
  'plan',
  'render',
  'assess',
  'enhance',
  'layout',
  'read',
  'tables',
  'figures',
  'assemble',
  'index',
  'extract',
  'verify',
  'decide',
  'deliver',
  'learn',
] as const
export type StageId = (typeof STAGE_IDS)[number]

/** core/runner.py StageRun. `level` is ASSUMED: spec/09 shows it on the stage card, the model lacks it. */
export type StageRun = Served<Schemas['StageRun']>
export type StageRunStatus = StageRun['status'] | 'running'
export type Decision = Served<Schemas['Decision']>

export type EventType =
  | 'job.created'
  | 'job.planned'
  | 'job.awaiting_confirmation'
  | 'job.finished'
  | 'job.failed'
  | 'job.cancelled'
  | 'stage.started'
  | 'stage.progress'
  | 'stage.finished'
  | 'stage.failed'
  | 'decision.made'
  | 'check.failed'
  | 'review.requested'

/** One server-sent event of GET /v1/jobs/{id}/events. `seq` is the SSE id; `data` carries ids, never content. */
export interface JobEvent {
  seq: number
  ts: number
  job_id: string
  type: EventType
  scope: string
  data: Record<string, unknown>
}

/**
 * ASSUMED. A recorded model call, for the "Model call" tab: the rendered prompt and the raw reply, verbatim.
 * Fetched per stage run; the texts are blobs (GET /v1/blobs/{sha256}).
 */
export interface ModelCall {
  stage_run_id: string
  model: string
  prompt: string
  reply: string
  input_tokens: number
  output_tokens: number
  seconds: number
  cost: number | null
}

// ── Results ──────────────────────────────────────────────────────────────────────────────────────────────

export type ResultRecord = Omit<Served<Schemas['Record']>, 'fields'> & { fields: Record<string, FieldValue> }
export type Answer = Served<Schemas['Answer']>
export type JobResult = Omit<Served<Schemas['JobResult']>, 'records' | 'summary'> & {
  records: ResultRecord[]
  summary: Record<string, unknown>
}

export type ExportFormat = 'json' | 'csv' | 'xlsx' | 'md' | 'html'

// ── Review (spec/06 "Review"), ASSUMED: the route answers 501 until M08 ────────────────────────────────────────────────────────────────────────────

/** ASSUMED. One item of GET /v1/jobs/{id}/review: a flagged or rejected field, worst first. */
export interface ReviewItem {
  /** "field:<record_id>:<name>": the scope of the field. */
  id: string
  record_id: string
  doc_id: string
  /** Display path of the document. */
  doc_path: string
  field: FieldSpec
  value: FieldValue
  /** Why it is in the queue: the reason of the decide.* decision. */
  reason: string
  /** What other engines read in the same place. */
  alternatives: Reading[]
}

/** ASSUMED. */
/** The review queue as the service serves it (GET /v1/jobs/{id}/review), and the body of a submission. */
export type ApiReviewQueue = Served<Schemas['ReviewQueue']>
export type ApiReviewItem = Served<Schemas['ReviewItem']>
export type ApiReviewSubmit = Schemas['ReviewSubmit']

/** The queue as the Review screens show it; endpoints.ts builds it from the service's queue, the job's task and paths. */
export interface ReviewQueue {
  items: ReviewItem[]
  /** Items already decided in this job, for the progress bar. */
  done: number
  total: number
  /** Allowed reason codes for a correction. */
  reason_codes: string[]
}

/** ASSUMED. Body of POST /v1/jobs/{id}/review. */
export interface ReviewSubmission {
  decisions: Array<
    | { id: string; action: 'accept' }
    | { id: string; action: 'correct'; value: string | number | boolean; evidence: { page: number; bbox: BBox } | null; reason_code: string }
    | { id: string; action: 'not_in_document'; reason_code: string }
  >
}

// ── Voice and models ─────────────────────────────────────────────────────────────────────────────────────

export type VoiceLanguage = 'auto' | 'en' | 'de' | 'fr' | 'it'
export type VoiceStatus = Served<Schemas['VoiceStatus']>
export type Transcription = Served<Schemas['VoiceTranscription']>
export type ModelStatus = Served<Schemas['ModelStatus']>

// ── Errors (RFC 9457 problem details plus `code`) ────────────────────────────────────────────────────────

export interface ProblemDetails {
  type?: string
  title?: string
  status?: number
  detail?: string
  /** Stable code of the DocsightError subclass. */
  code?: string
}

/** GET /version */
export type VersionInfo = Served<Schemas['VersionInfo']>
