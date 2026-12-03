/**
 * What Python's `str` and `re` do that JavaScript does differently, so that the port matches character for character.
 *
 * - Python's `\w` is Unicode (letters and numbers and `_`); JavaScript's is ASCII. `WORD` is the Python class.
 * - Python's `\b` is a Unicode word boundary; ports write it as look-arounds on `WORD`.
 * - Python's `\s` and `str.split()` / `str.strip()` know the characters of `str.isspace()`; `WS` is that class.
 * - `str.casefold()` folds more than `toLowerCase()` (ß, ſ, µ, final sigma, ligatures, Cherokee): `casefold` has
 *   the table of every difference, generated from Python's `unicodedata`.
 * - `round(x, n)` and `f"{x:.nf}"` round the exact binary value half to even; `pyRound` and `pyFixed` do the same.
 */

/** Python `\w` (str patterns): letters, numbers and the underscore. */
export const WORD = '[\\p{L}\\p{N}_]'
/** Python `[^\W\d_]`: `\w` without decimal digits and `_`, so letters and the other numerals (²,  ½). */
export const LETTER = '[\\p{L}\\p{Nl}\\p{No}]'
/** Python `\s` for str patterns: the characters of `str.isspace()`. */
export const WS = '[\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]'

const WS_ONE = new RegExp(`^${WS}$`, 'u')
const WS_RUN = new RegExp(`${WS}+`, 'gu')
const WS_LEAD = new RegExp(`^${WS}+`, 'u')
const WS_TAIL = new RegExp(`${WS}+$`, 'u')
const WORD_ONE = new RegExp(`^${WORD}$`, 'u')
const DIGIT_ONE = /^\p{Nd}$/u
// Characters with Numeric_Type=Digit that are not decimal digits: superscripts, subscripts, circled digits.
const OTHER_DIGITS = /^[\u00b2-\u00b3\u00b9\u1369-\u1371\u19da\u2070\u2074-\u2079\u2080-\u2089\u2460-\u2468\u2474-\u247c\u2488-\u2490\u24ea\u24f5-\u24fd\u24ff\u2776-\u277e\u2780-\u2788\u278a-\u2792\u{10a40}-\u{10a43}\u{10e60}-\u{10e68}\u{11052}-\u{1105a}\u{1f100}-\u{1f10a}]$/u
const ALPHA_ONE = /^\p{L}$/u
const NUMERIC_ONE = /^\p{N}$/u

/** Python `str.isspace()` for one character. */
export function isSpace(ch: string): boolean {
  return WS_ONE.test(ch)
}

/** Python `str.strip()` without arguments. */
export function strip(text: string): string {
  return text.replace(WS_LEAD, '').replace(WS_TAIL, '')
}

/** Python `str.lstrip()` without arguments. */
export function lstrip(text: string): string {
  return text.replace(WS_LEAD, '')
}

/** Python `str.rstrip()` without arguments. */
export function rstrip(text: string): string {
  return text.replace(WS_TAIL, '')
}

/** Python `str.split()` without arguments: runs of whitespace part the words, none is empty. */
export function splitWords(text: string): string[] {
  const trimmed = strip(text)
  return trimmed ? trimmed.split(WS_RUN) : []
}

/** Python `re.sub(r"\s+", " ", text)`. */
export function collapseSpaces(text: string): string {
  return text.replace(WS_RUN, ' ')
}

/** Python `str.isdigit()` for one character (decimal digits and the other digits, such as ²). */
export function isDigitChar(ch: string): boolean {
  return DIGIT_ONE.test(ch) || OTHER_DIGITS.test(ch)
}

/** Python `str.isdigit()`: every character is a digit, and there is one. */
export function isDigits(text: string): boolean {
  const chars = [...text]
  return chars.length > 0 && chars.every(isDigitChar)
}

/** Python `str.isalpha()` for one character. */
export function isAlphaChar(ch: string): boolean {
  return ALPHA_ONE.test(ch)
}

/** Python `str.isalnum()` for one character. */
export function isAlnumChar(ch: string): boolean {
  return ALPHA_ONE.test(ch) || NUMERIC_ONE.test(ch)
}

