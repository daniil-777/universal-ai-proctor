import { vi } from 'vitest'

import type { ModelStatus, Transcription, VoiceStatus } from '@/api/types'
import type { MediaRecorderLike, VoiceDeps } from '@/hooks/useVoiceInput'

/** A recorder that "records" a few bytes and hands them over on stop. */
export class FakeRecorder implements MediaRecorderLike {
  static instances: FakeRecorder[] = []
  static isTypeSupported = (type: string) => type === 'audio/webm;codecs=opus'
  state = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: unknown) => void) | null = null

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? ''
    FakeRecorder.instances.push(this)
  }
  start(): void {
    this.state = 'recording'
  }
  stop(): void {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['some-audio']) })
    this.onstop?.()
  }
}

export const VOICE_READY: VoiceStatus = { available: true, reason: '', hint: '', model: 'whisper-large-v3-turbo', model_installed: true, model_size_mb: 1620, languages: ['en', 'de', 'fr', 'it'] }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export interface VoiceFakeOptions {
  /** What GET /v1/voice answers. A function is asked on every call. */
  status?: VoiceStatus | (() => VoiceStatus)
  transcript?: string
  /** Successive answers of GET /v1/models/{id}; the last one repeats. */
  model?: ModelStatus[]
  getUserMedia?: VoiceDeps['getUserMedia']
}

/** Fake browser and service for the voice hook: records every request so tests can assert on them. */
export function fakeVoice(options: VoiceFakeOptions = {}) {
  FakeRecorder.instances = []
  const requests: Array<{ url: string; method: string; body: unknown }> = []
  const models = [...(options.model ?? [{ id: 'whisper-large-v3-turbo', installed: true, pulling: false, progress_bytes: 1, total_bytes: 1, error: null }])]
  const track = { stop: vi.fn() }
  const getUserMedia = options.getUserMedia ?? vi.fn(() => Promise.resolve({ getTracks: () => [track] } as unknown as MediaStream))
  const deps: VoiceDeps = {
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      requests.push({ url, method: init?.method ?? 'GET', body: init?.body ?? null })
      if (url === '/v1/voice') return Promise.resolve(json(typeof options.status === 'function' ? options.status() : (options.status ?? VOICE_READY)))
      if (url === '/v1/voice/transcriptions') {
        const reply: Transcription = { text: options.transcript ?? 'big', language: 'en', language_probability: 0.9, duration_seconds: 1, seconds: 0.1, model: 'whisper-large-v3-turbo' }
        return Promise.resolve(json(reply))
      }
      if (url.endsWith('/pull')) return Promise.resolve(json({}, 202))
      if (url.startsWith('/v1/models/')) return Promise.resolve(json(models.length > 1 ? models.shift() : models[0]))
      return Promise.resolve(json({ title: 'Not found' }, 404))
    },
    getUserMedia,
    MediaRecorder: FakeRecorder,
    createLevelMeter: () => ({ read: () => 0.5, close: () => undefined }),
    isSecureContext: true,
  }
  return { deps, requests, track, getUserMedia }
}
