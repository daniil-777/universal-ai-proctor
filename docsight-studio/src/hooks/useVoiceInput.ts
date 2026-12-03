/**
 * Dictation for the request field (docs/decisions/0002-voice-input.md).
 *
 * The browser records with getUserMedia and MediaRecorder; the local docsight service transcribes with Whisper.
 * Audio never leaves this machine and is never stored. The transcript is handed to `onTranscript` for the
 * person to read and edit; this hook never submits anything.
 *
 * Everything the hook touches outside React is injected (`VoiceDeps`), so every transition of the state
 * machine is unit-tested with fakes: see useVoiceInput.test.ts.
 *
 *   checking ─▶ unavailable                       (browser, context, service or audio format)
 *            ─▶ needs-model ─▶ pulling ─▶ idle     (explicit consent, POST /v1/models/{id}/pull, then
 *                                                   GET /v1/models/{id} for progress until it is installed)
 *            ─▶ idle ─▶ requesting ─▶ recording ─▶ transcribing ─▶ idle
 *                           └──────────┴──────────────┴─▶ error ─▶ retry
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { withBase } from '@/api/base'
import type { ModelStatus, ProblemDetails, Transcription, VoiceStatus } from '@/api/types'

import type { LevelMeter, MediaRecorderConstructor, MediaRecorderLike, VoiceErrorCode, VoiceInput, VoiceInputOptions, VoiceState } from './voiceTypes'

export type { LevelMeter, MediaRecorderConstructor, MediaRecorderLike, UnavailableReason, VoiceDeps, VoiceErrorCode, VoiceInput, VoiceInputOptions, VoiceState } from './voiceTypes'

/** A download that reports neither progress nor an error this many times in a row has stopped. */
const MAX_QUIET_POLLS = 3

/** Preference order of the brief: Opus in WebM, else MP4 (Safari). */
export const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/mp4'] as const

/** The first supported type; '' when the browser cannot be asked (it then picks its default); null when none fits. */
export function pickMimeType(Recorder: MediaRecorderConstructor): string | null {
  if (typeof Recorder.isTypeSupported !== 'function') return ''
  return MIME_CANDIDATES.find((type) => Recorder.isTypeSupported!(type)) ?? null
}

export function extensionFor(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'm4a'
  if (mimeType.includes('ogg')) return 'ogg'
  if (mimeType.includes('wav')) return 'wav'
  return 'webm'
}

async function problemDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as ProblemDetails
    if (typeof body.detail === 'string' && body.detail) return body.detail
    if (typeof body.title === 'string' && body.title) return body.title
  } catch {
    /* not JSON */
  }
  return `HTTP ${response.status}`
}

