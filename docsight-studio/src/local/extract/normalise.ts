/**
 * Numbers and money as documents write them: `checks/normalise_text.py`, `checks/currencies.py`,
 * `checks/normalise_numbers.py`, `checks/normalise_money.py` and `checks/normalise_runs.py`, with the
 * defaults of `checks/config.py` NormaliseConfig. Nothing here throws: text that is not a number gives no value.
 */
import { Dec, distinct } from './decimal'
import { LETTER, casefold, collapseSpaces, isAlnumChar, isAlphaChar, isDigitChar, lstrip, pyLen, rstrip, strip } from './py'

// ── normalise_text.py ────────────────────────────────────────────────────────────────────────────────────

export const SPACES = ' \u00a0\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f'
export const APOSTROPHES = "'\u2019\u2018\u02bc`\u00b4\u2032"
export const MINUS_SIGNS = '-\u2212\u2010\u2011\u2012\u2013\ufe63\uff0d'
export const PLUS_SIGNS = '+\uff0b'
export const EM_DASH = '\u2014'

const CF = /\p{Cf}/gu

/** `strip_invisible`: without format characters such as zero-width spaces and soft hyphens. */
export function stripInvisible(text: string): string {
  return /^\p{ASCII}*$/u.test(text) ? text : text.replace(CF, '')
}

/** `clean`: without invisible characters and surrounding whitespace. */
export function clean(text: string): string {
  return strip(stripInvisible(text))
}

/** `fold` of normalise_text: NFKC, whitespace runs as one space, one apostrophe and dash, case-folded. */
export function foldText(text: string): string {
  const squashed = strip(collapseSpaces(stripInvisible(text.normalize('NFKC'))))
  let out = ''
  for (const ch of squashed) {
    out += APOSTROPHES.includes(ch) ? "'" : MINUS_SIGNS.includes(ch) || ch === EM_DASH ? '-' : ch
  }
  return casefold(out)
}

/** `strip_accents`: NFKD without combining marks. */
export function stripAccents(text: string): string {
  return text.normalize('NFKD').replace(/\p{Mn}/gu, '') // unicodedata.combining(): non-spacing marks
}

/** `by_language`: `de-CH` first, then `de`; null if neither is in the table. */
export function byLanguage<T>(table: Readonly<Record<string, T>>, language: string | null): T | null {
  if (!language) return null
  const tag = strip(language).toLowerCase().replace(/_/g, '-')
  if (Object.hasOwn(table, tag)) return table[tag] ?? null
  const primary = tag.split('-')[0] ?? ''
  return Object.hasOwn(table, primary) ? table[primary] ?? null : null
}

/** `canonical`: one spelling for every space, apostrophe, minus and plus sign; one character for one. */
export function canonical(text: string): string {
  let out = ''
  for (const ch of text) {
    if (SPACES.includes(ch)) out += ' '
    else if (APOSTROPHES.includes(ch)) out += "'"
    else if (MINUS_SIGNS.includes(ch)) out += '-'
    else if (PLUS_SIGNS.includes(ch)) out += '+'
    else out += ch
  }
  return out
}

// ── config.py NormaliseConfig defaults ───────────────────────────────────────────────────────────────────

export const CONFIG = {
  maxChars: 80,
  maxDigits: 30,
  yearPivot: 70,
  yearPivotDecides: false,
  defaultDecimalMark: '.' as DecimalMark,
  defaultDayFirst: true,
  decimalMarks: { en: '.', de: ',', fr: ',', it: ',', 'de-ch': '.', 'fr-ch': '.', 'it-ch': '.', 'de-li': '.' } as
    Record<string, DecimalMark>,
  dayFirst: { de: true, fr: true, it: true, 'en-gb': true, 'en-ie': true, 'en-au': true, 'en-nz': true,
    'en-us': false } as Record<string, boolean>,
  spaceGroups: { fr: true, en: false, de: false, it: false, 'de-ch': false, 'fr-ch': false, 'it-ch': false,
    'de-li': false } as Record<string, boolean>,
  debitMarkers: ['DR'] as readonly string[],
  creditMarkers: ['CR'] as readonly string[],
} as const

