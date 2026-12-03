/**
 * Dates as documents write them (`checks/normalise_dates.py`): ISO, with dots, with slashes, and with month names
 * in English, German, French and Italian. A date is an ISO string `YYYY-MM-DD`. Nothing here throws.
 *
 * Spans are UTF-16 offsets, as JavaScript slices strings; Python's are code points. They agree on text without
 * characters outside the Basic Multilingual Plane.
 */
import { CONFIG, byLanguage, clean, stripAccents, type Decider, type Hints } from './normalise'
import { LETTER, casefold, isDigits, pyLen, splitWords, strip } from './py'

export type DateFormat = 'iso' | 'ymd' | 'dmy' | 'mdy' | 'day_month_name' | 'month_name_day' | 'year_month_name_day'

/** `DateResult`. */
export interface DateResult {
  raw: string
  note: string
  ambiguous: boolean
  resolvedBy: Decider | null
  value: string | null
  alternative: string | null
  others: string[]
  format: DateFormat | null
}

type Vote = () => boolean | null

const TIME = '(?:[T ][0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?(?:[.,][0-9]+)?(?: ?(?:Z|[+-][0-9]{2}:?[0-9]{2}))?)?'
const ISO = new RegExp(`^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})${TIME}$`)
const YEAR_FIRST = /^([0-9]{4})([./])([0-9]{1,2})\2([0-9]{1,2})$/
const NUMERIC_BODY = '([0-9]{1,2}) ?([./-]) ?([0-9]{1,2}) ?\\2 ?([0-9]{4}|[0-9]{2})'
const NUMERIC = new RegExp(`^${NUMERIC_BODY}$`)
const NUMERIC_IN_TEXT = new RegExp(`(?<![0-9])${NUMERIC_BODY}(?![0-9])`, 'g')
const WORD = new RegExp(`${LETTER}+|[0-9]+`, 'gu')
const DEGREE = '\u00b0'
const ORDINAL_O = '\u00ba'
const ORDINAL_A = '\u00aa'
const BETWEEN = new Set([...` .,/-'${DEGREE}`])
const LAST_MONTH = 12
const PARTS = 3
const DAY_DIGITS = 2
const SHORT_YEAR = 2
const LONG_YEAR = 4
const CENTURY = 100
const THIS_CENTURY = 2000
const LAST_CENTURY = 1900

const FIND: readonly RegExp[] = [
  /(?<![0-9])[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])/g,
  /(?<![0-9])[0-9]{1,4} ?[./-] ?[0-9]{1,2} ?[./-] ?[0-9]{2,4}(?![0-9])/g,
  new RegExp(`(?<![0-9])[0-9]{1,2}(?:\\.|er|st|nd|rd|th|${ORDINAL_O}|${DEGREE})?[ \\-/]+${LETTER}{3,12}\\.?,?[ \\-/]+` +
    '[0-9]{2,4}(?![0-9])', 'gu'),
  new RegExp(`(?<!${LETTER})${LETTER}{3,12}\\.? [0-9]{1,2}(?:st|nd|rd|th)?,? [0-9]{2,4}(?![0-9])`, 'gu'),
]

const MONTH_NAMES = [
  'january jan januar janner janvier janv gennaio gen',
  'february feb februar feber fevrier fevr fev febbraio',
  'march mar marz maerz mrz mars marzo',
  'april apr avril avr aprile',
  'may mai maggio mag',
  'june jun juni juin giugno giu',
  'july jul juli juillet juil luglio lug',
  'august aug aout agosto ago',
  'september sep sept septembre settembre sett set',
  'october oct oktober okt octobre ottobre ott',
  'november nov novembre',
  'december dec dezember dez decembre dicembre dic',
].map((names) => names.split(' '))
const WEEKDAYS = [
  'monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun',
  'montag dienstag mittwoch donnerstag freitag samstag sonnabend sonntag mo di mi do fr sa so',
  'lundi mardi mercredi jeudi vendredi samedi dimanche lun mar mer jeu ven sam dim',
  'lunedi martedi mercoledi giovedi venerdi sabato domenica gio sab dom',
].map((names) => names.split(' '))
const ORDINALS = new Set(['st', 'nd', 'rd', 'th', 'er', 're', ORDINAL_O, ORDINAL_A])
const FILLERS = new Set(['of', 'the', 'le', 'den', 'il', 'am', 'vom'])

