import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ModelStatus, Transcription, VoiceLanguage, VoiceStatus } from '@/api/types'

import { extensionFor, MIME_CANDIDATES, pickMimeType, useVoiceInput, type MediaRecorderLike, type VoiceDeps } from './useVoiceInput'

// ── Fakes ────────────────────────────────────────────────────────────────────────────────────────────────

class FakeRecorder implements MediaRecorderLike {
  static instances: FakeRecorder[] = []
  static supported: string[] = ['audio/webm;codecs=opus', 'audio/mp4']
  static isTypeSupported = (type: string) => FakeRecorder.supported.includes(type)

  state = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  /** What the recorder hands over when it stops. */
  chunks: Blob[] = [new Blob(['some-audio'])]

  constructor(
    readonly stream: MediaStream,
    readonly options?: { mimeType?: string },
  ) {
    this.mimeType = options?.mimeType ?? ''
    FakeRecorder.instances.push(this)
  }
  start(): void {
    this.state = 'recording'
  }
  stop(): void {
    this.state = 'inactive'
    for (const chunk of this.chunks) this.ondataavailable?.({ data: chunk })
    this.onstop?.()
  }
}

const VOICE_READY: VoiceStatus = { available: true, reason: '', hint: '', model: 'whisper-large-v3-turbo', model_installed: true, model_size_mb: 1620, languages: ['en', 'de', 'fr', 'it'] }
const TRANSCRIPT: Transcription = { text: ' Extract the totals. ', language: 'en', language_probability: 0.98, duration_seconds: 2.1, seconds: 0.4, model: 'whisper-large-v3-turbo' }
const MODEL_DONE: ModelStatus = { id: 'whisper-large-v3-turbo', installed: true, pulling: false, progress_bytes: 100, total_bytes: 100, error: null, licence: 'MIT', size_mb: 1620 }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

interface Call {
  url: string
  method: string
  body: unknown
  signal: AbortSignal | null
}

interface Handlers {
  voice: () => Response | Promise<Response>
  transcribe: (form: FormData) => Response | Promise<Response>
  pull: () => Response | Promise<Response>
  model: () => Response | Promise<Response>
}

function setup(options: { handlers?: Partial<Handlers>; deps?: Partial<VoiceDeps>; language?: VoiceLanguage; maxDurationMs?: number } = {}) {
  const calls: Call[] = []
  const handlers: Handlers = {
    voice: () => json(VOICE_READY),
    transcribe: () => json(TRANSCRIPT),
    pull: () => json({}, 202),
    model: () => json(MODEL_DONE),
    ...options.handlers,
  }
  const fetchFake: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    calls.push({ url, method, body: init?.body ?? null, signal: init?.signal ?? null })
    if (url === '/v1/voice') return Promise.resolve(handlers.voice())
    if (url === '/v1/voice/transcriptions') return Promise.resolve(handlers.transcribe(init?.body as FormData))
    if (url.endsWith('/pull')) return Promise.resolve(handlers.pull())
    if (url.startsWith('/v1/models/')) return Promise.resolve(handlers.model())
    return Promise.resolve(json({ title: 'Not found' }, 404))
  }
  const track = { stop: vi.fn() }
  const stream = { getTracks: () => [track] } as unknown as MediaStream
  const meter = { read: vi.fn(() => 0.42), close: vi.fn() }
  const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<MediaStream>>().mockResolvedValue(stream)
  const deps: VoiceDeps = {
    fetch: fetchFake,
    getUserMedia,
    MediaRecorder: FakeRecorder,
    createLevelMeter: vi.fn(() => meter),
    isSecureContext: true,
    ...options.deps,
  }
  const onTranscript = vi.fn()
  const hook = renderHook(
    ({ language }: { language: VoiceLanguage }) => useVoiceInput({ language, onTranscript, deps, tickMs: 5, pollMs: 5, maxDurationMs: options.maxDurationMs ?? 60_000 }),
    { initialProps: { language: options.language ?? 'auto' } },
  )
  const status = () => hook.result.current.state.status
  const until = (wanted: string) => waitFor(() => expect(status()).toBe(wanted))
  const callsTo = (url: string) => calls.filter((call) => call.url === url)
  return { ...hook, calls, callsTo, deps, getUserMedia, track, meter, onTranscript, status, until }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const domError = (name: string) => Object.assign(new Error(name), { name })

