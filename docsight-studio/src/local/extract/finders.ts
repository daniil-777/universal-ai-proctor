/**
 * The finance pack's rule finders that the browser runs: `finance.labels` (`packs/finance/finders_labels.py`),
 * `finance.iban`, `finance.reference` and `finance.vat_id` (`packs/finance/finders_ids.py`), with what they share
 * (`packs/finance/finding.py`). `finance.company_id`, `finance.mrz`, `finance.statement_lines` and
 * `finance.line_items` are not ported: their fields stay missing.
 */
import type { CheckResult, Document, TaskSpec } from '@/api/types'

import { dateSpans, parseDate } from './dates'
import { evidenceAt, finderTexts, type Text } from './document'
import { LABELS, VAT_LABELS, wordsFor } from './finance'
import { findNumbers, foldText, isCurrency, parseMoney, readings, type Hints } from './normalise'
import { ibanLength, ibanOk, ibanValid, iso11649Ok, qrReferenceOk } from './checksums'
import { WORD, WS, isAlnumChar, isAsciiChar, isDigitChar, isUpper, lstrip, rstrip, strip, escapeRe } from './py'
import { type Candidate, type Value } from './results'
import { VatError, VatUnported, chVat, euVat, gbVat } from './vat'

/** `FinderLimits.max_candidates`. */
const MAX_CANDIDATES = 5_000

/** What a finder is told (`PackContext`): the task's fields and the document's language. */
export interface FinderContext {
  fields: TaskSpec['fields']
  language: string | null
}

/** `PackContext.wants`: the task asks for the field a path starts with, or for no field in particular. */
export function wants(ctx: FinderContext, path: string): boolean {
  const top = path.split('.')[0]?.split('[')[0] ?? path
  return !ctx.fields.length || ctx.fields.some((item) => item.name === top)
}

/** `Found`: the candidates of one finder on one document, up to its limit. */
export class Found {
  readonly candidates: Candidate[] = []
  private readonly producer: string
  private readonly docId: string

  constructor(producer: string, docId: string) {
    this.producer = producer
    this.docId = docId
  }

  /** `Found.add`: a candidate for `text.text[start:end]`; throws for an empty span, as evidence_at does. */
  add(text: Text, start: number, end: number, path: string, kind: string, value: Value,
    more: { unit?: string | null; checks?: CheckResult[]; confidence?: number | null; reason?: string } = {}): void {
    if (this.candidates.length >= MAX_CANDIDATES) return
    this.candidates.push({
      field: path, type: kind, value, unit: more.unit ?? null, raw: text.text.slice(start, end),
      evidence: [evidenceAt(this.docId, text, start, end)], origin: 'rule', level: text.element.provenance.level,
      producer: this.producer, checks: more.checks ?? [], confidence: more.confidence ?? null,
      confidence_reason: more.reason ?? '',
    })
  }
}

/** `finding.check`: the result of a check digit or validator a finder ran. */
export function check(checkId: string, holds: boolean, what: string): CheckResult {
  return { check: checkId, status: holds ? 'pass' : 'fail', message: `The ${what} ${holds ? 'hold' : 'do not hold'}.`,
    data: {} }
}

// ── finance.labels ───────────────────────────────────────────────────────────────────────────────────────

const KINDS: Readonly<Record<string, string>> = {
  invoice_number: 'string', invoice_date: 'date', due_date: 'date', currency: 'string', net_amount: 'number',
  vat_amount: 'number', total_amount: 'number', opening_balance: 'number', closing_balance: 'number',
  amount: 'number', period: 'date',
}
const SKIP = '-'
const LEAD = new RegExp(`^[${WS.slice(1, -1)}:=\\-\\u2013]*`, 'u')
const TOKEN = new RegExp(`[^${WS.slice(1, -1)}]+`, 'u')

interface Hit {
  field: string
  start: number
  end: number
}

type Labels = Array<[string, RegExp]>

/** `_pattern`: the words of a label with any whitespace between them, at word edges, ignoring case. */
function pattern(label: string): RegExp {
  const words = label.split(new RegExp(`${WS}+`, 'u')).filter(Boolean).map(escapeRe).join(`${WS}+`)
  const chars = [...label]
  const head = isAlnumChar(chars[0] ?? '') ? `(?<!${WORD})` : ''
  const tail = isAlnumChar(chars[chars.length - 1] ?? '') ? `(?!${WORD})` : ''
  return new RegExp(`${head}${words}${tail}`, 'giu')
}

function labelsFor(language: string | null): Labels {
  const found: Labels = LABELS.flatMap(([name, table]) => wordsFor(table, language).map((w) => [name, pattern(w)] as
    [string, RegExp]))
  return [...found, ...wordsFor(VAT_LABELS, language).map((w) => [SKIP, pattern(w)] as [string, RegExp])]
}