// ── currencies.py ────────────────────────────────────────────────────────────────────────────────────────

const NO_DECIMALS = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV',
  'XAF', 'XOF', 'XPF'])
const THREE_DECIMALS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'])
const FOUR_DECIMALS = new Set(['CLF'])
const TWO_DECIMALS = new Set([
  'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BGN', 'BMD', 'BND',
  'BOB', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CAD', 'CDF', 'CHF', 'CNY', 'COP', 'CRC', 'CUC', 'CUP', 'CVE',
  'CZK', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL', 'GHS', 'GIP', 'GMD', 'GTQ',
  'GYD', 'HKD', 'HNL', 'HRK', 'HTG', 'HUF', 'IDR', 'ILS', 'INR', 'IRR', 'JMD', 'KES', 'KGS', 'KHR', 'KPW', 'KYD',
  'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR',
  'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO', 'NOK', 'NPR', 'NZD', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN',
  'QAR', 'RON', 'RSD', 'RUB', 'SAR', 'SBD', 'SCR', 'SDG', 'SEK', 'SGD', 'SHP', 'SLE', 'SLL', 'SOS', 'SRD', 'SSP',
  'STN', 'SVC', 'SYP', 'SZL', 'THB', 'TJS', 'TMT', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'USD', 'UYU', 'UZS',
  'VED', 'VES', 'WST', 'XCD', 'XCG', 'YER', 'ZAR', 'ZMW', 'ZWG', 'ZWL',
])

/** `minor_units`: decimal places of an ISO 4217 code (case and surrounding space ignored); null if unknown. */
export function minorUnits(code: string | null | undefined): number | null {
  if (!code) return null
  const key = strip(code).toUpperCase()
  if (TWO_DECIMALS.has(key)) return 2
  if (NO_DECIMALS.has(key)) return 0
  if (THREE_DECIMALS.has(key)) return 3
  if (FOUR_DECIMALS.has(key)) return 4
  return null
}

/** `is_currency`. */
export function isCurrency(code: string | null | undefined): boolean {
  return minorUnits(code) !== null
}

/** `minor_unit`: the value of one minor unit, `0.01` for CHF; `default_decimals` places when unknown. */
export function minorUnit(code: string | null, defaultDecimals: number): Dec {
  return new Dec(0, 1n, -(minorUnits(code) ?? defaultDecimals))
}

// ── normalise_types.py ───────────────────────────────────────────────────────────────────────────────────

export type DecimalMark = '.' | ','
export type GroupMark = ',' | '.' | "'" | ' '
export type SignForm = 'leading_minus' | 'trailing_minus' | 'parentheses' | 'debit' | 'plus' | 'credit'
export type Decider = 'decimal_mark' | 'day_first' | 'siblings' | 'currency' | 'language' | 'range' | 'year_pivot'

/** `Hints`: what the surroundings say about how a value is written. */
export interface Hints {
  language?: string | null
  currency?: string | null
  decimalMark?: DecimalMark | null
  dayFirst?: boolean | null
  siblings?: readonly string[]
  earliest?: string | null // ISO date
  latest?: string | null
}

/** `NumberResult`. */
export interface NumberResult {
  raw: string
  note: string
  ambiguous: boolean
  resolvedBy: Decider | null
  value: Dec | null
  alternative: Dec | null
  others: Dec[]
  groupMark: GroupMark | null
  decimalMark: DecimalMark | null
  signForm: SignForm | null
  percent: boolean
  decimals: number
}

/** `MoneyResult`. */
export interface MoneyResult extends NumberResult {
  currency: string | null
  symbol: string | null
  minorUnits: number | null
  candidates: string[]
}

/** `NumberResult.readings`: value, alternative and others that are set. */
export function readings(result: NumberResult): Dec[] {
  return [result.value, result.alternative, ...result.others].filter((v): v is Dec => v !== null)
}

