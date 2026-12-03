import { useCallback, useState } from 'react'

import type { VoiceLanguage } from '@/api/types'

import { VOICE_LANGUAGES } from './voiceText'

/**
 * Where the dictation language the person picked last is kept, so that the next visit starts with it. A request
 * that names its language is transcribed in about half the time, because the server skips detecting it
 * (docs/evidence/voice.md, section 3). Auto stays one of the choices; it is remembered like any other.
 */
export const VOICE_LANGUAGE_KEY = 'docsight.studio.voice.language'

/** The language picked last; Auto when none was, or when what is stored is not one of the choices. */
export function storedVoiceLanguage(): VoiceLanguage {
  try {
    const stored = localStorage.getItem(VOICE_LANGUAGE_KEY)
    return VOICE_LANGUAGES.find((item) => item.id === stored)?.id ?? 'auto'
  } catch {
    return 'auto' // the browser refuses storage (a policy, some private windows): start from Auto
  }
}

/** The state of the language chip: it starts from the language picked last and remembers every new pick. */
export function useVoiceLanguage(): [VoiceLanguage, (language: VoiceLanguage) => void] {
  const [language, setLanguage] = useState<VoiceLanguage>(storedVoiceLanguage)
  const choose = useCallback((next: VoiceLanguage) => {
    setLanguage(next)
    try {
      localStorage.setItem(VOICE_LANGUAGE_KEY, next)
    } catch {
      // Not kept: the pick still holds until the page is closed.
    }
  }, [])
  return [language, choose]
}