beforeEach(() => {
  FakeRecorder.instances = []
  FakeRecorder.supported = ['audio/webm;codecs=opus', 'audio/mp4']
})

// ── Availability ─────────────────────────────────────────────────────────────────────────────────────────

describe('availability', () => {
  it('starts by checking the service and becomes idle when voice input is ready', async () => {
    const voice = setup()
    expect(voice.status()).toBe('checking')
    await voice.until('idle')
    expect(voice.result.current.languages).toEqual(['en', 'de', 'fr', 'it'])
    expect(voice.result.current.model).toBe('whisper-large-v3-turbo')
    expect(voice.callsTo('/v1/voice')).toHaveLength(1)
  })

  it('is unavailable without asking the service when the browser cannot record', async () => {
    const voice = setup({ deps: { MediaRecorder: undefined } })
    await voice.until('unavailable')
    expect(voice.result.current.state).toMatchObject({ reason: 'unsupported_browser' })
    expect(voice.calls).toHaveLength(0)
  })

  it('names an insecure page as the reason when the microphone API is missing there', async () => {
    const voice = setup({ deps: { getUserMedia: undefined, isSecureContext: false } })
    await voice.until('unavailable')
    expect(voice.result.current.state).toMatchObject({ reason: 'insecure_context' })
  })

  it('is unavailable when the browser records in no format the service reads', async () => {
    FakeRecorder.supported = ['audio/ogg']
    const voice = setup()
    await voice.until('unavailable')
    expect(voice.result.current.state).toMatchObject({ reason: 'no_audio_format' })
    expect(voice.calls).toHaveLength(0)
  })

  it('passes on the reason and the hint of the service when it says no', async () => {
    const voice = setup({ handlers: { voice: () => json({ ...VOICE_READY, available: false, reason: 'The voice extra is not installed.', hint: 'pip install "docsight[voice]"' }) } })
    await voice.until('unavailable')
    expect(voice.result.current.state).toEqual({ status: 'unavailable', reason: 'service', detail: 'The voice extra is not installed.', hint: 'pip install "docsight[voice]"' })
  })

  it('is unavailable when the service cannot be reached, and recovers on refresh', async () => {
    let up = false
    const voice = setup({ handlers: { voice: () => (up ? json(VOICE_READY) : json({ title: 'Bad gateway' }, 502)) } })
    await voice.until('unavailable')
    expect(voice.result.current.state).toMatchObject({ reason: 'unreachable', detail: 'Bad gateway' })
    up = true
    act(() => voice.result.current.refresh())
    await voice.until('idle')
  })

  it('start does nothing while unavailable', async () => {
    const voice = setup({ deps: { MediaRecorder: undefined } })
    await voice.until('unavailable')
    act(() => voice.result.current.start())
    expect(voice.status()).toBe('unavailable')
    expect(voice.getUserMedia).not.toHaveBeenCalled()
  })
})

// ── Model consent and download ───────────────────────────────────────────────────────────────────────────