/** Python `str.isalpha()`: every character is a letter, and there is one. */
export function isAlpha(text: string): boolean {
  const chars = [...text]
  return chars.length > 0 && chars.every(isAlphaChar)
}

/** Python `\w` for one character. */
export function isWordChar(ch: string): boolean {
  return WORD_ONE.test(ch)
}

/** Python `str.isupper()`: there is a cased character and every cased one is upper case. */
export function isUpper(text: string): boolean {
  let cased = false
  for (const ch of text) {
    const lower = ch.toLowerCase()
    const upper = ch.toUpperCase()
    if (lower === upper) continue
    if (ch !== upper) return false
    cased = true
  }
  return cased
}

/** Python `str.islower()` for one character. */
export function isLowerChar(ch: string): boolean {
  return ch !== ch.toUpperCase() && ch === ch.toLowerCase()
}

/** Python `str.isascii()` for one character. */
export function isAsciiChar(ch: string): boolean {
  return ch.length === 1 && ch.charCodeAt(0) < 128
}

// Generated from Python's unicodedata: every character whose casefold() differs from lower(), with Σ, whose
// lower case depends on context in JavaScript (final sigma) but never in casefold().
const FOLDS: Record<string, string> = {
  '\u00b5': '\u03bc', '\u00df': 'ss', '\u0149': '\u02bcn', '\u017f': 's', '\u01f0': 'j\u030c', '\u0345': '\u03b9',
  '\u0390': '\u03b9\u0308\u0301', '\u03a3': '\u03c3', '\u03b0': '\u03c5\u0308\u0301', '\u03c2': '\u03c3',
  '\u03d0': '\u03b2', '\u03d1': '\u03b8', '\u03d5': '\u03c6', '\u03d6': '\u03c0', '\u03f0': '\u03ba',
  '\u03f1': '\u03c1', '\u03f5': '\u03b5', '\u0587': '\u0565\u0582', '\u13a0': '\u13a0', '\u13a1': '\u13a1',
  '\u13a2': '\u13a2', '\u13a3': '\u13a3', '\u13a4': '\u13a4', '\u13a5': '\u13a5', '\u13a6': '\u13a6',
  '\u13a7': '\u13a7', '\u13a8': '\u13a8', '\u13a9': '\u13a9', '\u13aa': '\u13aa', '\u13ab': '\u13ab',
  '\u13ac': '\u13ac', '\u13ad': '\u13ad', '\u13ae': '\u13ae', '\u13af': '\u13af', '\u13b0': '\u13b0',
  '\u13b1': '\u13b1', '\u13b2': '\u13b2', '\u13b3': '\u13b3', '\u13b4': '\u13b4', '\u13b5': '\u13b5',
  '\u13b6': '\u13b6', '\u13b7': '\u13b7', '\u13b8': '\u13b8', '\u13b9': '\u13b9', '\u13ba': '\u13ba',
  '\u13bb': '\u13bb', '\u13bc': '\u13bc', '\u13bd': '\u13bd', '\u13be': '\u13be', '\u13bf': '\u13bf',
  '\u13c0': '\u13c0', '\u13c1': '\u13c1', '\u13c2': '\u13c2', '\u13c3': '\u13c3', '\u13c4': '\u13c4',
  '\u13c5': '\u13c5', '\u13c6': '\u13c6', '\u13c7': '\u13c7', '\u13c8': '\u13c8', '\u13c9': '\u13c9',
  '\u13ca': '\u13ca', '\u13cb': '\u13cb', '\u13cc': '\u13cc', '\u13cd': '\u13cd', '\u13ce': '\u13ce',
  '\u13cf': '\u13cf', '\u13d0': '\u13d0', '\u13d1': '\u13d1', '\u13d2': '\u13d2', '\u13d3': '\u13d3',
  '\u13d4': '\u13d4', '\u13d5': '\u13d5', '\u13d6': '\u13d6', '\u13d7': '\u13d7', '\u13d8': '\u13d8',
  '\u13d9': '\u13d9', '\u13da': '\u13da', '\u13db': '\u13db', '\u13dc': '\u13dc', '\u13dd': '\u13dd',
  '\u13de': '\u13de', '\u13df': '\u13df', '\u13e0': '\u13e0', '\u13e1': '\u13e1', '\u13e2': '\u13e2',
  '\u13e3': '\u13e3', '\u13e4': '\u13e4', '\u13e5': '\u13e5', '\u13e6': '\u13e6', '\u13e7': '\u13e7',
  '\u13e8': '\u13e8', '\u13e9': '\u13e9', '\u13ea': '\u13ea', '\u13eb': '\u13eb', '\u13ec': '\u13ec',
  '\u13ed': '\u13ed', '\u13ee': '\u13ee', '\u13ef': '\u13ef', '\u13f0': '\u13f0', '\u13f1': '\u13f1',
  '\u13f2': '\u13f2', '\u13f3': '\u13f3', '\u13f4': '\u13f4', '\u13f5': '\u13f5', '\u13f8': '\u13f0',
  '\u13f9': '\u13f1', '\u13fa': '\u13f2', '\u13fb': '\u13f3', '\u13fc': '\u13f4', '\u13fd': '\u13f5',
  '\u1c80': '\u0432', '\u1c81': '\u0434', '\u1c82': '\u043e', '\u1c83': '\u0441', '\u1c84': '\u0442',
  '\u1c85': '\u0442', '\u1c86': '\u044a', '\u1c87': '\u0463', '\u1c88': '\ua64b', '\u1e96': 'h\u0331',
  '\u1e97': 't\u0308', '\u1e98': 'w\u030a', '\u1e99': 'y\u030a', '\u1e9a': 'a\u02be', '\u1e9b': '\u1e61',
  '\u1e9e': 'ss', '\u1f50': '\u03c5\u0313', '\u1f52': '\u03c5\u0313\u0300', '\u1f54': '\u03c5\u0313\u0301',
  '\u1f56': '\u03c5\u0313\u0342', '\u1f80': '\u1f00\u03b9', '\u1f81': '\u1f01\u03b9', '\u1f82': '\u1f02\u03b9',
  '\u1f83': '\u1f03\u03b9', '\u1f84': '\u1f04\u03b9', '\u1f85': '\u1f05\u03b9', '\u1f86': '\u1f06\u03b9',
  '\u1f87': '\u1f07\u03b9', '\u1f88': '\u1f00\u03b9', '\u1f89': '\u1f01\u03b9', '\u1f8a': '\u1f02\u03b9',
  '\u1f8b': '\u1f03\u03b9', '\u1f8c': '\u1f04\u03b9', '\u1f8d': '\u1f05\u03b9', '\u1f8e': '\u1f06\u03b9',
  '\u1f8f': '\u1f07\u03b9', '\u1f90': '\u1f20\u03b9', '\u1f91': '\u1f21\u03b9', '\u1f92': '\u1f22\u03b9',
  '\u1f93': '\u1f23\u03b9', '\u1f94': '\u1f24\u03b9', '\u1f95': '\u1f25\u03b9', '\u1f96': '\u1f26\u03b9',
  '\u1f97': '\u1f27\u03b9', '\u1f98': '\u1f20\u03b9', '\u1f99': '\u1f21\u03b9', '\u1f9a': '\u1f22\u03b9',
  '\u1f9b': '\u1f23\u03b9', '\u1f9c': '\u1f24\u03b9', '\u1f9d': '\u1f25\u03b9', '\u1f9e': '\u1f26\u03b9',
  '\u1f9f': '\u1f27\u03b9', '\u1fa0': '\u1f60\u03b9', '\u1fa1': '\u1f61\u03b9', '\u1fa2': '\u1f62\u03b9',
  '\u1fa3': '\u1f63\u03b9', '\u1fa4': '\u1f64\u03b9', '\u1fa5': '\u1f65\u03b9', '\u1fa6': '\u1f66\u03b9',
  '\u1fa7': '\u1f67\u03b9', '\u1fa8': '\u1f60\u03b9', '\u1fa9': '\u1f61\u03b9', '\u1faa': '\u1f62\u03b9',
  '\u1fab': '\u1f63\u03b9', '\u1fac': '\u1f64\u03b9', '\u1fad': '\u1f65\u03b9', '\u1fae': '\u1f66\u03b9',
  '\u1faf': '\u1f67\u03b9', '\u1fb2': '\u1f70\u03b9', '\u1fb3': '\u03b1\u03b9', '\u1fb4': '\u03ac\u03b9',
  '\u1fb6': '\u03b1\u0342', '\u1fb7': '\u03b1\u0342\u03b9', '\u1fbc': '\u03b1\u03b9', '\u1fbe': '\u03b9',
  '\u1fc2': '\u1f74\u03b9', '\u1fc3': '\u03b7\u03b9', '\u1fc4': '\u03ae\u03b9', '\u1fc6': '\u03b7\u0342',
  '\u1fc7': '\u03b7\u0342\u03b9', '\u1fcc': '\u03b7\u03b9', '\u1fd2': '\u03b9\u0308\u0300',
  '\u1fd3': '\u03b9\u0308\u0301', '\u1fd6': '\u03b9\u0342', '\u1fd7': '\u03b9\u0308\u0342',
  '\u1fe2': '\u03c5\u0308\u0300', '\u1fe3': '\u03c5\u0308\u0301', '\u1fe4': '\u03c1\u0313', '\u1fe6': '\u03c5\u0342',
  '\u1fe7': '\u03c5\u0308\u0342', '\u1ff2': '\u1f7c\u03b9', '\u1ff3': '\u03c9\u03b9', '\u1ff4': '\u03ce\u03b9',
  '\u1ff6': '\u03c9\u0342', '\u1ff7': '\u03c9\u0342\u03b9', '\u1ffc': '\u03c9\u03b9', '\uab70': '\u13a0',
  '\uab71': '\u13a1', '\uab72': '\u13a2', '\uab73': '\u13a3', '\uab74': '\u13a4', '\uab75': '\u13a5',
  '\uab76': '\u13a6', '\uab77': '\u13a7', '\uab78': '\u13a8', '\uab79': '\u13a9', '\uab7a': '\u13aa',
  '\uab7b': '\u13ab', '\uab7c': '\u13ac', '\uab7d': '\u13ad', '\uab7e': '\u13ae', '\uab7f': '\u13af',
  '\uab80': '\u13b0', '\uab81': '\u13b1', '\uab82': '\u13b2', '\uab83': '\u13b3', '\uab84': '\u13b4',
  '\uab85': '\u13b5', '\uab86': '\u13b6', '\uab87': '\u13b7', '\uab88': '\u13b8', '\uab89': '\u13b9',
  '\uab8a': '\u13ba', '\uab8b': '\u13bb', '\uab8c': '\u13bc', '\uab8d': '\u13bd', '\uab8e': '\u13be',
  '\uab8f': '\u13bf', '\uab90': '\u13c0', '\uab91': '\u13c1', '\uab92': '\u13c2', '\uab93': '\u13c3',
  '\uab94': '\u13c4', '\uab95': '\u13c5', '\uab96': '\u13c6', '\uab97': '\u13c7', '\uab98': '\u13c8',
  '\uab99': '\u13c9', '\uab9a': '\u13ca', '\uab9b': '\u13cb', '\uab9c': '\u13cc', '\uab9d': '\u13cd',
  '\uab9e': '\u13ce', '\uab9f': '\u13cf', '\uaba0': '\u13d0', '\uaba1': '\u13d1', '\uaba2': '\u13d2',
  '\uaba3': '\u13d3', '\uaba4': '\u13d4', '\uaba5': '\u13d5', '\uaba6': '\u13d6', '\uaba7': '\u13d7',
  '\uaba8': '\u13d8', '\uaba9': '\u13d9', '\uabaa': '\u13da', '\uabab': '\u13db', '\uabac': '\u13dc',
  '\uabad': '\u13dd', '\uabae': '\u13de', '\uabaf': '\u13df', '\uabb0': '\u13e0', '\uabb1': '\u13e1',
  '\uabb2': '\u13e2', '\uabb3': '\u13e3', '\uabb4': '\u13e4', '\uabb5': '\u13e5', '\uabb6': '\u13e6',
  '\uabb7': '\u13e7', '\uabb8': '\u13e8', '\uabb9': '\u13e9', '\uabba': '\u13ea', '\uabbb': '\u13eb',
  '\uabbc': '\u13ec', '\uabbd': '\u13ed', '\uabbe': '\u13ee', '\uabbf': '\u13ef', '\ufb00': 'ff', '\ufb01': 'fi',
  '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\ufb05': 'st', '\ufb06': 'st', '\ufb13': '\u0574\u0576',
  '\ufb14': '\u0574\u0565', '\ufb15': '\u0574\u056b', '\ufb16': '\u057e\u0576', '\ufb17': '\u0574\u056d',
}
const FOLD_KEYS = Object.keys(FOLDS).map((key) => `\\u{${(key.codePointAt(0) ?? 0).toString(16)}}`).join('')
const FOLDABLE = new RegExp(`[${FOLD_KEYS}]|[^${FOLD_KEYS}]+`, 'gu')
const ASCII = /^\p{ASCII}*$/u

