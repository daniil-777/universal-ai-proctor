import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { en, type MessageKey } from './en'

export type { MessageKey }

export type Catalogue = Record<MessageKey, string>

/**
 * Locales with a catalogue. English is the source language and ships in the first chunk; every other locale
 * is its own chunk, fetched from the Studio's own origin when it is chosen. French and Italian follow by
 * adding fr.ts and it.ts and one line each here.
 */
const loaders = {
  en: () => Promise.resolve(en as Catalogue),
  de: () => import('./de').then((module) => module.de),
} satisfies Record<string, () => Promise<Catalogue>>

export type Locale = keyof typeof loaders
export const locales: ReadonlyArray<{ id: Locale; name: string }> = [
  { id: 'en', name: 'English' },
  { id: 'de', name: 'Deutsch' },
]

const loaded: Partial<Record<Locale, Catalogue>> = { en }

/** Makes a catalogue available without a request: used by tests and by loadLocale. */
export function registerCatalogue(locale: Locale, catalogue: Catalogue): void {
  loaded[locale] = catalogue
}

/** Fetches the catalogue of a locale unless it is already there. */
export async function loadLocale(locale: Locale): Promise<void> {
  if (!loaded[locale]) registerCatalogue(locale, await loaders[locale]())
}

type Params = Record<string, string | number>

function detectLocale(): Locale {
  const preferred = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0]
    if (base && base in loaders) return base as Locale
  }
  return 'en'
}

interface LocaleState {
  locale: Locale
  /** Switches the language. The catalogue is loaded first, so text never falls back to English in between. */
  setLocale: (locale: Locale) => Promise<void>
}

export const useLocaleStore = create<LocaleState>()(
  persist(
    (set) => ({
      locale: detectLocale(),
      setLocale: async (locale) => {
        await loadLocale(locale)
        set({ locale })
      },
    }),
    { name: 'docsight.studio.locale', partialize: (state) => ({ locale: state.locale }) },
  ),
)

/** Call once before the first render: loads the catalogue of the remembered or detected locale. */
export async function initLocale(): Promise<void> {
  const { locale } = useLocaleStore.getState()
  try {
    await loadLocale(locale)
  } catch {
    // The catalogue could not be fetched: English is always there.
    useLocaleStore.setState({ locale: 'en' })
  }
}

/**
 * Looks a message up in one locale and fills its {placeholders}.
 * A plural pair is written "one | many" and chosen by the `count` parameter.
 * A locale whose catalogue is not loaded yet reads as English.
 */
export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  let template: string = loaded[locale]?.[key] ?? en[key]
  if (params && typeof params.count === 'number' && template.includes(' | ')) {
    const [one, many] = template.split(' | ')
    template = (params.count === 1 ? one : many) ?? template
  }
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match))
}

/** The tiny helper: translate in the current locale. Outside React; components use useT(). */
export function t(key: MessageKey, params?: Params): string {
  return translate(useLocaleStore.getState().locale, key, params)
}

export type Translate = (key: MessageKey, params?: Params) => string

/** t() bound to the current locale; re-renders the caller when the locale changes. */
export function useT(): Translate {
  const locale = useLocaleStore((state) => state.locale)
  return (key, params) => translate(locale, key, params)
}

export function useLocale(): Locale {
  return useLocaleStore((state) => state.locale)
}