/** `_hits`: the labels of a line, the longest where two overlap, in the order they stand. */
function hits(line: string, labels: Labels): Hit[] {
  const found: Hit[] = []
  for (const [name, re] of labels) {
    for (const m of line.matchAll(re)) found.push({ field: name, start: m.index, end: m.index + m[0].length })
  }
  const kept: Hit[] = []
  const bySize = [...found].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
  for (const hit of bySize) {
    if (kept.every((other) => hit.end <= other.start || hit.start >= other.end)) kept.push(hit)
  }
  return kept.sort((a, b) => a.start - b.start)
}

function lines(text: string): Array<[number, string]> {
  const out: Array<[number, string]> = []
  let offset = 0
  for (const line of text.split('\n')) {
    out.push([offset, line])
    offset += line.length + 1
  }
  return out
}

function ambiguity(ambiguous: boolean, alternatives: string[]): CheckResult[] {
  if (!ambiguous) return []
  return [{ check: 'finance.reading', status: 'warn',
    message: 'The text can be read in more than one way; nothing on the page decides.', data: { others: alternatives } }]
}

class Reader {
  readonly found: Found
  readonly hints: Hints
  currency: string | null = null

  constructor(found: Found, hints: Hints) {
    this.found = found
    this.hints = hints
  }

  /** Read the value of one label from `item.text[start:end]` (leading punctuation already skipped). */
  value(item: Text, start: number, end: number, name: string): void {
    const segment = item.text.slice(start, end)
    if (name === 'period') {
      const spans = dateSpans(segment, this.hints).slice(0, 2)
      spans.forEach(([a, b], i) => this.date(item, start + a, start + b, i === 0 ? 'period_start' : 'period_end'))
    } else if (KINDS[name] === 'date') {
      const first = dateSpans(segment, this.hints)[0]
      if (first) this.date(item, start + first[0], start + first[1], name)
    } else if (name === 'currency') {
      const token = TOKEN.exec(segment)
      if (token && isCurrency(token[0]) && isUpper(token[0])) {
        this.currency = token[0]
        this.found.add(item, start + token.index, start + token.index + token[0].length, name, 'string', token[0])
      }
    } else if (name === 'invoice_number') {
      const token = TOKEN.exec(segment)
      if (token && [...token[0]].some(isDigitChar)) {
        this.found.add(item, start + token.index, start + token.index + token[0].length, name, 'string', token[0])
      }
    } else {
      this.number(item, start, end, name)
    }
  }

  private date(item: Text, start: number, end: number, path: string): void {
    const read = parseDate(item.text.slice(start, end), this.hints)
    if (read.value !== null) {
      const others = [read.alternative, ...read.others].filter((d): d is string => d !== null)
      this.found.add(item, start, end, path, 'date', read.value, { checks: ambiguity(read.ambiguous, others) })
    }
  }

  private number(item: Text, start: number, end: number, name: string): void {
    const segment = rstrip(item.text.slice(start, end))
    const whole = parseMoney(segment, { ...this.hints, currency: this.currency })
    if (whole.value !== null && !whole.percent) {
      const others = readings(whole).slice(1).map((v) => v.plain())
      this.found.add(item, start, start + segment.length, name, 'number', whole.value,
        { unit: whole.currency ?? this.currency, checks: ambiguity(whole.ambiguous, others) })
      return
    }
    let cursor = 0
    for (const number of findNumbers(segment, this.hints)) {
      const at = segment.indexOf(number.raw, cursor)
      if (at < 0 || number.value === null) continue
      cursor = at + number.raw.length
      if (number.percent) {
        if (name === 'vat_amount') {
          this.found.add(item, start + at, start + cursor, 'vat_rate', 'number', number.value, { unit: '%' })
        }
        continue
      }
      const others = readings(number).slice(1).map((v) => v.plain())
      this.found.add(item, start + at, start + cursor, name, 'number', number.value,
        { unit: this.currency, checks: ambiguity(number.ambiguous, others) })
      return
    }
  }
}

function wantedLabel(name: string, ctx: FinderContext): boolean {
  if (name === SKIP) return true
  if (name === 'period') return wants(ctx, 'period_start') || wants(ctx, 'period_end')
  if (name === 'vat_amount') return wants(ctx, 'vat_amount') || wants(ctx, 'vat_rate')
  return wants(ctx, name)
}