describe('speech model', () => {
  const needsModel = { ...VOICE_READY, model_installed: false }

  it('asks for consent first: nothing is downloaded and nothing is recorded before the person agrees', async () => {
    const voice = setup({ handlers: { voice: () => json(needsModel) } })
    await voice.until('needs-model')
    expect(voice.result.current.state).toEqual({ status: 'needs-model', model: 'whisper-large-v3-turbo', sizeMb: 1620 })
    act(() => voice.result.current.start())
    expect(voice.status()).toBe('needs-model')
    expect(voice.getUserMedia).not.toHaveBeenCalled()
    expect(voice.calls.filter((call) => call.method === 'POST')).toHaveLength(0)
  })

  it('after consent it starts the pull, reports progress, and becomes idle once the model is installed', async () => {
    let installed = false
    const progress: ModelStatus[] = [
      { id: 'whisper-large-v3-turbo', installed: false, pulling: true, progress_bytes: 400, total_bytes: 1600, error: null, licence: 'MIT', size_mb: 1620 },
      { id: 'whisper-large-v3-turbo', installed: false, pulling: true, progress_bytes: 1200, total_bytes: 1600, error: null, licence: 'MIT', size_mb: 1620 },
    ]
    const seen: Array<number | null> = []
    const voice = setup({
      handlers: {
        voice: () => json(installed ? VOICE_READY : needsModel),
        model: () => {
          const next = progress.shift()
          if (next) return json(next)
          installed = true
          return json(MODEL_DONE)
        },
      },
    })
    await voice.until('needs-model')
    act(() => voice.result.current.confirmModel())
    expect(voice.status()).toBe('pulling')
    await waitFor(() => {
      const state = voice.result.current.state
      if (state.status === 'pulling' && state.progressBytes !== null && !seen.includes(state.progressBytes)) seen.push(state.progressBytes)
      expect(voice.status()).toBe('idle')
    })
    expect(voice.callsTo('/v1/models/whisper-large-v3-turbo/pull').map((call) => call.method)).toEqual(['POST'])
    expect(voice.callsTo('/v1/models/whisper-large-v3-turbo').length).toBeGreaterThanOrEqual(3)
    expect(seen.every((value) => value === 400 || value === 1200)).toBe(true)
  })

  it('reports byte counts while pulling', async () => {
    const gate = deferred<Response>()
    let polls = 0
    const voice = setup({
      handlers: {
        voice: () => json(needsModel),
        model: () => {
          polls += 1
          return polls === 1 ? json({ id: 'm', installed: false, pulling: true, progress_bytes: 400, total_bytes: 1600, error: null, licence: 'MIT', size_mb: 1620 }) : gate.promise
        },
      },
    })
    await voice.until('needs-model')
    act(() => voice.result.current.confirmModel())
    await waitFor(() => expect(voice.result.current.state).toEqual({ status: 'pulling', model: 'whisper-large-v3-turbo', progressBytes: 400, totalBytes: 1600 }))
  })

  it('a failed pull is an error that can be retried', async () => {
    let attempts = 0
    let installed = false
    const voice = setup({
      handlers: {
        voice: () => json(installed ? VOICE_READY : needsModel),
        pull: () => {
          attempts += 1
          if (attempts === 1) return json({ title: 'Offline', detail: 'DOCSIGHT_OFFLINE forbids downloads.' }, 409)
          installed = true
          return json({}, 202)
        },
      },
    })
    await voice.until('needs-model')
    act(() => voice.result.current.confirmModel())
    await voice.until('error')
    expect(voice.result.current.state).toEqual({ status: 'error', code: 'model_pull_failed', detail: 'DOCSIGHT_OFFLINE forbids downloads.', retry: 'pull' })
    act(() => voice.result.current.retry())
    await voice.until('idle')
    expect(attempts).toBe(2)
  })

  it('an error reported by the model status ends the pull', async () => {
    const voice = setup({
      handlers: { voice: () => json(needsModel), model: () => json({ id: 'm', installed: false, pulling: false, progress_bytes: 10, total_bytes: 100, error: 'No space left on device.', licence: 'MIT', size_mb: 1620 }) },
    })
    await voice.until('needs-model')
    act(() => voice.result.current.confirmModel())
    await voice.until('error')
    expect(voice.result.current.state).toMatchObject({ code: 'model_pull_failed', detail: 'No space left on device.' })
  })

  it('a download that silently stops is reported, not waited for forever', async () => {
    const voice = setup({ handlers: { voice: () => json(needsModel), model: () => json({ id: 'm', installed: false, pulling: false, progress_bytes: null, total_bytes: null, error: null, licence: 'MIT', size_mb: 1620 }) } })
    await voice.until('needs-model')
    act(() => voice.result.current.confirmModel())
    await voice.until('error')
    expect(voice.callsTo('/v1/models/whisper-large-v3-turbo')).toHaveLength(3)
  })

  it('dismissing a failed pull returns to the consent step, keeping the size', async () => {
    const voice = setup({ handlers: { voice: () => json(needsModel), pull: () => json({ title: 'Nope' }, 500) } })
    await voice.until('needs-model')
    act(() => voice.result.current.confirmModel())
    await voice.until('error')
    act(() => voice.result.current.cancel())
    expect(voice.result.current.state).toEqual({ status: 'needs-model', model: 'whisper-large-v3-turbo', sizeMb: 1620 })
  })
})

