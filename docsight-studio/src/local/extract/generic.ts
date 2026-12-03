/**
 * `browser.labels`: a label finder for the fields no finance finder reads (the fields a request names without a
 * pack, `supplier_name`, `customer_name`). This is the browser build's own addition; docsight has no such finder.
 *
 * A line starts with the field's name (`_` read as a space) or its description, compared without case and accents,
 * and the value follows: after a colon or on the same line, else on the next line (of the text, or the first line
 * of the next text on the page; for a table cell, the cell to its right). It is conservative: a value on the same
 * line without a colon must not start with a small letter (that is a sentence), a value is at most 120 characters,
 * and a date, number or integer field takes only text that reads as one. Candidates are `origin = "rule"`.
 */
import type { CheckResult, Document, FieldSpec, TaskSpec } from '@/api/types'

import { parseDate } from './dates'
import { Dec } from './decimal'
import { cellId, evidenceAt, finderTexts, type Text } from './document'
import { PACK_FINDER_FIELDS } from './finance'
import { parseMoney, parseNumber, readings, stripAccents } from './normalise'
import { casefold, isAlnumChar, isLowerChar, isSpace, isWordChar, lstrip, pyLen, rstrip, strip } from './py'
import { type Candidate, type Value } from './results'

export const GENERIC_PRODUCER = 'browser.labels'
const MAX_VALUE = 120
const SKIPPED_TYPES: ReadonlySet<string> = new Set(['list', 'object', 'boolean'])

/** The fields this finder reads: those of the task that no finance finder proposes, of a type it can read. */
export function genericFields(task: TaskSpec): FieldSpec[] {
  return task.fields.filter((f) => !PACK_FINDER_FIELDS.has(f.name) && !SKIPPED_TYPES.has(f.type))
}

interface Folded {
  text: string
  /** The offset in the original text of each folded character, and the original length at the end. */
  at: number[]
}

/** Case-folded, without accents, `_` and every whitespace run as one space; offsets kept. */
function folded(text: string): Folded {
  let out = ''
  const at: number[] = []
  let index = 0
  for (const ch of text) {
    const space = isSpace(ch) || ch === '_'
    const piece = space ? ' ' : casefold(stripAccents(ch))
    if (!(space && out.endsWith(' '))) {
      for (const unit of piece) {
        out += unit
        for (let k = 0; k < unit.length; k += 1) at.push(index)
      }
    }
    index += ch.length
  }
  at.push(text.length)
  return { text: out, at }
}

interface Label {
  field: FieldSpec
  words: string
}

function labelsOf(fields: readonly FieldSpec[]): Label[] {
  const out: Label[] = []
  for (const field of fields) {
    const seen = new Set<string>()
    for (const source of [field.name, field.description]) {
      const words = strip(folded(source).text)
      if (words && !seen.has(words)) {
        seen.add(words)
        out.push({ field, words })
      }
    }
  }
  return out.sort((a, b) => b.words.length - a.words.length)
}

/** Where the label of a line ends (offset in the line), and its field; null when no label starts the line. */
function labelAt(line: string, labels: readonly Label[]): [Label, number] | null {
  const lead = line.length - lstrip(line).length
  const form = folded(line.slice(lead))
  for (const label of labels) {
    if (!form.text.startsWith(label.words)) continue
    const next = form.text.slice(label.words.length, label.words.length + 1)
    if (next && isWordChar(next)) continue
    return [label, lead + (form.at[label.words.length] ?? line.length - lead)]
  }
  return null
}

function reading(ambiguous: boolean, others: string[]): CheckResult[] {
  if (!ambiguous) return []
  return [{ check: 'browser.reading', status: 'warn',
    message: 'The text can be read in more than one way; nothing on the page decides.', data: { others } }]
}

/** The value of a field read from text, typed by the field; null when the text is no such value. */
function typed(field: FieldSpec, text: string, language: string | null):
  { value: Value; unit: string | null; checks: CheckResult[] } | null {
  if (field.type === 'date') {
    const read = parseDate(text, { language })
    if (read.value === null) return null
    return { value: read.value, unit: null,
      checks: reading(read.ambiguous, [read.alternative, ...read.others].filter((d): d is string => d !== null)) }
  }
  if (field.type === 'number') {
    const read = parseMoney(text, { language })
    if (read.value === null) return null
    return { value: read.value, unit: read.currency,
      checks: reading(read.ambiguous, readings(read).slice(1).map((v) => v.plain())) }
  }
  if (field.type === 'integer') {
    const read = parseNumber(text, { language })
    if (read.value === null || read.percent || read.decimals || read.ambiguous) return null
    return { value: Dec.parse(read.value.plain()), unit: null, checks: [] }
  }
  return { value: text, unit: null, checks: [] }
}

/** `browser.labels`: values after the labels of the fields no finance finder reads. */
export function findGenericLabels(document: Document, task: TaskSpec): Candidate[] {
  const fields = genericFields(task)
  if (!fields.length) return []
  const labels = labelsOf(fields)
  const language = document.languages[0] ?? null
  const items = finderTexts(document)
  const out: Candidate[] = []

  const propose = (item: Text, start: number, end: number, field: FieldSpec): void => {
    const lead = item.text.slice(start, end)
    const begin = start + (lead.length - lstrip(lead).length)
    const stop = start + rstrip(lead).length
    const text = item.text.slice(begin, stop)
    if (!text || pyLen(text) > MAX_VALUE || ![...text].some(isAlnumChar)) return
    if (labelAt(text, labels)) return // the next line is another label, not a value
    const value = typed(field, text, language)
    if (value === null) return
    out.push({
      field: field.name, type: field.type, value: value.value, unit: value.unit, raw: text,
      evidence: [evidenceAt(document.doc_id, item, begin, stop)], origin: 'rule',
      level: item.element.provenance.level, producer: GENERIC_PRODUCER, checks: value.checks, confidence: null,
      confidence_reason: '',
    })
  }

  const below = (index: number, after: number, field: FieldSpec): void => {
    const item = items[index]
    if (!item) return
    if (item.cell !== null) {
      const [, row = '0', col = '0'] = /^r(\d+)c(\d+)$/.exec(item.cell) ?? []
      const right = items.find((other) => other.element === item.element &&
        other.cell === cellId(Number(row), Number(col) + 1))
      if (right) propose(right, 0, (right.text.split('\n', 1)[0] ?? '').length, field)
      return
    }
    const rest = item.text.slice(after + 1)
    if (after < item.text.length && strip(rest)) {
      const line = rest.split('\n', 1)[0] ?? ''
      if (strip(line)) propose(item, after + 1, after + 1 + line.length, field)
      return
    }
    const following = items[index + 1]
    if (!following || following.element.page !== item.element.page || following.cell !== null) return
    propose(following, 0, (following.text.split('\n', 1)[0] ?? '').length, field)
  }

  items.forEach((item, index) => {
    let offset = 0
    for (const line of item.text.split('\n')) {
      const found = labelAt(line, labels)
      if (found) {
        const [label, end] = found
        const rest = line.slice(end)
        const colon = lstrip(rest).startsWith(':')
        const from = colon ? end + (rest.length - lstrip(rest).length) + 1 : end
        const value = line.slice(from)
        if (!strip(value)) below(index, offset + line.length, label.field)
        else if (colon || !isLowerChar([...lstrip(value)][0] ?? '')) {
          propose(item, offset + from, offset + line.length, label.field)
        }
      }
      offset += line.length + 1
    }
  })
  return out
}