function below(items: readonly Text[], index: number, after: number, reader: Reader, name: string,
  labels: Labels): void {
  const item = items[index]
  if (!item) return
  const rest = after < item.text.length ? item.text.slice(after + 1) : ''
  if (strip(rest)) {
    const line = rest.split('\n', 1)[0] ?? ''
    if (!hits(line, labels).length) {
      const start = after + 1 + (line.length - lstrip(line).length)
      reader.value(item, start, after + 1 + rstrip(line).length, name)
    }
    return
  }
  const following = items[index + 1]
  if (!following || following.element.page !== item.element.page || following.element.kind === 'table') return
  const line = following.text.split('\n', 1)[0] ?? ''
  if (strip(line) && !hits(line, labels).length) {
    reader.value(following, line.length - lstrip(line).length, rstrip(line).length, name)
  }
}

/** `LabelFinder.find`: the values that follow a label in the document's language (every language when unknown). */
export function findLabels(document: Document, ctx: FinderContext): Candidate[] {
  const language = ctx.language ?? document.languages[0] ?? null
  const labels = labelsFor(language).filter(([name]) => wantedLabel(name, ctx))
  const reader = new Reader(new Found('finance.labels', document.doc_id), { language })
  const items = finderTexts(document, false)
  for (const currencyFirst of [true, false]) {
    items.forEach((item, index) => {
      for (const [offset, line] of lines(item.text)) {
        const found = hits(line, labels)
        found.forEach((hit, number) => {
          if (hit.field === SKIP || (hit.field === 'currency') !== currencyFirst) return
          const stop = found[number + 1]?.start ?? line.length
          const lead = LEAD.exec(line.slice(hit.end, stop))
          const begin = hit.end + (lead ? lead[0].length : 0)
          if (strip(line.slice(begin, stop))) reader.value(item, offset + begin, offset + stop, hit.field)
          else below(items, index, offset + line.length, reader, hit.field, labels)
        })
      }
    })
  }
  return reader.found.candidates
}

// ── finance.iban, finance.reference, finance.vat_id ─────────────────────────────────────────────────────

const IBAN_START = /(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}(?=[ ]?[A-Z0-9])/g
const QR_REFERENCE = /(?<![0-9])(?<![0-9] )[0-9]{2}(?: ?[0-9]{5}){5}(?![0-9])(?! [0-9])/g
const CREDITOR_REFERENCE = /(?<![A-Za-z0-9])RF[0-9]{2}(?: ?[A-Z0-9]{1,4}){1,6}(?![A-Za-z0-9])/g
const VAT_START = /(?<![A-Za-z0-9])(?:CHE|ATU|BE|DE|DK|EL|ES|FI|FR|GB|IE|IT|LU|NL|PL|PT|SE)(?=[- ]?[0-9A-Z])/g