// ── Recording ────────────────────────────────────────────────────────────────────────────────────────────

describe('recording', () => {
  it('asks for the microphone, then records with the first supported format', async () => {
    const permission = deferred<MediaStream>()
    const voice = setup()
    voice.getUserMedia.mockReturnValueOnce(permission.promise)
    await voice.until('idle')
    act(() => voice.result.current.start())
    expect(voice.status()).toBe('requesting')
    expect(voice.getUserMedia).toHaveBeenCalledWith({ audio: true })
    await act(async () => {
      permission.resolve({ getTracks: () => [voice.track] } as unknown as MediaStream)
      await permission.promise
    })
    await voice.until('recording')
    expect(FakeRecorder.instances).toHaveLength(1)
    expect(FakeRecorder.instances[0]!.options).toEqual({ mimeType: 'audio/webm;codecs=opus' })
    expect(FakeRecorder.instances[0]!.state).toBe('recording')
  })

  it('falls back to MP4 where WebM/Opus is not supported', async () => {
    FakeRecorder.supported = ['audio/mp4']
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    expect(FakeRecorder.instances[0]!.options).toEqual({ mimeType: 'audio/mp4' })
  })

  it('reports the live input level and the elapsed time while recording', async () => {
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await waitFor(() => expect(voice.result.current.state).toMatchObject({ status: 'recording', level: 0.42 }))
    const first = voice.result.current.state
    await waitFor(() => {
      const now = voice.result.current.state
      expect(now.status === 'recording' && first.status === 'recording' && now.elapsedMs > first.elapsedMs).toBe(true)
    })
    expect(voice.meter.read).toHaveBeenCalled()
  })

  it('clamps a level outside 0..1', async () => {
    const voice = setup()
    voice.meter.read.mockReturnValue(7)
    await voice.until('idle')
    act(() => voice.result.current.start())
    await waitFor(() => expect(voice.result.current.state).toMatchObject({ status: 'recording', level: 1 }))
  })

  it('stops by itself at the maximum duration and transcribes what it has', async () => {
    const voice = setup({ maxDurationMs: 30 })
    await voice.until('idle')
    act(() => voice.result.current.start())
    await waitFor(() => expect(voice.onTranscript).toHaveBeenCalledTimes(1))
    expect(voice.status()).toBe('idle')
  })

  it('a blocked microphone is an error with its own message, and retry asks again', async () => {
    const voice = setup()
    voice.getUserMedia.mockRejectedValueOnce(domError('NotAllowedError'))
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('error')
    expect(voice.result.current.state).toEqual({ status: 'error', code: 'permission_denied', detail: '', retry: 'record' })
    act(() => voice.result.current.retry())
    await voice.until('recording')
    expect(voice.getUserMedia).toHaveBeenCalledTimes(2)
  })

  it('tells a missing microphone from other failures', async () => {
    const missing = setup()
    missing.getUserMedia.mockRejectedValueOnce(domError('NotFoundError'))
    await missing.until('idle')
    act(() => missing.result.current.start())
    await missing.until('error')
    expect(missing.result.current.state).toMatchObject({ code: 'no_microphone' })

    const other = setup()
    other.getUserMedia.mockRejectedValueOnce(domError('AbortError'))
    await other.until('idle')
    act(() => other.result.current.start())
    await other.until('error')
    expect(other.result.current.state).toMatchObject({ code: 'recording_failed' })
  })

  it('a recorder error ends the recording, frees the microphone and transcribes nothing', async () => {
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => FakeRecorder.instances[0]!.onerror?.(new Event('error')))
    expect(voice.result.current.state).toMatchObject({ status: 'error', code: 'recording_failed' })
    expect(voice.track.stop).toHaveBeenCalled()
    expect(voice.callsTo('/v1/voice/transcriptions')).toHaveLength(0)
  })

  it('start is ignored while a recording is already running', async () => {
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.start())
    expect(FakeRecorder.instances).toHaveLength(1)
  })
})

