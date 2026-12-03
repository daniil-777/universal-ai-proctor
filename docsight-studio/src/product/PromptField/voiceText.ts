import type { VoiceLanguage } from '@/api/types'
import type { VoiceErrorCode, VoiceState } from '@/hooks/useVoiceInput'
import type { MessageKey, Translate } from '@/i18n'

export const VOICE_LANGUAGES: ReadonlyArray<{ id: VoiceLanguage; name: string | null }> = [
  { id: 'auto', name: null },
  { id: 'en', name: 'English' },
  { id: 'de', name: 'Deutsch' },
  { id: 'fr', name: 'Français' },
  { id: 'it', name: 'Italiano' },
]

const ERROR_KEYS: Record<VoiceErrorCode, MessageKey> = {
  permission_denied: 'voice.error.permissionDenied',
  no_microphone: 'voice.error.noMicrophone',
  recording_failed: 'voice.error.recordingFailed',
  empty_recording: 'voice.error.emptyRecording',
  no_speech: 'voice.error.noSpeech',
  transcription_failed: 'voice.error.transcriptionFailed',
  model_pull_failed: 'voice.error.modelPullFailed',
}

/** Why voice input is off, in the person's language; the service's own reason and hint when it gave one. */
export function unavailableText(state: Extract<VoiceState, { status: 'unavailable' }>, t: Translate): string {
  if (state.reason === 'service') return [state.detail || t('voice.unavailable.service'), state.hint].filter(Boolean).join(' ')
  const keys = {
    unreachable: 'voice.unavailable.unreachable',
    insecure_context: 'voice.unavailable.insecureContext',
    unsupported_browser: 'voice.unavailable.unsupportedBrowser',
    no_audio_format: 'voice.unavailable.noAudioFormat',
  } as const
  return t(keys[state.reason])
}

export function voiceErrorText(state: Extract<VoiceState, { status: 'error' }>, t: Translate): string {
  return [t(ERROR_KEYS[state.code]), state.detail].filter(Boolean).join(' ')
}
