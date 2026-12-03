/**
 * The languages of a document from how often their most common words appear: `stages/assemble_text.py`
 * `languages`, with the defaults of the assemble stage (`language_min_hits` 3, `language_min_share` 0.3).
 */
import { LETTER, casefold } from './py'

/** `STOPWORDS`: the most frequent short words of each language. */
const STOPWORDS: Readonly<Record<string, readonly string[]>> = {
  en: ('the and of to in is for on with that this are be by as at from or it an was we you your our not have will ' +
    'please').split(' '),
  de: ('der die das und ist nicht mit den dem des ein eine einer zu von für auf im bei sie wir ihr bitte oder aus ' +
    'nach wird werden').split(' '),
  fr: 'le la les et est des du un une pour dans sur au aux avec par que qui ne pas nous vous votre est sont veuillez'
    .split(' '),
  it: 'il lo la gli le di del della dei e è per con su nel nella una uno che non sono al alla dal vi si siete'
    .split(' '),
}

/** Each common word with the one language it belongs to; null for a word two languages share. */
const OWNER: ReadonlyMap<string, string | null> = (() => {
  const owner = new Map<string, string | null>()
  for (const [language, words] of Object.entries(STOPWORDS)) {
    for (const word of new Set(words)) owner.set(word, owner.has(word) ? null : language)
  }
  return owner
})()

const WORDS = new RegExp(`${LETTER}+`, 'gu')
const MIN_HITS = 3
const MIN_SHARE = 0.3

/** `languages`: the languages of the texts, the most frequent first; empty when none has enough common words. */
export function detectLanguages(texts: readonly string[]): string[] {
  const hits = new Map(Object.keys(STOPWORDS).map((language) => [language, 0]))
  for (const text of texts) {
    for (const word of casefold(text).match(WORDS) ?? []) {
      const known = OWNER.get(word)
      if (known !== null && known !== undefined) hits.set(known, (hits.get(known) ?? 0) + 1)
    }
  }
  const best = Math.max(0, ...hits.values())
  if (best < MIN_HITS) return []
  return [...hits].filter(([, count]) => count >= MIN_HITS && count >= MIN_SHARE * best)
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
    .map(([language]) => language)
}