export function useVoiceInput({ language, onTranscript, deps, tickMs = 100, maxDurationMs = 120_000, pollMs = 2000 }: VoiceInputOptions): VoiceInput {
  const [state, setStateRaw] = useState<VoiceState>({ status: 'checking' })
  const [languages, setLanguages] = useState<string[]>([])
  const [model, setModel] = useState<string | null>(null)

  const alive = useRef(true)
  const stateRef = useRef<VoiceState>(state)
  const depsRef = useRef(deps)
  const languageRef = useRef(language)
  const onTranscriptRef = useRef(onTranscript)
  const session = useRef<{
    recorder: MediaRecorderLike | null
    stream: MediaStream | null
    meter: LevelMeter | null
    chunks: Blob[]
    mimeType: string
    startedAt: number
    ticker: ReturnType<typeof setInterval> | undefined
    discard: boolean
  }>({ recorder: null, stream: null, meter: null, chunks: [], mimeType: '', startedAt: 0, ticker: undefined, discard: false })
  const lastBlob = useRef<Blob | null>(null)
  const pendingModel = useRef<string | null>(null)
  const modelSize = useRef<number | null>(null)
  const abort = useRef<AbortController | null>(null)
  const poller = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Bumped whenever the current operation is superseded, so late async results are ignored. */
  const generation = useRef(0)

  useEffect(() => {
    depsRef.current = deps
    languageRef.current = language
    onTranscriptRef.current = onTranscript
  })

  const setState = useCallback((next: VoiceState) => {
    stateRef.current = next
    if (alive.current) setStateRaw(next)
  }, [])

  const releaseCapture = useCallback(() => {
    const current = session.current
    clearInterval(current.ticker)
    current.ticker = undefined
    current.meter?.close()
    current.meter = null
    current.stream?.getTracks().forEach((track) => track.stop())
    current.stream = null
    current.recorder = null
  }, [])

  const applyStatus = useCallback(
    (status: VoiceStatus) => {
      setLanguages(status.languages)
      setModel(status.model)
      if (!status.available) setState({ status: 'unavailable', reason: 'service', detail: status.reason, hint: status.hint })
      else if (!status.model_installed && status.model) {
        modelSize.current = status.model_size_mb
        setState({ status: 'needs-model', model: status.model, sizeMb: status.model_size_mb })
      }
      else setState({ status: 'idle' })
    },
    [setState],
  )

  const fetchStatus = useCallback(async (signal?: AbortSignal): Promise<VoiceStatus> => {
    const response = await depsRef.current.fetch(withBase('/v1/voice'), { headers: { Accept: 'application/json' }, signal })
    if (!response.ok) throw new Error(await problemDetail(response))
    return (await response.json()) as VoiceStatus
  }, [])

  const check = useCallback(() => {
    const current = depsRef.current
    const run = ++generation.current
    clearTimeout(poller.current)
    if (!current.getUserMedia || !current.MediaRecorder) {
      setState({ status: 'unavailable', reason: current.isSecureContext ? 'unsupported_browser' : 'insecure_context', detail: '', hint: '' })
      return
    }
    if (pickMimeType(current.MediaRecorder) === null) {
      setState({ status: 'unavailable', reason: 'no_audio_format', detail: '', hint: '' })
      return
    }
    setState({ status: 'checking' })
    fetchStatus()
      .then((status) => {
        if (run === generation.current) applyStatus(status)
      })
      .catch((error: unknown) => {
        if (run !== generation.current) return
        setState({ status: 'unavailable', reason: 'unreachable', detail: error instanceof Error ? error.message : '', hint: '' })
      })
  }, [applyStatus, fetchStatus, setState])

  const transcribe = useCallback(
    async (blob: Blob) => {
      const run = ++generation.current
      lastBlob.current = blob
      setState({ status: 'transcribing' })
      const controller = new AbortController()
      abort.current = controller
      try {
        const form = new FormData()
        form.append('file', blob, `dictation.${extensionFor(blob.type)}`)
        form.append('language', languageRef.current)
        const response = await depsRef.current.fetch(withBase('/v1/voice/transcriptions'), {
          method: 'POST',
          body: form,
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        })
        if (!response.ok) throw new Error(await problemDetail(response))
        const result = (await response.json()) as Transcription
        if (run !== generation.current) return
        const text = typeof result.text === 'string' ? result.text.trim() : ''
        lastBlob.current = null
        if (!text) {
          setState({ status: 'error', code: 'no_speech', detail: '', retry: 'record' })
          return
        }
        setState({ status: 'idle' })
        onTranscriptRef.current(text, result)
      } catch (error) {
        if (run !== generation.current || controller.signal.aborted) return
        setState({ status: 'error', code: 'transcription_failed', detail: error instanceof Error ? error.message : '', retry: 'transcribe' })
      } finally {
        if (abort.current === controller) abort.current = null
      }
    },
    [setState],
  )

  const stop = useCallback(() => {
    const { recorder } = session.current
    if (stateRef.current.status !== 'recording' || !recorder) return
    clearInterval(session.current.ticker)
    session.current.ticker = undefined
    if (recorder.state !== 'inactive') recorder.stop()
  }, [])

  const start = useCallback(() => {
    const status = stateRef.current.status
    if (status !== 'idle' && status !== 'error') return
    const current = depsRef.current
    const Recorder = current.MediaRecorder
    if (!current.getUserMedia || !Recorder) return
    const run = ++generation.current
    lastBlob.current = null
    setState({ status: 'requesting' })
    current
      .getUserMedia({ audio: true })
      .then((stream) => {
        if (run !== generation.current) {
          // Cancelled or unmounted while the browser was asking: let go of the microphone at once.
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        const mimeType = pickMimeType(Recorder) ?? ''
        const recorder = new Recorder(stream, mimeType ? { mimeType } : undefined)
        const active = session.current
        active.recorder = recorder
        active.stream = stream
        active.chunks = []
        active.mimeType = mimeType
        active.discard = false
        active.startedAt = Date.now()
        active.meter = current.createLevelMeter(stream)

        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) active.chunks.push(event.data)
        }
        recorder.onerror = () => {
          active.discard = true
          releaseCapture()
          if (run === generation.current) setState({ status: 'error', code: 'recording_failed', detail: '', retry: 'record' })
        }
        recorder.onstop = () => {
          const type = recorder.mimeType || active.mimeType || 'audio/webm'
          const chunks = active.chunks
          active.chunks = []
          const discard = active.discard
          releaseCapture()
          if (discard || run !== generation.current) return
          const blob = new Blob(chunks, { type })
          if (blob.size === 0) {
            setState({ status: 'error', code: 'empty_recording', detail: '', retry: 'record' })
            return
          }
          void transcribe(blob)
        }

        recorder.start()
        setState({ status: 'recording', elapsedMs: 0, level: 0 })
        active.ticker = setInterval(() => {
          const elapsedMs = Date.now() - active.startedAt
          if (elapsedMs >= maxDurationMs) {
            stop()
            return
          }
          setState({ status: 'recording', elapsedMs, level: Math.min(1, Math.max(0, active.meter?.read() ?? 0)) })
        }, tickMs)
      })
      .catch((error: unknown) => {
        if (run !== generation.current) return
        const name = error instanceof Error ? error.name : ''
        const code: VoiceErrorCode =
          name === 'NotAllowedError' || name === 'SecurityError' ? 'permission_denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no_microphone' : 'recording_failed'
        setState({ status: 'error', code, detail: '', retry: 'record' })
      })
  }, [maxDurationMs, releaseCapture, setState, stop, tickMs, transcribe])

  const cancel = useCallback(() => {
    const status = stateRef.current.status
    if (status === 'recording' || status === 'requesting') {
      generation.current += 1
      const { recorder } = session.current
      session.current.discard = true
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      releaseCapture()
      setState({ status: 'idle' })
    } else if (status === 'transcribing') {
      generation.current += 1
      abort.current?.abort()
      lastBlob.current = null
      setState({ status: 'idle' })
    } else if (status === 'error') {
      lastBlob.current = null
      if (stateRef.current.status === 'error' && stateRef.current.retry === 'pull' && pendingModel.current) {
        setState({ status: 'needs-model', model: pendingModel.current, sizeMb: modelSize.current })
      } else setState({ status: 'idle' })
    }
  }, [releaseCapture, setState])

  const pull = useCallback(
    (modelId: string) => {
      const run = ++generation.current
      pendingModel.current = modelId
      clearTimeout(poller.current)
      setState({ status: 'pulling', model: modelId, progressBytes: null, totalBytes: null })
      const fail = (error: unknown) => {
        if (run !== generation.current) return
        setState({ status: 'error', code: 'model_pull_failed', detail: error instanceof Error ? error.message : '', retry: 'pull' })
      }
      // Right after the request the worker may not have started: tolerate a few polls that report nothing.
      let quietPolls = 0
      const poll = () => {
        depsRef.current
          .fetch(withBase(`/v1/models/${encodeURIComponent(modelId)}`), { headers: { Accept: 'application/json' } })
          .then(async (response) => {
            if (!response.ok) throw new Error(await problemDetail(response))
            return (await response.json()) as ModelStatus
          })
          .then(async (status) => {
            if (run !== generation.current) return
            if (status.error) throw new Error(status.error)
            if (status.installed) {
              // The model is there: ask the service whether voice input is now ready.
              const voice = await fetchStatus()
              if (run !== generation.current) return
              pendingModel.current = null
              applyStatus(voice)
              return
            }
            quietPolls = status.pulling ? 0 : quietPolls + 1
            if (quietPolls >= MAX_QUIET_POLLS) throw new Error('')
            setState({ status: 'pulling', model: modelId, progressBytes: status.progress_bytes ?? null, totalBytes: status.total_bytes ?? null })
            poller.current = setTimeout(poll, pollMs)
          })
          .catch(fail)
      }
      depsRef.current
        .fetch(withBase(`/v1/models/${encodeURIComponent(modelId)}/pull`), { method: 'POST', headers: { Accept: 'application/json' } })
        .then(async (response) => {
          if (!response.ok) throw new Error(await problemDetail(response))
          if (run === generation.current) poll()
        })
        .catch(fail)
    },
    [applyStatus, fetchStatus, pollMs, setState],
  )

  const confirmModel = useCallback(() => {
    const current = stateRef.current
    if (current.status === 'needs-model') pull(current.model)
  }, [pull])

  const retry = useCallback(() => {
    const current = stateRef.current
    if (current.status !== 'error') return
    if (current.retry === 'transcribe' && lastBlob.current) void transcribe(lastBlob.current)
    else if (current.retry === 'pull' && pendingModel.current) pull(pendingModel.current)
    else start()
  }, [pull, start, transcribe])

  useEffect(() => {
    alive.current = true
    check()
    const active = session.current
    return () => {
      alive.current = false
      generation.current += 1
      clearTimeout(poller.current)
      abort.current?.abort()
      active.discard = true
      const { recorder } = active
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      releaseCapture()
    }
  }, [check, releaseCapture])

  return { state, languages, model, start, stop, cancel, retry, confirmModel, refresh: check }
}
