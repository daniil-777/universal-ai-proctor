/** Types of the voice input hook: its injected dependencies, its states and its controller. */
import type { Transcription, VoiceLanguage } from '@/api/types'

export interface MediaRecorderLike {
  readonly mimeType: string
  readonly state: string
  ondataavailable: ((event: { data: Blob }) => void) | null
  onstop: (() => void) | null
  onerror: ((event: unknown) => void) | null
  start: (timeslice?: number) => void
  stop: () => void
}

export interface MediaRecorderConstructor {
  new (stream: MediaStream, options?: { mimeType?: string }): MediaRecorderLike
  isTypeSupported?: (type: string) => boolean
}

export interface LevelMeter {
  /** Current input level, 0 to 1. */
  read: () => number
  close: () => void
}

export interface VoiceDeps {
  fetch: typeof fetch
  getUserMedia: ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | undefined
  MediaRecorder: MediaRecorderConstructor | undefined
  createLevelMeter: (stream: MediaStream) => LevelMeter
  /** Microphone access needs a secure context; http://127.0.0.1 counts as one. */
  isSecureContext: boolean
}

export type UnavailableReason = 'service' | 'unreachable' | 'insecure_context' | 'unsupported_browser' | 'no_audio_format'
export type VoiceErrorCode =
  | 'permission_denied'
  | 'no_microphone'
  | 'recording_failed'
  | 'empty_recording'
  | 'no_speech'
  | 'transcription_failed'
  | 'model_pull_failed'

export type VoiceState =
  | { status: 'checking' }
  /** `detail` and `hint` are the service's own words when reason is `service`. */
  | { status: 'unavailable'; reason: UnavailableReason; detail: string; hint: string }
  | { status: 'needs-model'; model: string; sizeMb: number | null }
  /** The model is downloading. Byte counts are null until the service reports them. */
  | { status: 'pulling'; model: string; progressBytes: number | null; totalBytes: number | null }
  | { status: 'idle' }
  | { status: 'requesting' }
  | { status: 'recording'; elapsedMs: number; level: number }
  | { status: 'transcribing' }
  | { status: 'error'; code: VoiceErrorCode; detail: string; retry: 'record' | 'transcribe' | 'pull' }

export interface VoiceInputOptions {
  language: VoiceLanguage
  /** Receives the transcript. Insert it into the field; do not submit it. */
  onTranscript: (text: string, result: Transcription) => void
  deps: VoiceDeps
  /** How often the level and the elapsed time are refreshed while recording. */
  tickMs?: number
  /** Recording stops by itself after this long. */
  maxDurationMs?: number
  /** How often GET /v1/models/{id} is polled while a model downloads. */
  pollMs?: number
}

export interface VoiceInput {
  state: VoiceState
  /** Languages the model accepts, from GET /v1/voice. Empty until known. */
  languages: string[]
  /** The model that transcribes, when known. */
  model: string | null
  start: () => void
  stop: () => void
  /** Discards a recording, aborts a transcription or dismisses an error. Never produces a transcript. */
  cancel: () => void
  retry: () => void
  /** The person agreed to download the model. */
  confirmModel: () => void
  refresh: () => void
}