/** `_run`: the ends of the token run from `start`, longest first: capitals and digits, one separator between. */
export function tokenRun(text: string, start: number, longest: number): number[] {
  const ends: number[] = []
  let count = 0
  let index = start
  while (index < text.length && count < longest) {
    const ch = text[index] ?? ''
    if (isAsciiChar(ch) && ((ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z'))) {
      count += 1
      index += 1
      ends.push(index)
    } else if (' -.'.includes(ch) && count && index + 1 < text.length && isAsciiChar(text[index + 1] ?? '') &&
      isAlnumChar(text[index + 1] ?? '')) {
      index += 1
    } else {
      break
    }
  }
  return [...new Set(ends)].sort((a, b) => b - a)
}

/** `_compact`: capitals and digits only. */
export function compactId(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** The character at a UTF-16 offset is a letter or digit (Python `text[end].isalnum()`). */
function alnumAt(text: string, at: number): boolean {
  const cp = text.codePointAt(at)
  return cp !== undefined && isAlnumChar(String.fromCodePoint(cp))
}

/** `IbanFinder.find`: every IBAN-shaped token of a known country, with the mod-97 result attached. */
export function findIbans(document: Document, ctx: FinderContext): Candidate[] {
  if (!wants(ctx, 'iban')) return []
  const found = new Found('finance.iban', document.doc_id)
  for (const item of finderTexts(document)) {
    for (const match of item.text.matchAll(IBAN_START)) {
      const length = ibanLength(match[0].slice(0, 2))
      if (length === null) continue
      const start = match.index
      const end = tokenRun(item.text, start, length).find((e) => compactId(item.text.slice(start, e)).length === length)
      if (end === undefined || (end < item.text.length && alnumAt(item.text, end))) continue
      const value = compactId(item.text.slice(start, end))
      const holds = ibanValid(value) && ibanOk(value)
      found.add(item, start, end, 'iban', 'string', value,
        { checks: [check('finance.iban_mod97', holds, 'check digits of the IBAN')] })
    }
  }
  return found.candidates
}

/** `ReferenceFinder.find`: Swiss QR references whose check digit holds, and every ISO 11649 reference. */
export function findReferences(document: Document, ctx: FinderContext): Candidate[] {
  if (!wants(ctx, 'reference')) return []
  const found = new Found('finance.reference', document.doc_id)
  for (const item of finderTexts(document)) {
    for (const match of item.text.matchAll(QR_REFERENCE)) {
      const value = compactId(match[0])
      if (qrReferenceOk(value)) {
        found.add(item, match.index, match.index + match[0].length, 'reference', 'string', value,
          { checks: [check('finance.qr_reference', true, 'check digit of the QR reference')] })
      }
    }
    for (const match of item.text.matchAll(CREDITOR_REFERENCE)) {
      const value = compactId(match[0])
      const holds = iso11649Ok(value) && value.length <= 25
      found.add(item, match.index, match.index + match[0].length, 'reference', 'string', value,
        { checks: [check('finance.creditor_reference', holds, 'check digits of the reference')] })
    }
  }
  return found.candidates
}

/** `_vat_value`: the compact VAT number when its country's validator accepts it, else null. */
export function vatValue(text: string): string | null {
  const compact = compactId(text)
  try {
    if (compact.startsWith('CHE')) return chVat(compact).slice(0, 12)
    if (compact.startsWith('GB')) return `GB${gbVat(compact)}`
    return euVat(compact)
  } catch (error) {
    if (error instanceof VatError || error instanceof VatUnported) return null // never proposed unjudged
    throw error
  }
}

// words before a VAT number on its line that say whose it is (en, de, fr, it), folded
const SUPPLIER_CUES = ['supplier', 'seller', 'vendor', 'our vat', 'lieferant', 'verkaufer', 'verkäufer',
  'leistungserbringer', 'fournisseur', 'vendeur', 'prestataire', 'fornitore', 'venditore', 'cedente', 'prestatore']
const CUSTOMER_CUES = ['customer', 'client', 'buyer', 'kunde', 'käufer', 'kaufer', 'leistungsempfänger', 'empfänger',
  'acheteur', 'acquéreur', 'preneur', 'cliente', 'acquirente', 'committente', 'cessionario', 'destinatario']

/** `_vat_role`: 'supplier' or 'customer' when a label before the number on its line says whose it is. */
function vatRole(text: string, start: number): 'supplier' | 'customer' | null {
  const from = start > 0 ? text.lastIndexOf('\n', start - 1) + 1 : 0
  const line = foldText(text.slice(from, start))
  let best: [number, 'supplier' | 'customer'] | null = null
  for (const [role, cues] of [['supplier', SUPPLIER_CUES], ['customer', CUSTOMER_CUES]] as const) {
    for (const cue of cues) {
      if (!line.includes(cue)) continue
      const at = line.lastIndexOf(cue)
      if (best === null || at > best[0] || (at === best[0] && role > best[1])) best = [at, role]
    }
  }
  return best ? best[1] : null
}

/** `VatFinder.find`: VAT numbers that pass their validator; a label before one may say it is the customer's. */
export function findVatIds(document: Document, ctx: FinderContext): Candidate[] {
  if (!wants(ctx, 'supplier_vat_id')) return []
  const found = new Found('finance.vat_id', document.doc_id)
  const hitsFound: Array<[Text, number, number, string]> = []
  for (const item of finderTexts(document)) {
    for (const match of item.text.matchAll(VAT_START)) {
      for (const end of tokenRun(item.text, match.index, 17)) {
        if (end < item.text.length && alnumAt(item.text, end)) continue
        const value = vatValue(item.text.slice(match.index, end))
        if (value !== null) {
          hitsFound.push([item, match.index, end, value])
          break
        }
      }
    }
  }
  const roles = hitsFound.map(([item, start]) => vatRole(item.text, start))
  const labelled = new Set(hitsFound.filter((_, i) => roles[i] === 'supplier').map(([, , , value]) => value))
  hitsFound.forEach(([item, start, end, value], i) => {
    const role = roles[i]
    if (role === 'customer') return
    let confidence: number
    let reason: string
    if (role === 'supplier') {
      const several = labelled.size > 1
      confidence = several ? 0.6 : 0.9
      reason = several ? "several numbers are labelled the supplier's" : "labelled the supplier's"
    } else {
      confidence = 0.5
      reason = 'no label says whose VAT number this is'
    }
    found.add(item, start, end, 'supplier_vat_id', 'string', value,
      { confidence, reason, checks: [check('finance.vat_id', true, "VAT number's validator checks")] })
  })
  return found.candidates
}