// ── Stop, transcribe, hand over ──────────────────────────────────────────────────────────────────────────

describe('transcription', () => {
  it('posts the recording as multipart `file` with the `language`, and hands the trimmed text over once', async () => {
    const reply = deferred<Response>()
    const voice = setup({ language: 'de', handlers: { transcribe: () => reply.promise } })
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.stop())
    expect(voice.status()).toBe('transcribing')
    expect(voice.track.stop).toHaveBeenCalledTimes(1)
    expect(voice.meter.close).toHaveBeenCalledTimes(1)

    const [call] = voice.callsTo('/v1/voice/transcriptions')
    expect(call!.method).toBe('POST')
    const form = call!.body as FormData
    expect(form.get('language')).toBe('de')
    const file = form.get('file') as File
    expect(file).toBeInstanceOf(File)
    expect(file.name).toBe('dictation.webm')
    expect(file.type).toBe('audio/webm;codecs=opus')
    expect(file.size).toBeGreaterThan(0)
    expect(voice.onTranscript).not.toHaveBeenCalled()

    await act(async () => {
      reply.resolve(json(TRANSCRIPT))
      await reply.promise
    })
    await voice.until('idle')
    expect(voice.onTranscript).toHaveBeenCalledTimes(1)
    expect(voice.onTranscript).toHaveBeenCalledWith('Extract the totals.', TRANSCRIPT)
  })

  it('sends the language that is current when the recording stops', async () => {
    const voice = setup({ language: 'auto' })
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    voice.rerender({ language: 'fr' })
    act(() => voice.result.current.stop())
    await voice.until('idle')
    expect((voice.callsTo('/v1/voice/transcriptions')[0]!.body as FormData).get('language')).toBe('fr')
  })

  it('names the upload after the recorded format', async () => {
    FakeRecorder.supported = ['audio/mp4']
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.stop())
    await voice.until('idle')
    expect(((voice.callsTo('/v1/voice/transcriptions')[0]!.body as FormData).get('file') as File).name).toBe('dictation.m4a')
  })

  it('a failed transcription keeps the recording: retry posts it again without recording anew', async () => {
    let attempts = 0
    const voice = setup({
      handlers: { transcribe: () => (++attempts === 1 ? json({ title: 'Busy', detail: 'The speech engine is busy.', code: 'engine_busy' }, 503) : json(TRANSCRIPT)) },
    })
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.stop())
    await voice.until('error')
    expect(voice.result.current.state).toEqual({ status: 'error', code: 'transcription_failed', detail: 'The speech engine is busy.', retry: 'transcribe' })
    expect(voice.onTranscript).not.toHaveBeenCalled()

    act(() => voice.result.current.retry())
    await voice.until('idle')
    const posts = voice.callsTo('/v1/voice/transcriptions')
    expect(posts).toHaveLength(2)
    expect(((posts[1]!.body as FormData).get('file') as File).size).toBe(((posts[0]!.body as FormData).get('file') as File).size)
    expect(voice.getUserMedia).toHaveBeenCalledTimes(1)
    expect(voice.onTranscript).toHaveBeenCalledTimes(1)
  })

  it('an empty recording is an error and is never uploaded', async () => {
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    FakeRecorder.instances[0]!.chunks = []
    act(() => voice.result.current.stop())
    expect(voice.result.current.state).toMatchObject({ status: 'error', code: 'empty_recording', retry: 'record' })
    expect(voice.callsTo('/v1/voice/transcriptions')).toHaveLength(0)
  })

  it('a transcript without words is reported and hands nothing over', async () => {
    const voice = setup({ handlers: { transcribe: () => json({ ...TRANSCRIPT, text: '   ' }) } })
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.stop())
    await voice.until('error')
    expect(voice.result.current.state).toMatchObject({ code: 'no_speech', retry: 'record' })
    expect(voice.onTranscript).not.toHaveBeenCalled()
  })
})

