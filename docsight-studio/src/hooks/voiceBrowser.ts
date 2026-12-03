import type { LevelMeter, MediaRecorderConstructor, VoiceDeps } from './voiceTypes'

/** The real browser APIs. `fetchImpl` is the Studio's API fetch, so the mock back end answers on sample data. */
export function browserVoiceDeps(fetchImpl: typeof fetch): VoiceDeps {
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
  const Recorder = (globalThis as { MediaRecorder?: MediaRecorderConstructor }).MediaRecorder
  return {
    fetch: fetchImpl,
    getUserMedia: media?.getUserMedia ? (constraints) => media.getUserMedia(constraints) : undefined,
    MediaRecorder: Recorder,
    createLevelMeter,
    isSecureContext: typeof window === 'undefined' ? false : window.isSecureContext,
  }
}

/** Input level from a Web Audio analyser: the root mean square of the waveform, scaled to 0..1. */
function createLevelMeter(stream: MediaStream): LevelMeter {
  const scope = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
  const Context = scope.AudioContext ?? scope.webkitAudioContext
  if (!Context) return { read: () => 0, close: () => undefined }
  try {
    const context = new Context()
    const source = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)
    const samples = new Uint8Array(analyser.fftSize)
    return {
      read: () => {
        analyser.getByteTimeDomainData(samples)
        let sum = 0
        for (const sample of samples) {
          const centred = (sample - 128) / 128
          sum += centred * centred
        }
        return Math.min(1, Math.sqrt(sum / samples.length) * 3.5)
      },
      close: () => {
        source.disconnect()
        void context.close()
      },
    }
  } catch {
    return { read: () => 0, close: () => undefined }
  }
}