/** Python `str.casefold()`: the full case folding, character by character. */
export function casefold(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase()
  return text.replace(FOLDABLE, (part) => FOLDS[part] ?? part.toLowerCase())
}

/** Python `len(text)`: code points, not UTF-16 units. */
export function pyLen(text: string): number {
  let count = 0
  for (const _ of text) count += 1
  return count
}

/** Python `text[:n]`: the first n code points. */
export function pyHead(text: string, n: number): string {
  if (text.length <= n) return text
  let out = ''
  let count = 0
  for (const ch of text) {
    if (count >= n) break
    out += ch
    count += 1
  }
  return out
}

/** Python `re.escape`, for a JavaScript pattern with the `u` flag (outside a character class). */
export function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** The exact value of a finite double as `m * 2**e` with integer m. */
function exactParts(x: number): { m: bigint; e: number } {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, x)
  const bits = view.getBigUint64(0)
  const negative = bits >> 63n === 1n
  const exponent = Number((bits >> 52n) & 0x7ffn)
  const fraction = bits & 0xfffffffffffffn
  const m = exponent === 0 ? fraction : fraction | 0x10000000000000n
  const e = (exponent === 0 ? 1 : exponent) - 1075
  return { m: negative ? -m : m, e }
}

/** The digits of `|x| * 10**n` rounded half to even on the exact binary value, as Python formats floats. */
function scaledHalfEven(x: number, n: number): bigint {
  const { m, e } = exactParts(Math.abs(x))
  const scale = 10n ** BigInt(n)
  if (e >= 0) return m * 2n ** BigInt(e) * scale
  const den = 2n ** BigInt(-e)
  const num = m * scale
  const q = num / den
  const r = num - q * den
  if (2n * r > den || (2n * r === den && q % 2n === 1n)) return q + 1n
  return q
}

