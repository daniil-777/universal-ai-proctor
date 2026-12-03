/** Jobs, profiles and the voice status of the mock back end. */
import type { Job, ProfileInfo, VoiceStatus } from '../types'
import { DOC_COUNT, seeds, T0 } from './corpus'
import { fieldCounts, records, TASK } from './results'

export const MOCK_JOB_ID = 'job_0192f3a47c1e7b3d'

export function jobs(): Job[] {
  const counts = fieldCounts()
  const emptyFields = { ok: 0, flagged: 0, rejected: 0, missing: 0, corrected: 0 }
  return [
    { id: MOCK_JOB_ID, name: 'inbox-0412', status: 'finished', progress: 1, profile: 'standard', created_at: T0, updated_at: T0, finished_at: T0 + 754, task: TASK, counts: { attempt: 1, documents_done: 0, documents_total: null, pages_done: 0, pages_total: 0, fraction: 0, stage: null, updated_at: T0 }, inputs: [], ask: '', attempts: 1, error: null, message: '', summary: { documents: DOC_COUNT, pages: seeds.reduce((sum, seed) => sum + seed.pageCount, 0), records: records().length, fields: counts, review_open: counts.flagged + counts.rejected, seconds: 754, cost: null } },
    { id: 'job_0192f3b90a2c7e11', name: 'onboarding-q1', status: 'running', progress: 0.62, profile: 'standard', created_at: T0 + 86_400, updated_at: T0 + 86_400, finished_at: null, task: null, counts: { attempt: 1, documents_done: 0, documents_total: null, pages_done: 0, pages_total: 0, fraction: 0, stage: null, updated_at: T0 + 86_400 }, inputs: [], ask: '', attempts: 1, error: null, message: '', summary: { documents: 0, pages: 0, records: 0, fields: emptyFields, review_open: 0, seconds: 0, cost: null } },
    { id: 'job_0192f3c2d4517a02', name: 'lab-notebook-17', status: 'awaiting_confirmation', progress: 0.08, profile: 'max', created_at: T0 + 90_000, updated_at: T0 + 90_000, finished_at: null, task: null, counts: { attempt: 1, documents_done: 0, documents_total: null, pages_done: 0, pages_total: 0, fraction: 0, stage: null, updated_at: T0 + 90_000 }, inputs: [], ask: '', attempts: 1, error: null, message: '', summary: { documents: 0, pages: 0, records: 0, fields: emptyFields, review_open: 0, seconds: 0, cost: null } },
    { id: 'job_0192f3d8e7707c55', name: 'drawings-rev-c', status: 'failed', progress: 0.31, profile: 'lite', created_at: T0 + 93_000, updated_at: T0 + 93_000, finished_at: T0 + 93_240, task: null, counts: { attempt: 1, documents_done: 0, documents_total: null, pages_done: 0, pages_total: 0, fraction: 0, stage: null, updated_at: T0 + 93_000 }, inputs: [], ask: '', attempts: 1, error: null, message: '', summary: { documents: 0, pages: 0, records: 0, fields: emptyFields, review_open: 0, seconds: 240, cost: null } },
  ]
}

export const PROFILES: ProfileInfo[] = [
  { id: 'auto', available: true, reason: '', hint: '', needs: [], pages_per_minute: 6, max_level: 3, remote: false, resolves_to: 'standard' },
  { id: 'lite', available: true, reason: '', hint: '', needs: ['CPU only', 'No downloads'], pages_per_minute: 30, max_level: 1, remote: false, resolves_to: null },
  { id: 'standard', available: true, reason: '', hint: '', needs: ['8 GB memory', 'docling extra'], pages_per_minute: 6, max_level: 3, remote: false, resolves_to: null },
  { id: 'max', available: false, reason: 'No model server with a document VLM and an LLM is reachable.', hint: 'docsight models pull granite-docling-258m', needs: ['GPU with 16 GB or Apple Silicon with 32 GB', 'Local model server'], pages_per_minute: 2, max_level: 4, remote: false, resolves_to: null },
  { id: 'cloud', available: false, reason: 'Remote engines are off: nothing leaves this machine.', hint: 'pip install "docsight[cloud]" and set allow_remote', needs: ['cloud extra', 'Credentials', 'allow_remote'], pages_per_minute: null, max_level: 4, remote: true, resolves_to: null },
]

export const VOICE: VoiceStatus = { available: true, reason: '', hint: '', model: 'whisper-large-v3-turbo', model_installed: true, model_size_mb: 1620, languages: ['en', 'de', 'fr', 'it'] }

export const DICTATION: Record<string, string> = {
  auto: 'Extract invoice number, date and total from every invoice.',
  en: 'Extract invoice number, date and total from every invoice.',
  de: 'Extrahiere Rechnungsnummer, Datum und Gesamtbetrag aus jeder Rechnung.',
  fr: 'Extrais le numéro, la date et le total de chaque facture.',
  it: 'Estrai numero, data e totale da ogni fattura.',
}
