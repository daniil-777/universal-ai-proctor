import { useEffect, useRef, useState } from 'react'

import type { VoiceInput, VoiceState } from '@/hooks/useVoiceInput'

const NOOP = () => undefined

/** A voice controller frozen in one state, to show that state in the gallery. */
export function fixedVoice(state: VoiceState): VoiceInput {
  return { state, languages: ['en', 'de', 'fr', 'it'], model: 'whisper-large-v3-turbo', start: NOOP, stop: NOOP, cancel: NOOP, retry: NOOP, confirmModel: NOOP, refresh: NOOP }
}

/** One example of every state of the microphone, in the order a person meets them. */
export const VOICE_STATES: ReadonlyArray<{ id: string; state: VoiceState }> = [
  { id: 'unavailable', state: { status: 'unavailable', reason: 'service', detail: 'The voice extra is not installed.', hint: 'pip install "docsight[voice]"' } },
  { id: 'checking', state: { status: 'checking' } },
  { id: 'needs-model', state: { status: 'needs-model', model: 'whisper-large-v3-turbo', sizeMb: 1620 } },
  { id: 'pulling', state: { status: 'pulling', model: 'whisper-large-v3-turbo', progressBytes: 680_000_000, totalBytes: 1_620_000_000 } },
  { id: 'idle', state: { status: 'idle' } },
  { id: 'requesting', state: { status: 'requesting' } },
  { id: 'recording', state: { status: 'recording', elapsedMs: 7300, level: 0.55 } },
  { id: 'transcribing', state: { status: 'transcribing' } },
  { id: 'error', state: { status: 'error', code: 'permission_denied', detail: '', retry: 'record' } },
]

/**
 * A scripted microphone for the gallery: it walks through asking, recording with a moving level, and
 * transcribing, then hands over a sample sentence. No microphone, no network.
 */
export function useScriptedVoice(onTranscript: (text: string) => void, sample: string): VoiceInput {
  const [state, setState] = useState<VoiceState>({ status: 'idle' })
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const ticker = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const onTranscriptRef = useRef(onTranscript)
  useEffect(() => {
    onTranscriptRef.current = onTranscript
  })

  const clear = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    clearInterval(ticker.current)
  }
  useEffect(() => clear, [])

  const start = () => {
    clear()
    setState({ status: 'requesting' })
    timers.current.push(
      setTimeout(() => {
        const startedAt = Date.now()
        setState({ status: 'recording', elapsedMs: 0, level: 0 })
        ticker.current = setInterval(() => {
          const elapsedMs = Date.now() - startedAt
          // A speech-like envelope: two overlapping rhythms, never silent, never clipped.
          const level = 0.35 + 0.3 * Math.abs(Math.sin(elapsedMs / 180)) + 0.25 * Math.abs(Math.sin(elapsedMs / 67))
          setState({ status: 'recording', elapsedMs, level: Math.min(1, level) })
        }, 100)
      }, 700),
    )
  }
  const stop = () => {
    clear()
    setState({ status: 'transcribing' })
    timers.current.push(
      setTimeout(() => {
        setState({ status: 'idle' })
        onTranscriptRef.current(sample)
      }, 1400),
    )
  }
  const cancel = () => {
    clear()
    setState({ status: 'idle' })
  }
  return { state, languages: ['en', 'de', 'fr', 'it'], model: 'whisper-large-v3-turbo', start, stop, cancel, retry: start, confirmModel: NOOP, refresh: NOOP }
}

const MODEL = 'whisper-large-v3-turbo'
const MODEL_BYTES = 1_620_000_000

/**
 * A scripted model download for the gallery: consent, then about four seconds of progress, then ready.
 * After a pause it returns to the start so the flow can be watched again. Nothing is downloaded.
 */
export function useScriptedModelPull(): VoiceInput {
  const [state, setState] = useState<VoiceState>({ status: 'needs-model', model: MODEL, sizeMb: MODEL_BYTES / 1_000_000 })
  const ticker = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(
    () => () => {
      clearInterval(ticker.current)
      clearTimeout(reset.current)
    },
    [],
  )
  const confirmModel = () => {
    let done = 0
    clearInterval(ticker.current)
    setState({ status: 'pulling', model: MODEL, progressBytes: 0, totalBytes: MODEL_BYTES })
    ticker.current = setInterval(() => {
      done += MODEL_BYTES / 28
      if (done < MODEL_BYTES) {
        setState({ status: 'pulling', model: MODEL, progressBytes: done, totalBytes: MODEL_BYTES })
        return
      }
      clearInterval(ticker.current)
      setState({ status: 'idle' })
      reset.current = setTimeout(() => setState({ status: 'needs-model', model: MODEL, sizeMb: MODEL_BYTES / 1_000_000 }), 4000)
    }, 150)
  }
  return { state, languages: ['en', 'de', 'fr', 'it'], model: MODEL, start: NOOP, stop: NOOP, cancel: NOOP, retry: confirmModel, confirmModel, refresh: NOOP }
}
