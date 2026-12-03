/**
 * The rules planner (`planning/planner.py` `plan_rules`, called as `planning/service.py` `plan_by_rules` does):
 * one plain-language request becomes a TaskSpec. The installed packs are the finance pack only.
 */
import type { Budget, FieldSpec, TaskSpec, TaskType } from '@/api/types'

import { DOC_TYPES, SCHEMAS, type SchemaSpec } from './finance'
import { WORD, casefold, collapseSpaces, escapeRe, rstrip, strip } from './py'
import { ARITHMETIC_CUES, DOC_TYPE_WORDS, FIELD_WORDS, HANDWRITING_CUES, KNOWN_CHECKS, TASK_CUES } from './vocabulary'

const ARITHMETIC_CHECKS = ['finance.invoice_arithmetic', 'finance.statement_reconciles', 'generic.sum']
const B = `(?<!${WORD})` // Python \b before a word character
const E = `(?!${WORD})` // Python \b after a word character
const SPLIT = new RegExp(`,|;|${B}and${E}|${B}und${E}|${B}et${E}|${B}e${E}|${B}sowie${E}`, 'u')
const BODY = new RegExp(`${B}(?:list|extract|give me|from|of|aus|von|de|da)${E}`, 'iu')
const CUT = new RegExp(`${B}(?:from|in|of|aus|dans|da|for each|for every)${E}`, 'iu')
const NAME = /^[a-z][a-z0-9_]*$/
const PY_ISALPHA_ASCII = /^[a-z]/

const DEFAULT_BUDGET: Budget = { max_level: 4, max_cost: null, max_seconds: null, allow_remote: false }

/** `fold`: NFKC, case-folded, whitespace runs as one space, padded with one space each side. */
export function fold(text: string): string {
  return ` ${strip(casefold(collapseSpaces(text.normalize('NFKC'))))} `
}