// ── Cancel and clean-up ──────────────────────────────────────────────────────────────────────────────────

describe('cancel', () => {
  it('while recording: discards the audio, frees the microphone, uploads nothing', async () => {
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.cancel())
    expect(voice.status()).toBe('idle')
    expect(voice.track.stop).toHaveBeenCalled()
    expect(voice.meter.close).toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(voice.callsTo('/v1/voice/transcriptions')).toHaveLength(0)
    expect(voice.onTranscript).not.toHaveBeenCalled()
  })

  it('while the browser is asking: the microphone is released as soon as it is granted', async () => {
    const permission = deferred<MediaStream>()
    const voice = setup()
    voice.getUserMedia.mockReturnValueOnce(permission.promise)
    await voice.until('idle')
    act(() => voice.result.current.start())
    act(() => voice.result.current.cancel())
    expect(voice.status()).toBe('idle')
    await act(async () => {
      permission.resolve({ getTracks: () => [voice.track] } as unknown as MediaStream)
      await permission.promise
    })
    expect(voice.track.stop).toHaveBeenCalled()
    expect(FakeRecorder.instances).toHaveLength(0)
    expect(voice.status()).toBe('idle')
  })

  it('while transcribing: aborts the request and ignores a late reply', async () => {
    const reply = deferred<Response>()
    const voice = setup({ handlers: { transcribe: () => reply.promise } })
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    act(() => voice.result.current.stop())
    act(() => voice.result.current.cancel())
    expect(voice.status()).toBe('idle')
    expect(voice.callsTo('/v1/voice/transcriptions')[0]!.signal?.aborted).toBe(true)
    await act(async () => {
      reply.resolve(json(TRANSCRIPT))
      await reply.promise
    })
    expect(voice.onTranscript).not.toHaveBeenCalled()
    expect(voice.status()).toBe('idle')
  })

  it('dismisses an error', async () => {
    const voice = setup()
    voice.getUserMedia.mockRejectedValueOnce(domError('NotAllowedError'))
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('error')
    act(() => voice.result.current.cancel())
    expect(voice.status()).toBe('idle')
  })

  it('unmounting while recording frees the microphone and uploads nothing', async () => {
    const voice = setup()
    await voice.until('idle')
    act(() => voice.result.current.start())
    await voice.until('recording')
    voice.unmount()
    expect(voice.track.stop).toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(voice.callsTo('/v1/voice/transcriptions')).toHaveLength(0)
    expect(voice.onTranscript).not.toHaveBeenCalled()
  })
})

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────

describe('format helpers', () => {
  it('prefers Opus in WebM, then MP4', () => {
    expect(MIME_CANDIDATES).toEqual(['audio/webm;codecs=opus', 'audio/mp4'])
    FakeRecorder.supported = ['audio/webm;codecs=opus', 'audio/mp4']
    expect(pickMimeType(FakeRecorder)).toBe('audio/webm;codecs=opus')
    FakeRecorder.supported = ['audio/mp4']
    expect(pickMimeType(FakeRecorder)).toBe('audio/mp4')
    FakeRecorder.supported = []
    expect(pickMimeType(FakeRecorder)).toBeNull()
  })

  it('lets the browser choose when it cannot be asked', () => {
    class Unknowable extends FakeRecorder {}
    Object.defineProperty(Unknowable, 'isTypeSupported', { value: undefined })
    expect(pickMimeType(Unknowable)).toBe('')
  })

  it('maps a format to a file extension', () => {
    expect(extensionFor('audio/webm;codecs=opus')).toBe('webm')
    expect(extensionFor('audio/mp4')).toBe('m4a')
    expect(extensionFor('audio/ogg')).toBe('ogg')
    expect(extensionFor('')).toBe('webm')
  })
})