function emptyNumber(raw: string, note: string): NumberResult {
  return { raw, note, ambiguous: false, resolvedBy: null, value: null, alternative: null, others: [], groupMark: null,
    decimalMark: null, signForm: null, percent: false, decimals: 0 }
}

// ── normalise_numbers.py ─────────────────────────────────────────────────────────────────────────────────

const BODY = /^[0-9]+(?:[ .,'][0-9]+)*$/
const BODY_G = /[0-9]+(?:[ .,'][0-9]+)*/g
const LEADING_MARK = /^[.,][0-9]+$/
const NIL = new RegExp(`^(?<body>[^\\n]*[0-9])(?<mark>[.,])(?:--?|${EM_DASH})$`, 'u') // Python `.`: all but \n
const GROUP = 3
const NEGATIVE: readonly SignForm[] = ['leading_minus', 'trailing_minus', 'parentheses', 'debit']

interface Shape {
  value: Dec
  decimals: number
  groupMark: GroupMark | null
  decimalMark: DecimalMark | null
  grouped: Dec | null // the other reading: the separator taken as a thousands mark
}

function mark(text: string): DecimalMark {
  return text === ',' ? ',' : '.'
}

function isGrouped(groups: readonly string[]): boolean {
  const first = groups[0] ?? ''
  if (groups.length < 2 || first.length < 1 || first.length > GROUP || first.startsWith('0')) return false
  return groups.slice(1).every((group) => group.length === GROUP)
}

function groupedShape(whole: readonly string[], fraction: string, groupMark: string, decimal: string): Shape | null {
  if (!isGrouped(whole)) return null
  const digits = whole.join('') + (fraction ? `.${fraction}` : '')
  return { value: Dec.parse(digits), decimals: fraction.length, groupMark: groupMark as GroupMark,
    decimalMark: decimal ? mark(decimal) : null, grouped: null }
}

function shapeOf(body: string): Shape | null {
  if (LEADING_MARK.test(body)) {
    return { value: Dec.parse(`0.${body.slice(1)}`), decimals: body.length - 1, groupMark: null,
      decimalMark: mark(body[0] ?? '.'), grouped: null }
  }
  if (!BODY.test(body)) return null
  const groups = body.split(/[ .,']/)
  const seps = body.match(/[ .,']/g) ?? []
  if (!seps.length) return { value: Dec.parse(body), decimals: 0, groupMark: null, decimalMark: null, grouped: null }
  const soft = seps.filter((sep) => sep === ' ' || sep === "'")
  if (soft.length) {
    const tail = seps.slice(soft.length)
    const head = seps.slice(0, soft.length)
    if (head.some((sep, i) => sep !== soft[i]) || new Set(soft).size > 1 || tail.length > 1) return null
    const fraction = tail.length ? groups[groups.length - 1] ?? '' : ''
    return groupedShape(groups.slice(0, soft.length + 1), fraction, soft[0] ?? ' ', tail[0] ?? '')
  }
  if (new Set(seps).size > 1) {
    const last = seps[seps.length - 1]
    if (seps.filter((sep) => sep === last).length !== 1) return null
    return groupedShape(groups.slice(0, -1), groups[groups.length - 1] ?? '', seps[0] ?? '', last ?? '')
  }
  if (seps.length > 1) return groupedShape(groups, '', seps[0] ?? '', '')
  const whole = groups[0] ?? ''
  const fraction = groups[1] ?? ''
  const grouped = isGrouped(groups) ? Dec.parse(whole + fraction) : null
  return { value: Dec.parse(`${whole}.${fraction}`), decimals: fraction.length, groupMark: null,
    decimalMark: mark(seps[0] ?? '.'), grouped }
}

interface Peeled {
  body: string
  signForm: SignForm | null
  percent: boolean
  nilMark: string | null
  marker: string
}

function peel(input: string): Peeled | string {
  const signs: SignForm[] = []
  let percent = false
  let written = ''
  let text = input
  for (let i = 0; i < 2; i += 1) {
    text = strip(text)
    if (text.endsWith('%') && !percent) {
      percent = true
      text = text.slice(0, -1)
    } else if (text.startsWith('(') && text.endsWith(')') && text.length > 1 && !signs.includes('parentheses')) {
      signs.push('parentheses')
      text = text.slice(1, -1)
    }
  }
  text = strip(text)
  const lettered: ReadonlyArray<readonly [SignForm, readonly string[]]> = [
    ['debit', CONFIG.debitMarkers], ['credit', CONFIG.creditMarkers],
  ]
  for (const [form, markers] of lettered) {
    for (const marker of markers.filter(Boolean).sort((a, b) => b.length - a.length)) {
      const head = text.slice(0, text.length - marker.length)
      const tail = text.slice(text.length - marker.length)
      const last = [...head].pop() ?? ''
      if (casefold(tail) === casefold(marker) && head && !isAlphaChar(last)) {
        signs.push(form)
        text = rstrip(head)
        written = tail
        break
      }
    }
  }
  if (text.startsWith('-') || text.startsWith('+')) {
    signs.push(text.startsWith('-') ? 'leading_minus' : 'plus')
    text = lstrip(text.slice(1))
  }
  const nil = NIL.exec(text)
  let nilMark: string | null = null
  if (nil?.groups) {
    text = nil.groups.body ?? ''
    nilMark = nil.groups.mark ?? null
  } else if (text.endsWith('-') || text.endsWith('+')) {
    signs.push(text.endsWith('-') ? 'trailing_minus' : 'plus')
    text = rstrip(text.slice(0, -1))
  }
  if (signs.length > 1) return 'it carries more than one sign'
  return { body: text, signForm: signs[0] ?? null, percent, nilMark, marker: written }
}

function withoutMinorUnits(shape: Shape, nilMark: string): Shape | null {
  if (shape.groupMark === nilMark) return null
  if (shape.grouped !== null) {
    if (shape.decimalMark === nilMark) return null
    return { value: shape.grouped, decimals: 0, groupMark: shape.decimalMark ?? '.', decimalMark: mark(nilMark),
      grouped: null }
  }
  if (shape.decimalMark !== null) return null
  return { value: shape.value, decimals: 0, groupMark: shape.groupMark, decimalMark: mark(nilMark), grouped: null }
}

function siblingMark(siblings: readonly string[]): DecimalMark | null {
  const votes = new Set<DecimalMark>()
  for (const sibling of siblings) {
    for (const run of canonical(sibling).matchAll(BODY_G)) {
      const pieces = shapeOf(run[0]) ? [run[0]] : run[0].split(' ')
      for (const piece of pieces) {
        const shape = shapeOf(piece)
        if (shape === null || shape.grouped !== null) continue
        if (shape.decimalMark !== null) votes.add(shape.decimalMark)
        else if (shape.groupMark === '.' || shape.groupMark === ',') votes.add(shape.groupMark === '.' ? ',' : '.')
      }
    }
  }
  return votes.size === 1 ? [...votes][0] ?? null : null
}

/** `grouping_marks`: the thousands marks the numbers of a text are written with. */
export function groupingMarks(text: string): Set<GroupMark> {
  const marks = new Set<GroupMark>()
  for (const run of canonical(text).matchAll(BODY_G)) {
    const shape = shapeOf(run[0])
    if (shape !== null && shape.grouped === null && shape.groupMark !== null) marks.add(shape.groupMark)
  }
  return marks
}

function decide(found: DecimalMark, percent: boolean, hints: Hints): [boolean, Decider, string] | null {
  if (hints.decimalMark) {
    return [hints.decimalMark === found, 'decimal_mark', `the decimal mark is known to be '${hints.decimalMark}'`]
  }
  const seen = siblingMark(hints.siblings ?? [])
  if (seen !== null) return [seen === found, 'siblings', `the other numbers of the record use '${seen}' as the decimal mark`]
  const places = percent ? null : minorUnits(hints.currency)
  if (places !== null && places !== GROUP) {
    const code = strip(hints.currency ?? '').toUpperCase()
    return [false, 'currency', `${code} has ${places} decimal places, not three`]
  }
  const usual = byLanguage(CONFIG.decimalMarks, hints.language ?? null)
  if (usual !== null) {
    return [usual === found, 'language', `documents in '${hints.language ?? ''}' use '${usual}' as the decimal mark`]
  }
  return null
}

/** `parse_number`: one number in any of the supported conventions. */
export function parseNumber(raw: string, hints: Hints = {}): NumberResult {
  const text = canonical(clean(raw))
  const refused = (why: string): NumberResult => emptyNumber(raw, `not a number: ${why}`)
  if (!text) return refused('the text is empty')
  if (pyLen(text) > CONFIG.maxChars) return refused(`the text is longer than ${CONFIG.maxChars} characters`)
  const peeled = peel(text)
  if (typeof peeled === 'string') return refused(peeled)
  if ([...peeled.body].filter(isDigitChar).length > CONFIG.maxDigits) {
    return refused(`it has more than ${CONFIG.maxDigits} digits`)
  }
  let shape = shapeOf(peeled.body)
  if (shape !== null && peeled.nilMark !== null) shape = withoutMinorUnits(shape, peeled.nilMark)
  if (shape === null) return refused('the digits and separators fit no known convention')
  const negative = peeled.signForm !== null && NEGATIVE.includes(peeled.signForm)
  const lettered = peeled.signForm === 'debit'
    ? `'${peeled.marker}' is read as negative: it is listed in debit_markers of the configuration`
    : peeled.signForm === 'credit'
      ? `'${peeled.marker}' is read as positive: it is listed in credit_markers of the configuration` : ''
  const signed = (n: Dec | null): Dec | null => (n !== null && negative ? n.neg() : n)
  const result = (value: Dec, decimals: number, group: GroupMark | null, decimal: DecimalMark | null,
    other: Dec | null = null, decider: Decider | null = null, note = ''): NumberResult => ({
    raw, value: signed(value), alternative: signed(other), others: [], decimals, groupMark: group,
    decimalMark: decimal, signForm: peeled.signForm, percent: peeled.percent, resolvedBy: decider,
    note: [note, lettered].filter(Boolean).join('; '), ambiguous: other !== null && decider === null,
  })
  if (shape.grouped === null || shape.decimalMark === null) {
    return result(shape.value, shape.decimals, shape.groupMark, shape.decimalMark)
  }
  const decision = decide(shape.decimalMark, peeled.percent, hints)
  const isDecimal = decision ? decision[0] : CONFIG.defaultDecimalMark === shape.decimalMark
  const [chosen, other] = isDecimal ? [shape.value, shape.grouped] : [shape.grouped, shape.value]
  const sign = negative ? '-' : ''
  const read = [`${sign}${chosen.plain()}`, `${sign}${other.plain()}`]
  const note = decision === null
    ? `'${strip(raw)}' can be read as ${read[0]} or as ${read[1]}; nothing says which`
    : `read as ${read[0]} because ${decision[2]}; the other reading is ${read[1]}`
  const decider = decision ? decision[1] : null
  if (isDecimal) return result(chosen, shape.decimals, null, shape.decimalMark, other, decider, note)
  return result(chosen, 0, shape.decimalMark, null, other, decider, note)
}

// ── normalise_money.py ───────────────────────────────────────────────────────────────────────────────────

const DOLLARS = ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN']
const YEN = ['JPY', 'CNY']
const CROWNS = ['SEK', 'NOK', 'DKK', 'ISK']
const SYMBOLS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['\u20ac', ['EUR']], ['\u00a3', ['GBP']], ['$', DOLLARS], ['US$', ['USD']], ['CA$', ['CAD']], ['C$', ['CAD']],
  ['AU$', ['AUD']], ['A$', ['AUD']], ['NZ$', ['NZD']], ['HK$', ['HKD']], ['S$', ['SGD']], ['R$', ['BRL']],
  ['\u00a5', YEN], ['\uffe5', YEN], ['\u20b9', ['INR']], ['\u20bd', ['RUB']], ['\u20ba', ['TRY']], ['\u20a9', ['KRW']],
  ['\u20aa', ['ILS']], ['SFr.', ['CHF']], ['sFr.', ['CHF']], ['SFr', ['CHF']], ['sFr', ['CHF']], ['Fr.', ['CHF']],
  ['kr.', CROWNS], ['kr', CROWNS], ['z\u0142', ['PLN']], ['K\u010d', ['CZK']],
]
const SYMBOL_MAP = new Map(SYMBOLS)
const NOT_AFTER_LETTER = `(?<!${LETTER})`
const NOT_BEFORE_LETTER = `(?!${LETTER})`
const TOKEN = new RegExp([
  `${NOT_AFTER_LETTER}[A-Z]{3}${NOT_BEFORE_LETTER}`,
  ...[...SYMBOLS.map(([s]) => s)].sort((a, b) => [...b].length - [...a].length).map((symbol) => {
    const before = isAlphaChar([...symbol][0] ?? '') ? NOT_AFTER_LETTER : ''
    const after = isAlphaChar([...symbol].pop() ?? '') ? NOT_BEFORE_LETTER : ''
    return `${before}${symbol.replace(/[.$]/g, '\\$&')}${after}`
  }),
].join('|'), 'gu')

/** `parse_money`: a number with or without its currency, written before or after it. */
export function parseMoney(raw: string, hints: Hints = {}): MoneyResult {
  let text = clean(raw)
  const refused = (why: string, known: Partial<MoneyResult> = {}): MoneyResult => ({
    ...emptyNumber(raw, `not an amount: ${why}`), currency: null, symbol: null, minorUnits: null, candidates: [], ...known,
  })
  if (!text) return refused('the text is empty')
  if (pyLen(text) > CONFIG.maxChars) return refused(`the text is longer than ${CONFIG.maxChars} characters`)
  const hinted = hints.currency && isCurrency(hints.currency) ? strip(hints.currency).toUpperCase() : null
  const tokens = [...text.matchAll(TOKEN)].filter((m) => SYMBOL_MAP.has(m[0]) || isCurrency(m[0]))
  let code: string | null = hinted
  let symbol: string | null = null
  let others: string[] = []
  let shared = ''
  if (tokens.length) {
    const digits = [...text].reduce<number[]>((at, ch, i) => (ch >= '0' && ch <= '9' && ch.length === 1 ? [...at, i] : at), [])
    // indices above are of code points; the tokens' are of UTF-16 units: map them to code points
    const cp = (unit: number): number => pyLen(text.slice(0, unit))
    const first = digits[0]
    const last = digits[digits.length - 1]
    if (tokens.some((t) => first !== undefined && last !== undefined && first < cp(t.index) &&
      cp(t.index + t[0].length) <= last)) {
      return refused('the currency stands inside the number')
    }
    const meanings = tokens.map((t) => SYMBOL_MAP.get(t[0]) ?? [t[0]])
    const common = (meanings[0] ?? []).filter((c) => meanings.every((meaning) => meaning.includes(c)))
    if (!common.length) return refused('more than one currency is written')
    symbol = tokens[0]?.[0] ?? null
    if (common.length === 1 || hinted === null || !common.includes(hinted)) {
      code = common[0] ?? null
      others = common.slice(1)
    }
    if (others.length) shared = `'${symbol ?? ''}' is read as ${code ?? ''}; it also stands for ${others.join(', ')}`
    for (const token of [...tokens].reverse()) {
      text = `${text.slice(0, token.index)} ${text.slice(token.index + token[0].length)}`
    }
  }
  const known = { currency: code, symbol, minorUnits: minorUnits(code), candidates: others }
  const number = parseNumber(text, { ...hints, currency: code })
  if (number.value === null) {
    const why = number.note.startsWith('not a number: ') ? number.note.slice('not a number: '.length) : number.note
    return refused(why, known)
  }
  if (number.percent) return refused('a percentage is no amount of money', known)
  return { ...number, raw, note: [number.note, shared].filter(Boolean).join('; '), ...known }
}

// ── normalise_runs.py ────────────────────────────────────────────────────────────────────────────────────

type SpaceVerdict = [boolean, Decider, string]
const RUN = /[0-9]+(?:[ .,'][0-9]+)*/g
const HEAD = /^[1-9][0-9]{0,2}$/
const INNER = /^[0-9]{3}$/
const TAIL = /^[0-9]{3}(?:[.,][0-9]+)?$/

function extent(canon: string, start: number, end: number): [number, number] {
  const free = (index: number): boolean => !(index >= 0 && index < canon.length) || !isAlnumChar(canon[index] ?? '')
  const at = (index: number): string => (index >= 0 ? canon.slice(index, index + 1) : '')
  let left = start
  let right = end
  if ((at(right) === '.' || at(right) === ',') && (at(right + 1) === '-' || at(right + 1) === EM_DASH) && free(right + 2)) {
    right += 2
  } else {
    const after = at(right) === ' ' ? right + 1 : right
    let matched = false
    for (const marker of [...CONFIG.debitMarkers, ...CONFIG.creditMarkers].filter(Boolean)) {
      if (casefold(canon.slice(after, after + marker.length)) === casefold(marker) && free(after + marker.length)) {
        right = after + marker.length
        matched = true
        break
      }
    }
    if (!matched && at(right) === '-' && free(right + 1)) right += 1
  }
  const after = at(right) === ' ' ? right + 1 : right
  if (at(after) === '%') right = after + 1
  if ((at(left - 1) === '-' || at(left - 1) === '+') && left > 0 && free(left - 2)) left -= 1
  if (at(left - 1) === '(' && left > 0 && at(right) === ')') {
    left -= 1
    right += 1
  }
  return [left, right]
}

function firstNumber(text: string, spans: ReadonlyArray<readonly [number, number]>, hints: Hints): NumberResult | null {
  for (const [left, right] of spans) {
    const result = parseNumber(text.slice(left, right), hints)
    if (result.value !== null) return result
  }
  return null
}

function spaceVerdict(hints: Hints): SpaceVerdict | null {
  const votes = new Set<boolean>()
  for (const sibling of hints.siblings ?? []) for (const found of groupingMarks(sibling)) votes.add(found === ' ')
  if (votes.size === 1) {
    const groups = [...votes][0] ?? false
    const how = groups ? 'group thousands with a space' : 'group thousands with another mark'
    return [groups, 'siblings', `the other numbers of the record ${how}`]
  }
  const usual = byLanguage(CONFIG.spaceGroups, hints.language ?? null)
  if (usual === null) return null
  const how = usual ? 'group thousands with a space' : 'do not group thousands with a space'
  return [usual, 'language', `documents in '${hints.language ?? ''}' ${how}`]
}

function withOtherReadings(result: NumberResult, others: ReadonlyArray<Dec | null>, verdict: SpaceVerdict | null,
  shown: number | null = null): NumberResult {
  const taken = [result.value, result.alternative].filter((v): v is Dec => v !== null)
  const rest = distinct(others.filter((n): n is Dec => n !== null && !taken.some((t) => t.equals(n))))
  if (!rest.length || result.value === null) return result
  const listed = shown === null ? rest : rest.slice(0, shown)
  const named = listed.map((n) => n.plain()).join(' and ') + (shown !== null && rest.length > shown ? ' or groups of them' : '')
  const joined = result.groupMark === ' '
  let said: string
  let ambiguous = result.ambiguous
  let resolvedBy: Decider | null
  if (verdict === null) {
    const other = joined ? `where a space parts numbers, as ${named}` : `where a space groups, as a part of ${named}`
    said = `'${strip(result.raw)}' can be read as ${result.value.plain()} or, ${other}; nothing says which`
    ambiguous = true
    resolvedBy = null
  } else {
    said = joined
      ? `read as ${result.value.plain()} because ${verdict[2]}; with a space that parts numbers it reads ${named}`
      : `read as a number of its own because ${verdict[2]}; with a space that groups it is part of ${named}`
    resolvedBy = result.ambiguous ? null : (result.resolvedBy ?? verdict[1])
  }
  const note = [result.note, said].filter(Boolean).join('; ')
  return { ...result, ambiguous, resolvedBy, others: rest, note }
}

function spaced(text: string, pieces: readonly string[], start: number, edges: readonly [number, number], hints: Hints,
  verdict: () => SpaceVerdict | null): NumberResult[] {
  const count = pieces.length
  const spans: Array<[number, number]> = []
  for (const piece of pieces) {
    const begin = spans.length ? (spans[spans.length - 1]?.[1] ?? 0) + 1 : start
    spans.push([begin, begin + piece.length])
  }
  const limit = Math.floor(CONFIG.maxDigits / GROUP) + 1
  const joins = new Map<number, number[]>()
  const covering = new Map<number, Array<[number, number]>>()
  for (let first = 0; first < count - 1; first += 1) {
    if (!HEAD.test(pieces[first] ?? '')) continue
    for (let last = first + 1; last < Math.min(count, first + limit); last += 1) {
      if (TAIL.test(pieces[last] ?? '')) {
        joins.set(first, [...(joins.get(first) ?? []), last])
        for (let index = first; index <= last; index += 1) {
          covering.set(index, [...(covering.get(index) ?? []), [first, last]])
        }
      }
      if (!INNER.test(pieces[last] ?? '')) break
    }
  }
  const read = new Map<string, NumberResult | null>()
  const number = (first: number, last: number): NumberResult | null => {
    const key = `${first}:${last}`
    if (!read.has(key)) {
      const left = first === 0 ? edges[0] : spans[first]?.[0] ?? 0
      const right = last === count - 1 ? edges[1] : spans[last]?.[1] ?? 0
      read.set(key, firstNumber(text, [[left, right], [spans[first]?.[0] ?? 0, spans[last]?.[1] ?? 0]], hints))
    }
    return read.get(key) ?? null
  }
  const value = (first: number, last: number): Dec | null => number(first, last)?.value ?? null
  const alone = pieces.map((_, index) => number(index, index))
  if (!joins.size) return alone.filter((found): found is NumberResult => found !== null)
  const decided = verdict()
  const results: NumberResult[] = []
  if (decided !== null && !decided[0]) {
    alone.forEach((found, index) => {
      if (found !== null) {
        const joined = (covering.get(index) ?? []).map(([a, b]) => value(a, b))
        results.push(withOtherReadings(found, joined, decided))
      }
    })
    return results
  }
  let index = 0
  while (index < count) {
    const ends = [...(joins.get(index) ?? [])].reverse()
    const far = ends.find((end) => number(index, end) !== null)
    const whole = far === undefined ? number(index, index) : number(index, far)
    if (far === undefined || whole === null) {
      if (whole !== null) results.push(whole)
      index += 1
      continue
    }
    const inside: Array<Dec | null> = []
    for (let at = index; at <= far; at += 1) inside.push(value(at, at))
    for (let at = index; at <= far; at += 1) {
      for (const end of joins.get(at) ?? []) {
        if (end <= far && !(at === index && end === far)) inside.push(value(at, end))
      }
    }
    results.push(withOtherReadings(whole, inside, decided, far - index + 1))
    index = far + 1
  }
  return results
}

/** `find_numbers`: every number in running text, each with the sign that belongs to it, in reading order. */
export function findNumbers(text: string, hints: Hints = {}): NumberResult[] {
  const canon = canonical(text)
  let asked: SpaceVerdict | null | undefined
  const verdict = (): SpaceVerdict | null => {
    if (asked === undefined) asked = spaceVerdict(hints)
    return asked
  }
  const found: NumberResult[] = []
  for (const run of canon.matchAll(RUN)) {
    const start = run.index
    const end = start + run[0].length
    const edges = extent(canon, start, end)
    const pieces = run[0].split(' ')
    if (pieces.length > 1) {
      found.push(...spaced(text, pieces, start, edges, hints, verdict))
      continue
    }
    const whole = firstNumber(text, [edges, [start, end]], hints)
    if (whole !== null) found.push(whole)
  }
  return found
}