/** `_take`: find a phrase at a word start and blank it out, so a shorter phrase cannot match it again. */
function take(text: string, phrase: string): [string, boolean] {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRe(casefold(phrase))}(?![\\p{L}\\p{N}_-])`, 'u')
  const match = pattern.exec(text)
  if (!match) return [text, false]
  const end = match.index + match[0].length
  return [text.slice(0, match.index) + ' '.repeat(match[0].length) + text.slice(end), true]
}

function cued(text: string, name: keyof typeof TASK_CUES): boolean {
  return TASK_CUES[name].some((cue) => text.includes(cue))
}

/** `_task`: the task from the cue words. */
function task(text: string, hasFields: boolean): TaskType {
  if (cued(text, 'convert') && !hasFields) return 'convert'
  for (const name of ['compare', 'classify', 'summarise'] as const) {
    if (cued(text, name)) return name
  }
  if (hasFields && (cued(text, 'extract') || !cued(text, 'answer'))) return 'extract'
  // Python: `text.rstrip().endswith("? ")`, which never holds after rstrip; kept as it is.
  if (cued(text, 'answer') || rstrip(text).endsWith('? ')) return 'answer'
  if (cued(text, 'find')) return 'find'
  if (cued(text, 'extract')) return 'extract'
  return 'convert'
}

/** `_doc_types`: the document types the request names, of the installed packs, in vocabulary order. */
function docTypes(text: string, known: ReadonlySet<string>): string[] {
  const found: string[] = []
  for (const [typeId, words] of DOC_TYPE_WORDS) {
    const longest = [...words].sort((a, b) => [...b].length - [...a].length)
    if (known.has(typeId) && longest.some((word) => take(text, word)[1])) found.push(typeId)
  }
  return found
}

/** `_fields`: match the request's words to the schema's fields, longest phrase first. */
function fields(text: string, allowed: Map<string, FieldSpec>): FieldSpec[] {
  const phrases = FIELD_WORDS.flatMap(([name, ps]) => ps.map((p) => [p, name] as const))
    .sort((a, b) => [...b[0]].length - [...a[0]].length)
  const found = new Map<string, FieldSpec>()
  let rest = text
  for (const [phrase, name] of phrases) {
    const spec = allowed.get(name)
    if (!spec) continue
    const [next, hit] = take(rest, phrase)
    rest = next
    if (hit && !found.has(name)) found.set(name, spec)
  }
  for (const [name, spec] of allowed) {
    const [next, hit] = take(rest, name.replace(/_/g, ' '))
    rest = next
    if (hit && !found.has(name)) found.set(name, spec)
  }
  const order = [...allowed.keys()]
  return [...found.values()].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
}

/** `_generic_fields`: fields from a list in the request ("sheet number, title and scale") when no schema fits. */
function genericFields(request: string): FieldSpec[] {
  const body = BODY.exec(request)
  let words = body ? request.slice(body.index + body[0].length) : request
  const cut = CUT.exec(words)
  if (cut) words = words.slice(0, cut.index)
  const out = new Map<string, FieldSpec>()
  for (const part of words.split(SPLIT)) {
    const name = [...strip(fold(part)).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')].slice(0, 40).join('')
    if (name && PY_ISALPHA_ASCII.test(name) && name.length > 1 && !out.has(name)) {
      out.set(name, spec(name, strip(part)))
    }
  }
  return [...out.values()]
}

function spec(name: string, description: string, type: FieldSpec['type'] = 'string'): FieldSpec {
  if (!NAME.test(name)) throw new Error(`a field name is lower-case letters, digits and _: ${name}`)
  return { name, description, type, unit: null, required: false, critical: false, hints: [], checks: [] }
}

/** `_kind`: the field type of an output-schema property. */
function kind(property: unknown): FieldSpec['type'] {
  if (typeof property !== 'object' || property === null || Array.isArray(property)) return 'string'
  const item = property as Record<string, unknown>
  if (item.format === 'date') return 'date'
  const type = 'type' in item ? item.type : 'string'
  if (type === 'array') return 'list'
  return type === 'string' || type === 'number' || type === 'integer' || type === 'boolean' || type === 'object'
    ? type : 'string'
}

/** Python `str(value)` for what a JSON schema may hold as a description. */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function fromSchema(outputSchema: Record<string, unknown>): FieldSpec[] {
  const properties = outputSchema.properties
  if (typeof properties !== 'object' || properties === null) return []
  return Object.entries(properties as Record<string, unknown>).map(([name, value]) => {
    const item = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
    return spec(name, 'description' in item ? pyStr(item.description) : name, kind(value))
  })
}

/**
 * Plan a request by rules, as `plan_by_rules` does with the finance pack installed and the registry's checks.
 *
 * Throws when an output-schema property is not a field name (`^[a-z][a-z0-9_]*$`), as FieldSpec validation does.
 */
export function planTask(
  ask: string | null,
  options: { outputSchema?: Record<string, unknown> | null; budget?: Partial<Budget> } = {},
): TaskSpec {
  const intent = ask ?? ''
  const outputSchema = options.outputSchema ?? null
  const text = fold(intent)
  const byName = new Map(SCHEMAS.map((s) => [s.name, s]))
  const types = docTypes(text, new Set(DOC_TYPES.map((d) => d.id)))
  let schema: SchemaSpec | undefined
  for (const typeId of types) {
    const first = DOC_TYPES.find((d) => d.id === typeId)?.schemas[0]
    if (first !== undefined && byName.has(first)) {
      schema = byName.get(first)
      break
    }
  }
  const questions: string[] = []
  let chosen: FieldSpec[]
  if (outputSchema !== null) chosen = fromSchema(outputSchema)
  else if (schema) chosen = fields(text, new Map(schema.fields.map((item) => [item.name, item])))
  else chosen = []
  const planned = task(text, chosen.length > 0)
  if (planned === 'extract' && !chosen.length) {
    chosen = genericFields(intent)
    if (chosen.length) {
      questions.push('No installed pack knows these fields, so they are read from labels as written. ' +
        'Default: keep them as plain text.')
    }
  }
  let recordChecks: string[] = []
  if (ARITHMETIC_CUES.some((cue) => text.includes(cue))) {
    const named = (schema?.record_checks ?? []).filter((c) => ARITHMETIC_CHECKS.includes(c))
    recordChecks = (named.length ? named : ['generic.sum']).filter((c) => KNOWN_CHECKS.has(c))
  }
  chosen = chosen.map((item) => ({ ...item, hints: [...item.hints], checks: item.checks.filter((c) => KNOWN_CHECKS.has(c)) }))
  const capabilities: string[] = []
  // The profile's capabilities are unknown to plan_by_rules, so the handwriting question is never asked.
  if (HANDWRITING_CUES.some((cue) => text.includes(cue))) capabilities.push('handwriting')
  if (['extract', 'answer', 'find'].includes(planned) && !types.length && !DOC_TYPES.length) {
    questions.push('No pack is installed to recognise the documents. Default: read every document.')
  }
  let groupBy: TaskSpec['group_by'] = 'document'
  if (chosen.some((item) => item.type === 'list') && schema) groupBy = schema.group_by
  return {
    intent, task: planned, doc_types: types, group_by: groupBy, fields: chosen, output_schema: outputSchema,
    record_checks: recordChecks, capabilities, questions: questions.slice(0, 1),
    budget: { ...DEFAULT_BUDGET, ...options.budget }, planner: 'rules',
  }
}

const READS_VALUES: readonly string[] = ['extract', 'classify', 'find', 'compare', 'reconcile']

/** `core/pipeline_task.py` `reads_values`: the task asks for values, so extract, verify and decide have work. */
export function readsValues(task: TaskSpec): boolean {
  return READS_VALUES.includes(task.task) && task.fields.length > 0
}