/** Python `f"{x:.{n}f}"`: fixed point, rounded half to even on the exact binary value. */
export function pyFixed(x: number, n: number): string {
  const digits = scaledHalfEven(x, n).toString().padStart(n + 1, '0')
  const sign = x < 0 || Object.is(x, -0) ? '-' : ''
  const head = digits.slice(0, digits.length - n)
  return n > 0 ? `${sign}${head}.${digits.slice(-n)}` : `${sign}${head}`
}

/** Python `round(x, n)` for a float: the nearest double to the correctly rounded decimal. */
export function pyRound(x: number, n: number): number {
  return Number(pyFixed(x, n))
}

/** Python `repr(x)` of a float, as f-strings print it without a format: `0.9`, `1.0`. */
export function pyFloat(x: number): string {
  const text = String(x)
  return Number.isInteger(x) && !text.includes('e') ? `${text}.0` : text
}

const UNPRINTABLE = /[\p{C}\p{Z}]/u

/** Python `repr(text)` of a str: quoted, with backslash escapes for the quote and unprintable characters. */
export function pyRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'"
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if (ch === '\\' || ch === quote) out += `\\${ch}`
    else if (ch === '\t') out += '\\t'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch !== ' ' && UNPRINTABLE.test(ch)) {
      if (cp < 0x100) out += `\\x${cp.toString(16).padStart(2, '0')}`
      else if (cp < 0x10000) out += `\\u${cp.toString(16).padStart(4, '0')}`
      else out += `\\U${cp.toString(16).padStart(8, '0')}`
    } else out += ch
  }
  return `${quote}${out}${quote}`
}