function month(word: string): number | null {
  const key = casefold(stripAccents(word))
  const index = MONTH_NAMES.findIndex((names) => names.includes(key))
  return index < 0 ? null : index + 1
}

function isWeekday(word: string): boolean {
  const key = casefold(stripAccents(word))
  return WEEKDAYS.some((names) => names.includes(key))
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** `datetime.date(year, month, day)` as an ISO string; null where Python raises ValueError. */
export function isoDate(year: number, monthNumber: number, day: number): string | null {
  if (![year, monthNumber, day].every(Number.isInteger)) return null
  if (year < 1 || year > 9999 || monthNumber < 1 || monthNumber > 12 || day < 1) return null
  const days = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1] ?? 0
  if (day > days) return null
  return `${String(year).padStart(4, '0')}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** The year of an ISO date string. */
function yearOf(day: string): number {
  return Number(day.slice(0, 4))
}

interface Reading {
  day: string
  form: DateFormat
  pivot: boolean
}

function years(digits: string): Array<[number, boolean]> {
  if (digits.length !== SHORT_YEAR) return [[Number(digits), true]]
  const year = Number(digits) + (Number(digits) < CONFIG.yearPivot ? THIS_CENTURY : LAST_CENTURY)
  return [[year, true], [year >= THIS_CENTURY ? year - CENTURY : year + CENTURY, false]]
}

function refused(raw: string, why: string): DateResult {
  return { raw, note: `not a date: ${why}`, ambiguous: false, resolvedBy: null, value: null, alternative: null,
    others: [], format: null }
}

function join(...notes: string[]): string {
  return notes.filter(Boolean).join('; ')
}

function siblingOrder(siblings: readonly string[]): boolean | null {
  const votes = new Set<boolean>()
  for (const sibling of siblings) {
    for (const match of sibling.matchAll(NUMERIC_IN_TEXT)) {
      const first = Number(match[1])
      const second = Number(match[3])
      if (first > LAST_MONTH && LAST_MONTH >= second && second >= 1) votes.add(true)
      else if (second > LAST_MONTH && LAST_MONTH >= first && first >= 1) votes.add(false)
    }
  }
  return votes.size === 1 ? [...votes][0] ?? null : null
}

function order(hints: Hints, neighbours: Vote): [boolean, Decider, string] | null {
  const words = (dayFirst: boolean): string => (dayFirst ? 'the day first' : 'the month first')
  if (hints.dayFirst !== undefined && hints.dayFirst !== null) {
    return [hints.dayFirst, 'day_first', `dates are known to be written with ${words(hints.dayFirst)}`]
  }
  const seen = neighbours()
  if (seen !== null) return [seen, 'siblings', `the other dates of the record are written with ${words(seen)}`]
  const usual = byLanguage(CONFIG.dayFirst, hints.language ?? null)
  if (usual !== null) return [usual, 'language', `documents in '${hints.language ?? ''}' write ${words(usual)}`]
  return null
}

function within(day: string, hints: Hints): boolean {
  return (!hints.earliest || day >= hints.earliest) && (!hints.latest || day <= hints.latest)
}

function noteOf(raw: string, chosen: string, undecided: string[], setAside: string[], reasons: string[]): string {
  const parts: string[] = []
  if (undecided.length) {
    parts.push(`'${strip(raw)}' can be read as ${[chosen, ...undecided].join(' or as ')}; nothing says which`)
  }
  if (setAside.length) {
    const other = setAside.length === 1 ? 'the other reading is' : 'the other readings are'
    const took = undecided.length ? 'set aside' : `read as ${chosen}`
    parts.push(`${took} because ${reasons.join(' and ')}; ${other} ${setAside.join(' and ')}`)
  }
  return join(...parts)
}

function settle(raw: string, found: readonly Reading[], hints: Hints, neighbours: Vote, dots = false,
  shortYear = false): DateResult {
  // One reading per day: the first one kept, in the order of each day's last reading (a dict built in reverse).
  const byDay = new Map<string, Reading>()
  for (const item of [...found].reverse()) byDay.set(item.day, item)
  let readings = [...byDay.values()].reverse()
  const forms = new Set(readings.map((item) => item.form))
  const both = forms.has('dmy') && forms.has('mdy')
  let decision = both ? order(hints, neighbours) : null
  if (dots && both && (decision === null || decision[0])) {
    readings = readings.filter((item) => item.form !== 'mdy')
    decision = null
  }
  const inside = readings.filter((item) => within(item.day, hints))
  const fitting = inside.length ? inside : readings
  const usual = (['dmy', 'mdy'] as const).filter((form) => fitting.some((item) => item.form === form))
  const reasons: string[] = []
  const deciders: Decider[] = []
  const orderOpen = usual.length > 1 && decision === null
  let form: DateFormat
  if (usual.length > 1) {
    form = (decision ? decision[0] : CONFIG.defaultDayFirst) ? 'dmy' : 'mdy'
    if (decision) {
      deciders.push(decision[1])
      reasons.push(decision[2])
    }
  } else {
    form = usual[0] ?? fitting[0]?.form ?? 'dmy'
  }
  const same = fitting.filter((item) => item.form === form)
  const chosen = same[0] as Reading
  const centuryOpen = same.length > 1 && !CONFIG.yearPivotDecides
  if (same.length > 1 && CONFIG.yearPivotDecides) {
    deciders.push('year_pivot')
    reasons.push(`the pivot for two-digit years is ${CONFIG.yearPivot}`)
  }
  if (inside.length < readings.length && inside.length) {
    deciders.push('range')
    reasons.push('a reading outside the range of this date is none')
  }
  if (form !== 'ymd' && fitting.some((item) => item.form === 'ymd')) {
    reasons.push('the year stands first only where nothing else is a date')
  }
  const isOpen = (item: Reading): boolean => {
    if (!fitting.includes(item) || !([form, ...usual] as DateFormat[]).includes(item.form)) return false
    const otherOrder = item.form !== form
    const otherCentury = item.pivot !== chosen.pivot
    return (orderOpen || !otherOrder) && (centuryOpen || !otherCentury)
  }
  const rank = (item: Reading): number => (isOpen(item) ? 0 : 2) + (fitting.includes(item) ? 0 : 1)
  const rest = readings.filter((item) => item !== chosen).sort((a, b) => rank(a) - rank(b))
  const undecided = rest.filter(isOpen).map((item) => item.day)
  const setAside = rest.filter((item) => !isOpen(item)).map((item) => item.day)
  const ambiguous = undecided.length > 0 || (rest.length > 0 && !deciders.length)
  const only = found.some((item) => item.form === 'dmy') ? '' : form === 'mdy' ? 'month' : form === 'ymd' ? 'year' : ''
  return {
    raw, value: chosen.day, alternative: rest[0]?.day ?? null, others: rest.slice(1).map((item) => item.day),
    format: form, ambiguous, resolvedBy: ambiguous || !rest.length ? null : deciders[0] ?? null,
    note: join(
      shortYear ? `the year is written with two digits; read as ${yearOf(chosen.day)}` : '',
      only ? `read with the ${only} first: with the day first it is no calendar date` : '',
      noteOf(raw, chosen.day, undecided, setAside, reasons.length ? reasons : ['nothing else is a calendar date']),
    ),
  }
}

function numeric(raw: string, match: RegExpExecArray, hints: Hints, neighbours: Vote): DateResult {
  const first = match[1] ?? ''
  const separator = match[2] ?? ''
  const second = match[3] ?? ''
  const last = match[4] ?? ''
  const readings: Reading[] = []
  for (const [year, pivot] of years(last)) {
    for (const [form, m, d] of [['dmy', second, first], ['mdy', first, second]] as const) {
      const value = isoDate(year, Number(m), Number(d))
      if (value !== null) readings.push({ day: value, form, pivot })
    }
  }
  if (first.length === SHORT_YEAR && last.length === SHORT_YEAR && !(readings.length && separator === '.')) {
    for (const [year, pivot] of years(first)) {
      const value = isoDate(year, Number(second), Number(last))
      if (value !== null) readings.push({ day: value, form: 'ymd', pivot })
    }
  }
  if (!readings.length) return refused(raw, 'there is no such day in the calendar')
  return settle(raw, readings, hints, neighbours, separator === '.', last.length === SHORT_YEAR)
}

function named(raw: string, text: string, hints: Hints): DateResult {
  if (![...text.replace(WORD, '')].every((ch) => BETWEEN.has(ch))) {
    return refused(raw, 'it holds characters that belong to no date')
  }
  let tokens: string[] = text.match(WORD) ?? []
  if (tokens.length > PARTS && isWeekday(tokens[0] ?? '')) tokens = tokens.slice(1)
  const kept: string[] = []
  for (const token of tokens) {
    const folded = casefold(token)
    if (FILLERS.has(folded) || (ORDINALS.has(folded) && kept.length && isDigits(kept[kept.length - 1] ?? ''))) continue
    kept.push(token)
  }
  if (kept.length !== PARTS) return refused(raw, 'it is not a day, a month and a year')
  const numbers = kept.map(isDigits).map((n) => (n ? 'd' : 'w')).join('')
  let yearText: string
  let word: string
  let dayText: string
  let form: DateFormat
  const [a = '', b = '', c = ''] = kept
  if (numbers === 'dwd' && pyLen(a) === LONG_YEAR) [yearText, word, dayText, form] = [a, b, c, 'year_month_name_day']
  else if (numbers === 'dwd') [dayText, word, yearText, form] = [a, b, c, 'day_month_name']
  else if (numbers === 'wdd') [word, dayText, yearText, form] = [a, b, c, 'month_name_day']
  else return refused(raw, 'it is not a day, a month and a year')
  const monthNumber = month(word)
  if (monthNumber === null) return refused(raw, `'${word}' is no month in English, German, French or Italian`)
  if (pyLen(dayText) > DAY_DIGITS || ![SHORT_YEAR, LONG_YEAR].includes(pyLen(yearText))) {
    return refused(raw, 'the day or the year has the wrong number of digits')
  }
  const readings: Reading[] = []
  for (const [year, pivot] of years(yearText)) {
    const day = isoDate(year, monthNumber, Number(dayText))
    if (day !== null) readings.push({ day, form, pivot })
  }
  if (!readings.length) return refused(raw, 'there is no such day in the calendar')
  return settle(raw, readings, hints, () => null, false, pyLen(yearText) === SHORT_YEAR)
}

function parse(raw: string, hints: Hints, neighbours: Vote): DateResult {
  const text = splitWords(clean(raw)).join(' ')
  if (!text) return refused(raw, 'the text is empty')
  if (pyLen(text) > CONFIG.maxChars) return refused(raw, `the text is longer than ${CONFIG.maxChars} characters`)
  const iso = ISO.exec(text)
  const ymd = iso ? null : YEAR_FIRST.exec(text)
  const found = iso ?? ymd
  if (found) {
    const [m, d] = iso ? [found[2], found[3]] : [found[3], found[4]]
    const value = isoDate(Number(found[1]), Number(m), Number(d))
    if (value === null) return refused(raw, 'there is no such day in the calendar')
    return { raw, note: '', ambiguous: false, resolvedBy: null, value, alternative: null, others: [],
      format: iso ? 'iso' : 'ymd' }
  }
  const match = NUMERIC.exec(text)
  if (match) return numeric(raw, match, hints, neighbours)
  return named(raw, text, hints)
}

/** `parse_date`: one calendar date; a time after an ISO date is dropped. */
export function parseDate(raw: string, hints: Hints = {}): DateResult {
  return parse(raw, hints, () => siblingOrder(hints.siblings ?? []))
}

function scan(text: string, hints: Hints): Array<[number, number, DateResult]> {
  const whole = parseDate(text, hints)
  if (whole.value !== null) return [[0, text.length, whole]]
  const spans: Array<[number, number]> = []
  for (const pattern of FIND) {
    for (const match of text.matchAll(pattern)) spans.push([match.index, match.index + match[0].length])
  }
  const together = siblingOrder([...(hints.siblings ?? []), ...spans.map(([a, b]) => text.slice(a, b))])
  const found: Array<[number, number, DateResult]> = []
  let end = 0
  for (const [left, right] of [...spans].sort((x, y) => x[0] - y[0] || y[1] - x[1])) {
    if (left < end) continue
    const result = parse(text.slice(left, right), hints, () => together)
    if (result.value !== null) {
      found.push([left, right, result])
      end = right
    }
  }
  return found
}

/** `find_dates`: every date in running text, in reading order. */
export function findDates(text: string, hints: Hints = {}): DateResult[] {
  return scan(text, hints).map(([, , result]) => result)
}

/** `date_spans`: where the dates of a text stand, `[start, end)` in UTF-16 offsets. */
export function dateSpans(text: string, hints: Hints = {}): Array<[number, number]> {
  return scan(text, hints).map(([left, right]) => [left, right])
}
