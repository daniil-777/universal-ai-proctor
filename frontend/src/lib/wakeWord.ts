// wakeWord.ts — the constant-listening wake-word gate.
//
// Only utterances that START with a wake word are treated as questions; everything
// else the microphone picks up is dropped silently. Browser recognisers rarely hand
// back a clean "hey": real transcripts read "hay", "hei", "heu", "hai", "hiya",
// "hallo", carry a leading filler ("uh hey", "okay hi") or glue the greeting to
// earlier speech in continuous mode. The gate accepts those phonetic variants and up
// to two leading fillers while rejecting obvious non-greetings ("high pressure",
// "he is moving", a "hey" in the middle of a sentence).

/** Phonetic variants recognisers return for an English greeting. */
export const WAKE_WORDS = [
  "hey", "hay", "hei", "hej", "heh", "he", "heu",
  "hi", "hai", "hy", "hiya",
  "hello", "hallo", "hullo",
] as const;
/** Up to two of these may precede the wake word ("uh hey", "okay so hi"). */
export const FILLER_WORDS = [
  "uh", "um", "umm", "uhm", "er", "erm", "ah", "oh",
  "okay", "ok", "so", "well", "and", "hmm", "hm",
] as const;
/** Optional assistant name after the greeting: "hey Cueveris, …". */
export const ASSISTANT_NAMES = ["cueveris", "assistant", "guide", "guardian", "oracle", "there"] as const;
/** Extra greetings when the UI or browser language is German or Russian. */
const LOCALE_WAKE: Record<string, readonly string[]> = {
  de: ["hallo", "hey", "hi"],
  ru: ["привет", "эй"],
};
/** "he" is a pronoun: accept it only before a pause, a name or a question word. */
const WEAK = new Set(["he"]);
const QUESTION_WORDS = new Set([
  "what", "what's", "whats", "which", "where", "where's", "when", "why",
  "how", "how's", "who", "who's", "whose",
]);
/** Too ambiguous to accept mid-utterance (barge-in / continuous-mode search). */
const MID_UTTERANCE_EXCLUDED = new Set(["he", "heh", "hay", "hy"]);
const FILLERS = new Set<string>(FILLER_WORDS);
const NAMES = new Set<string>(ASSISTANT_NAMES);

export interface WakeOptions {
  /** BCP-47 language tags (UI first, then browser); de / ru add local greetings. */
  languages?: readonly (string | undefined | null)[];
}

const cache = new Map<string, Set<string>>();
export function wakeWordsFor(languages: WakeOptions["languages"] = []): Set<string> {
  const extra = [...new Set(languages.map((l) => (l || "").slice(0, 2).toLowerCase()))]
    .filter((l) => LOCALE_WAKE[l])
    .sort();
  const key = extra.join(",");
  let words = cache.get(key);
  if (!words) {
    words = new Set<string>([...WAKE_WORDS, ...extra.flatMap((l) => LOCALE_WAKE[l])]);
    cache.set(key, words);
  }
  return words;
}

interface Token { word: string; start: number; end: number }
const TOKEN = /[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu;
function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN))
    out.push({
      word: m[0].toLowerCase().replace("’", "'"),
      start: m.index!,
      end: m.index! + m[0].length,
    });
  return out;
}
const PAUSE = /[,.;:!?…—–-]/;

/**
 * Match a greeting starting at token `i` (after up to `maxFillers` fillers).
 * Returns the wake token index and the character offset where the question begins.
 */
function matchAt(
  text: string,
  toks: Token[],
  i: number,
  words: Set<string>,
  maxFillers: number,
): { wake: number; end: number } | null {
  let j = i;
  for (let f = 0; f < maxFillers && j < toks.length && FILLERS.has(toks[j].word) && !words.has(toks[j].word); f++) j++;
  const wake = toks[j];
  if (!wake || !words.has(wake.word)) return null;
  const next = toks[j + 1];
  const named = !!next && NAMES.has(next.word);
  if (WEAK.has(wake.word) && !named && next) {
    const paused = PAUSE.test(text.slice(wake.end, next.start));
    if (!paused && !QUESTION_WORDS.has(next.word)) return null;
  }
  return { wake: j, end: named ? next.end : wake.end };
}
const remainder = (text: string, end: number) =>
  text.slice(end).replace(/^[\s,.;:!?…\-—–]+/, "").trim();

/**
 * If `text` starts with a wake word (after at most two fillers), return the remainder
 * (the actual question) trimmed; otherwise null (caller drops the utterance). A bare
 * greeting ("hey?") returns "" so the caller can stay armed for the question.
 */
export function stripWakeWord(text: string, opts?: WakeOptions): string | null {
  const source = text || "";
  const toks = tokenize(source);
  if (!toks.length) return null;
  const m = matchAt(source, toks, 0, wakeWordsFor(opts?.languages), 2);
  return m ? remainder(source, m.end) : null;
}

/** True when the (possibly partial) transcript already begins with a wake word. */
export function startsWithWakeWord(text: string, opts?: WakeOptions): boolean {
  return stripWakeWord(text, opts) !== null;
}

/**
 * Continuous mode glues a greeting to earlier speech ("…that's fine. Hey what is
 * next"). Accept a wake word mid-utterance only where it clearly opens a new
 * sentence (after . ! ?) or addresses the assistant by name ("… hey Cueveris what is
 * next"). Returns the question after the LAST such greeting, or null.
 */
export function findWakeWordAfterBoundary(text: string, opts?: WakeOptions): string | null {
  const source = text || "";
  const toks = tokenize(source);
  const words = wakeWordsFor(opts?.languages);
  let found: number | null = null;
  for (let i = 1; i < toks.length; i++) {
    const boundary = /[.!?…]/.test(source.slice(toks[i - 1].end, toks[i].start));
    const m = matchAt(source, toks, i, words, boundary ? 2 : 0);
    if (!m) continue;
    const named = NAMES.has(toks[m.wake + 1]?.word ?? "");
    if (named || (boundary && !MID_UTTERANCE_EXCLUDED.has(toks[m.wake].word)))
      found = m.end;
  }
  return found === null ? null : remainder(source, found);
}

/**
 * Lenient variant for BARGE-IN while the app itself is speaking: the recognizer's
 * open utterance may already contain transcribed TTS audio before the user says
 * "Hey…", so the wake word won't be at the start. Find the LAST unambiguous wake
 * word anywhere and return what follows it. Only use while TTS playback is active —
 * in a quiet room the start-of-utterance rule stays authoritative.
 */
export function findWakeWordAnywhere(text: string, opts?: WakeOptions): string | null {
  const source = text || "";
  const toks = tokenize(source);
  const words = wakeWordsFor(opts?.languages);
  for (let i = toks.length - 1; i >= 0; i--) {
    if (MID_UTTERANCE_EXCLUDED.has(toks[i].word)) continue;
    const m = matchAt(source, toks, i, words, 0);
    if (m) return remainder(source, m.end);
  }
  return null;
}

/** First alternative that passes the gate, else the recogniser's top hypothesis. */
export function pickWakeAlternative(
  alternatives: readonly string[],
  passes: (text: string) => boolean,
): string {
  return alternatives.find((alt) => alt && passes(alt)) ?? alternatives[0] ?? "";
}
