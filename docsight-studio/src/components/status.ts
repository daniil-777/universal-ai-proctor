import type { IconName } from '@/icons/Icon'
import type { MessageKey } from '@/i18n'

/** Field statuses of spec/02 and stage-run statuses of core/runner.py, plus `running` from the event stream. */
export type FieldStatus = 'ok' | 'flagged' | 'rejected' | 'missing' | 'corrected'
export type StageStatus = 'ok' | 'cached' | 'failed' | 'skipped' | 'running'
export type Tone = 'success' | 'warning' | 'error' | 'info' | 'primary' | 'neutral'

export interface StatusMeta {
  tone: Tone
  icon: IconName
  label: MessageKey
  spin?: boolean
}

/** Status is never colour alone: each one has a tone, a distinct icon shape and a word. */
export const fieldStatusMeta: Record<FieldStatus, StatusMeta> = {
  ok: { tone: 'success', icon: 'check_circle', label: 'status.field.ok' },
  flagged: { tone: 'warning', icon: 'flag', label: 'status.field.flagged' },
  rejected: { tone: 'error', icon: 'cancel', label: 'status.field.rejected' },
  missing: { tone: 'neutral', icon: 'do_not_disturb_on', label: 'status.field.missing' },
  corrected: { tone: 'info', icon: 'person_edit', label: 'status.field.corrected' },
}

export const stageStatusMeta: Record<StageStatus, StatusMeta> = {
  ok: { tone: 'success', icon: 'check_circle', label: 'status.stage.ok' },
  cached: { tone: 'info', icon: 'bolt', label: 'status.stage.cached' },
  failed: { tone: 'error', icon: 'error', label: 'status.stage.failed' },
  skipped: { tone: 'neutral', icon: 'skip_next', label: 'status.stage.skipped' },
  running: { tone: 'primary', icon: 'progress_activity', label: 'status.stage.running', spin: true },
}

export const fieldStatuses = Object.keys(fieldStatusMeta) as FieldStatus[]
export const stageStatuses = Object.keys(stageStatusMeta) as StageStatus[]

/** Job statuses of core/jobs_models.py: a tone, an icon shape and a word, like every other status. */
export const jobStatusMeta: Record<'queued' | 'planning' | 'awaiting_confirmation' | 'running' | 'finished' | 'failed' | 'cancelled', StatusMeta> = {
  queued: { tone: 'neutral', icon: 'schedule', label: 'job.status.queued' },
  planning: { tone: 'primary', icon: 'progress_activity', label: 'job.status.planning', spin: true },
  awaiting_confirmation: { tone: 'warning', icon: 'flag', label: 'job.status.awaitingConfirmation' },
  running: { tone: 'primary', icon: 'progress_activity', label: 'job.status.running', spin: true },
  finished: { tone: 'success', icon: 'check_circle', label: 'job.status.finished' },
  failed: { tone: 'error', icon: 'error', label: 'job.status.failed' },
  cancelled: { tone: 'neutral', icon: 'cancel', label: 'job.status.cancelled' },
}
