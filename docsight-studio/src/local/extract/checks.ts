/**
 * The checks the browser runs on a record of one document: the check runner (`checks/base.py` `run_checks`), the
 * check digits (`checks/identifiers.py`), `finance.vat_id` (`packs/finance/checks_ids.py`), `generic.date_plausible`
 * (`checks/formats.py`), `finance.invoice_arithmetic` and `finance.currency` (`packs/finance/checks_records.py`),
 * with the arithmetic of `checks/arithmetic.py` and the readers of `checks/values.py` and `checks/paths.py`.
 *
 * A record here is flat: top-level fields only, as the browser reads no list items. The other checks of the
 * registry skip with a sentence that says the browser does not run them; they never pass.
 */
import type { CheckResult, FieldSpec, FieldValue, TaskSpec } from '@/api/types'

import { casOk, ean13Ok, ibanOk, iso11649Ok, luhnOk, qrReferenceOk } from './checksums'
import { findDates, isoDate, parseDate, type DateResult } from './dates'
import { Dec } from './decimal'
import { isCurrency, minorUnit, type Hints } from './normalise'
import { isAlnumChar, pyFloat, pyRepr, strip } from './py'
import { combine, failed, outcome, passed, skipped, warned, type RuleOutcome } from './results'
import { VatError, VatUnported, chUid, euVat, gbVat } from './vat'

/** The levels of the checks of the registry (`docsight.checks` entry points). */
const LEVELS: Readonly<Record<string, 'field' | 'record' | 'document' | 'corpus'>> = {
  'chemistry.cas_checksum': 'field', 'chemistry.conditions_plausible': 'field', 'chemistry.formula_matches': 'record',
  'chemistry.smiles_valid': 'field', 'chemistry.stoichiometry': 'record', 'chemistry.unit': 'field',
  'chemistry.yield_range': 'record', 'finance.ahv_ean13': 'field', 'finance.creditor_reference': 'field',
  'finance.currency': 'record', 'finance.duplicate_invoice': 'corpus', 'finance.iban_mod97': 'field',
  'finance.invoice_arithmetic': 'record', 'finance.luhn': 'field', 'finance.mrz_check_digits': 'record',
  'finance.name_matches': 'corpus', 'finance.no_carried_forward': 'record', 'finance.payload_matches_page': 'record',
  'finance.qr_reference': 'field', 'finance.statement_reconciles': 'record', 'finance.vat_id': 'field',
  'generic.cross_document': 'corpus', 'generic.date_order': 'record', 'generic.date_plausible': 'field',
  'generic.engines_agree': 'field', 'generic.evidence_found': 'field', 'generic.number_format': 'field',
  'generic.schema': 'record', 'generic.self_consistency': 'field', 'generic.sum': 'record',
  'generic.support_judge': 'field', 'generic.table_grid': 'document', 'generic.unit': 'field',
  'generic.value_in_quote': 'field', 'plans.areas_sum': 'record', 'plans.budget_sum': 'record',
  'plans.dates_order': 'record', 'plans.dimension_chain': 'record', 'plans.duration_consistent': 'record',
  'plans.inside_project_range': 'record', 'plans.no_cycles': 'record', 'plans.number_pattern': 'corpus',
  'plans.predecessors_exist': 'record', 'plans.revisions_ordered': 'record', 'plans.scale_format': 'field',
  'plans.sheet_set_complete': 'corpus',
}
const NEEDS_MODEL: ReadonlySet<string> = new Set(['generic.self_consistency', 'generic.support_judge'])

/** `CheckConfig`'s defaults that the ported checks read. */
const MAX_DIGITS = 30
const MAX_SIBLINGS = 40
const MAX_LISTED = 5
const MAX_STORED = 50
const EARLIEST = '1900-01-01'
const LATEST = '2100-12-31'
const DEFAULT_MINOR_UNITS = 2
const CASH_ROUNDING: Readonly<Record<string, number>> = { CHF: 5 }
const CURRENCY_FIELDS: readonly string[] = ['currency']

/** A record of one document by field name, as `verify` nests it (top-level leaves only). */
export type Fields = Readonly<Record<string, FieldValue>>

/** What a check may read besides its target (`CheckContext`): the task and the language of the document. */
export interface CheckEnv {
  task: TaskSpec
  language: string | null
}

interface Leaf {
  path: string
  value: FieldValue['value']
  raw: string | null
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** `paths.resolve` on a flat record: the leaf a bare name names; null for a path into a list or nested record. */
function find(fields: Fields, path: string): Leaf[] | null {
  if (!NAME.test(path) || !Object.hasOwn(fields, path)) return null
  const item = fields[path]
  return item ? [{ path, value: item.value, raw: typeof item.raw === 'string' ? item.raw : null }] : null
}

function leaves(fields: Fields): Leaf[] {
  return Object.entries(fields).map(([path, item]) =>
    ({ path, value: item.value, raw: typeof item.raw === 'string' ? item.raw : null }))
}

/** `checks_support.leaf`: the one value a path names, or null. */
function leafAt(fields: Fields, path: string): Leaf | null {
  const found = find(fields, path)
  return found !== null && found.length === 1 ? (found[0] ?? null) : null
}

const PLAIN_NUMBER = /^[+-]?[0-9]+(?:\.[0-9]+)?$/
const FLOAT_REPR = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:e([+-][0-9]+))?$/

/** `as_decimal`: a stored value as an exact number; null for a bool, text in a document convention, or too long. */
export function asDecimal(value: unknown): Dec | null {
  let number: Dec
  if (typeof value === 'boolean' || value === null || value === undefined) return null
  if (value instanceof Dec) number = value
  else if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    if (Number.isInteger(value) && Math.abs(value) < 2 ** 53) number = Dec.fromInt(value)
    else {
      const match = FLOAT_REPR.exec(pyFloat(value)) // Decimal(repr(value))
      if (!match) return null
      const [, sign = '', whole = '0', fraction = '', shift = '0'] = match
      number = new Dec(sign ? 1 : 0, BigInt(`${whole}${fraction}`), Number(shift) - fraction.length)
    }
  } else if (typeof value === 'string' && PLAIN_NUMBER.test(strip(value))) number = Dec.parse(strip(value))
  else return null
  if (number.adjusted() >= MAX_DIGITS || number.exp < -MAX_DIGITS) return null
  return number
}

/** `checks_support.number`: a field as an exact number, or null when it is missing or no number. */
function numberAt(fields: Fields, path: string): Dec | null {
  const item = leafAt(fields, path)
  return item === null || item.value === null ? null : asDecimal(item.value)
}

/** `checks_support.present`: the record has a value at a path. */
function present(fields: Fields, path: string): boolean {
  const item = leafAt(fields, path)
  return item !== null && item.value !== null
}

/** `checks_support.text`: a field as text, or null when it is missing or blank. */
function textAt(fields: Fields, path: string): string | null {
  const item = leafAt(fields, path)
  return item === null || item.value === null || !strip(pyStr(item.value)) ? null : pyStr(item.value)
}

/** `checks_support.count`: the items of a list field; the browser reads none. */
function count(fields: Fields, name: string): number {
  const item: unknown = Object.hasOwn(fields, name) ? fields[name] : undefined
  return Array.isArray(item) ? item.length : 0
}

function specOf(task: TaskSpec, name: string): FieldSpec | null {
  return task.fields.find((item) => item.name === name) ?? null
}

/**
 * `currency_of`: the record's currency field, else the unit of the field's spec. A spec whose unit is no currency
 * names no currency; docsight says so only for a unit it knows (`lookup_unit`), which the browser does not have.
 */
function currencyOf(fields: Fields, spec: FieldSpec | null): string | null {
  const unit = spec?.unit ?? null
  if (unit && !isCurrency(unit)) return null
  for (const path of CURRENCY_FIELDS) {
    for (const item of find(fields, path) ?? []) {
      if (typeof item.value === 'string' && isCurrency(item.value)) return strip(item.value).toUpperCase()
    }
  }
  return isCurrency(unit) ? strip(unit ?? '').toUpperCase() : null
}

// ── arithmetic.py ────────────────────────────────────────────────────────────────────────────────────────

function judge(name: string, what: string, computed: Dec, stated: Dec, allowed: Dec): RuleOutcome {
  const difference = computed.sub(stated)
  const holds = difference.abs().cmp(allowed) <= 0
  const data = { computed, stated, difference, allowed }
  if (holds && difference.isZero) return outcome(name, 'pass', `${name}: ${what} ${computed.plain()}, as stated.`, data)
  if (holds) {
    return outcome(name, 'pass',
      `${name}: ${what} ${computed.plain()}, within ${allowed.plain()} of the stated ${stated.plain()}.`, data)
  }
  return outcome(name, 'fail', `${name}: ${what} ${computed.plain()} but the document states ${stated.plain()}; ` +
    `the difference is ${difference.abs().plain()} (allowed: ${allowed.plain()}).`, data)
}

/** `sum_outcome`: the `plus` parts less the `minus` parts against a stated total. */
export function sumOutcome(name: string, plus: readonly Dec[], stated: Dec, allowed: Dec, minus: readonly Dec[] = []):
  RuleOutcome {
  const zero = Dec.fromInt(0)
  const computed = plus.reduce((a, b) => a.add(b), zero).sub(minus.reduce((a, b) => a.add(b), zero))
  return judge(name, 'the parts add up to', computed, stated, allowed)
}

/** `product_outcome`: factors multiplied, the point moved `shift` places left, against a stated number. */
export function productOutcome(name: string, factors: readonly Dec[], stated: Dec, allowed: Dec, shift = 0):
  RuleOutcome {
  const computed = factors.reduce((a, b) => a.mul(b), Dec.fromInt(1)).scaleb(-shift)
  return judge(name, 'the product is', computed, stated, allowed)
}

// ── field checks ─────────────────────────────────────────────────────────────────────────────────────────

interface Checksum {
  what: string
  rule: string
  holds: (text: string) => boolean
}

const CHECKSUMS: Readonly<Record<string, Checksum>> = {
  'finance.iban_mod97': { what: 'IBAN', rule: 'ISO 7064 mod 97', holds: ibanOk },
  'finance.creditor_reference': { what: 'creditor reference', rule: 'ISO 11649', holds: iso11649Ok },
  'finance.qr_reference': { what: 'QR reference', rule: 'modulo 10, recursive', holds: qrReferenceOk },
  'finance.ahv_ean13': { what: 'AHV number', rule: 'EAN-13', holds: ean13Ok },
  'finance.luhn': { what: 'number', rule: 'Luhn', holds: luhnOk },
  'chemistry.cas_checksum': { what: 'CAS number', rule: 'CAS check digit', holds: casOk },
}

/** `_Checksum.run`. */
function checksum(id: string, spec: Checksum, leaf: Leaf): CheckResult {
  const value = leaf.value
  const text = typeof value === 'number' && Number.isInteger(value) ? String(value) : value
  if (typeof text !== 'string' || !strip(text)) return skipped(id, `There is no ${spec.what} to check.`)
  if (spec.holds(text)) return passed(id, `The check digits of the ${spec.what} hold (${spec.rule}).`)
  const rawPasses = Boolean(leaf.raw) && spec.holds(leaf.raw ?? '')
  let message = `The check digits of the ${spec.what} do not hold (${spec.rule}).`
  if (rawPasses) message += ' The text on the page passes: the value was changed after it was read.'
  return failed(id, message, { raw_passes: rawPasses })
}

function pyStr(value: FieldValue['value']): string {
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : pyFloat(value)
  return String(value)
}

/** `VatNumber.run`; a number of an EU state whose validator the browser lacks skips. */
function vatId(leaf: Leaf): CheckResult {
  const id = 'finance.vat_id'
  const value = leaf.value === null ? null : strip(pyStr(leaf.value))
  if (!value) return skipped(id, 'There is no VAT number to check.')
  const compact = [...value.toUpperCase()].filter(isAlnumChar).join('')
  try {
    if (compact.startsWith('CHE')) chUid([...compact].slice(0, 12).join(''))
    else if (compact.startsWith('GB')) gbVat(compact)
    else euVat(compact)
  } catch (error) {
    if (error instanceof VatError) return failed(id, `The VAT number does not pass its validator: ${error.kind}.`)
    if (error instanceof VatUnported) {
      return skipped(id, 'The browser has no validator for VAT numbers of this country: the number stays unverified.',
        { browser: true })
    }
    throw error
  }
  return passed(id, 'The VAT number passes the validator of its country.')
}

/** `as_date`: ISO text `YYYY-MM-DD` as a date of the calendar, else null. */
function asDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(strip(value))
  return match ? isoDate(Number(match[1]), Number(match[2]), Number(match[3])) : null
}

const datesOf = (item: DateResult): string[] =>
  [item.value, item.alternative, ...item.others].filter((d): d is string => d !== null)

/** `DatePlausible.run`, with the default range of `CheckConfig.date_range` and no day of the run. */
function datePlausible(leaf: Leaf, fields: Fields, env: CheckEnv): CheckResult {
  const id = 'generic.date_plausible'
  if (leaf.value === null) return skipped(id, 'The field has no value.')
  const siblings: string[] = []
  for (const other of leaves(fields)) {
    if (siblings.length >= MAX_SIBLINGS) break
    if (other.path === leaf.path || !other.raw) continue
    if (asDate(other.value) !== null) siblings.push(other.raw)
  }
  const hints: Hints = { language: env.language, siblings, earliest: EARLIEST, latest: LATEST }
  let stated = asDate(leaf.value)
  let twoWays = ''
  if (stated === null) {
    const written = typeof leaf.value === 'string' ? parseDate(leaf.value, hints) : null
    if (written === null || written.value === null) {
      const shown = typeof leaf.value === 'string' ? pyRepr(leaf.value) : pyStr(leaf.value)
      return failed(id, `The value ${shown} is not a date.`)
    }
    stated = written.value
    twoWays = written.ambiguous ? written.note : ''
  }
  if (leaf.raw) {
    const read = parseDate(leaf.raw, hints)
    const found = read.value !== null ? [read] : findDates(leaf.raw, hints)
    const seen = found.map((item) => item.value).filter((d): d is string => d !== null)
    if (!seen.length) {
      return failed(id, `The text '${leaf.raw}' is not a date in any form the library knows.`,
        { date: stated, readings: [] })
    }
    const day = stated
    const holding = found.filter((item) => datesOf(item).includes(day))
    if (!holding.length) {
      const reads = seen.slice(0, MAX_LISTED).join(' and ')
      return failed(id, `The text '${leaf.raw}' reads ${reads}; the value is ${stated}.`,
        { date: stated, readings: seen.slice(0, MAX_STORED) })
    }
    if (!holding.some((item) => item.value === day && !item.ambiguous)) twoWays = holding[0]?.note ?? ''
  }
  if (stated < EARLIEST || stated > LATEST) {
    return failed(id, `The date ${stated} lies outside the range set for this field: ${EARLIEST} to ${LATEST}.`,
      { date: stated, earliest: EARLIEST, latest: LATEST })
  }
  if (twoWays) return warned(id, `The date can be read two ways: ${twoWays}.`, { date: stated })
  return passed(id, `The date ${stated} parses and lies in its range.`, { date: stated })
}

// ── record checks ────────────────────────────────────────────────────────────────────────────────────────

const scale = (minor: Dec, units: number): Dec => minor.mul(Dec.fromInt(units))

/** `InvoiceArithmetic._net` (EN 16931 BR-CO-13). */
function netRule(fields: Fields, linesTotal: Dec | null, net: Dec | null, allowed: Dec): RuleOutcome {
  const name = 'the net amount is the lines total less allowances plus charges'
  if (linesTotal === null || net === null) return outcome(name, 'n/a')
  const allowances = numberAt(fields, 'allowances_total')
  const charges = numberAt(fields, 'charges_total')
  if ((allowances === null && present(fields, 'allowances_total')) ||
    (charges === null && present(fields, 'charges_total'))) {
    return outcome(name, 'skip', `${name}: an allowance or charge total is not a number.`)
  }
  return sumOutcome(name, [linesTotal, ...(charges !== null ? [charges] : [])], net, allowed,
    allowances !== null ? [allowances] : [])
}

/** `InvoiceArithmetic._due` (EN 16931 BR-CO-16). */
function dueRule(fields: Fields, total: Dec | null, allowed: Dec): RuleOutcome {
  const name = 'the amount due is the total less the prepaid amount plus rounding'
  const due = numberAt(fields, 'amount_due')
  if (due === null) {
    if (present(fields, 'amount_due')) return outcome(name, 'skip', `${name}: the amount due is not a number.`)
    return outcome(name, 'n/a')
  }
  if (total === null) return outcome(name, 'skip', `${name}: the total is missing.`)
  const prepaid = numberAt(fields, 'prepaid_amount')
  const rounding = numberAt(fields, 'rounding_amount')
  if ((prepaid === null && present(fields, 'prepaid_amount')) ||
    (rounding === null && present(fields, 'rounding_amount'))) {
    return outcome(name, 'skip', `${name}: the prepaid or the rounding amount is not a number.`)
  }
  return sumOutcome(name, [total, ...(rounding !== null ? [rounding] : [])], due, allowed,
    prepaid !== null ? [prepaid] : [])
}

/**
 * `InvoiceArithmetic.run` with the default `ArithmeticParams`. The browser reads no line items, so the rules on
 * lines are never judged (`n/a`), as for an invoice whose lines docsight did not read either.
 */
function invoiceArithmetic(fields: Fields, env: CheckEnv): CheckResult {
  const id = 'finance.invoice_arithmetic'
  const currency = currencyOf(fields, specOf(env.task, 'total_amount'))
  const minor = minorUnit(currency, DEFAULT_MINOR_UNITS)
  const lines = count(fields, 'line_items')
  const outcomes: RuleOutcome[] = [outcome('line amounts', 'n/a')]
  const net = numberAt(fields, 'net_amount')
  const linesTotal = numberAt(fields, 'lines_total')
  const label = linesTotal !== null ? 'lines_total' : 'net_amount'
  const against = linesTotal ?? net
  const name = `the lines add up to ${label}`
  if (!lines || against === null) outcomes.push(outcome(name, 'n/a'))
  else outcomes.push(outcome(name, 'skip', `${name}: a line has no amount.`))
  outcomes.push(netRule(fields, linesTotal, net, scale(minor, 1)))
  const vat = numberAt(fields, 'vat_amount')
  const rate = numberAt(fields, 'vat_rate')
  const total = numberAt(fields, 'total_amount')
  if (net !== null && rate !== null && vat !== null) {
    outcomes.push(productOutcome('net times the VAT rate is the VAT', [net, rate], vat, scale(minor, 1), 2))
  } else if (present(fields, 'vat_rate') || present(fields, 'vat_amount')) {
    outcomes.push(outcome('VAT', 'skip', 'VAT: the net amount, the rate or the VAT is missing.'))
  }
  const cash = CASH_ROUNDING[(currency ?? '').toUpperCase()] ?? 0
  if (net !== null && vat !== null && total !== null) {
    outcomes.push(sumOutcome('net plus VAT is the total', [net, vat], total, scale(minor, Math.max(1, cash))))
  } else if (present(fields, 'total_amount')) {
    outcomes.push(outcome('total', 'skip', 'total: the net amount or the VAT is missing.'))
  }
  outcomes.push(dueRule(fields, total, scale(minor, Math.max(1, cash))))
  return combine(id, outcomes, 'The record has no amounts to check.', MAX_LISTED)
}

/** `CurrencyCheck.run`. */
function currencyCheck(fields: Fields): CheckResult {
  const id = 'finance.currency'
  const found = leaves(fields).filter((leaf) =>
    CURRENCY_FIELDS.includes(leaf.path.split('.').pop() ?? '') && leaf.value !== null)
  if (!found.length) return skipped(id, 'The record states no currency.')
  const wrong = found.filter((leaf) => !(typeof leaf.value === 'string' && isCurrency(leaf.value) &&
    strip(leaf.value) === strip(leaf.value).toUpperCase())).map((leaf) => leaf.path)
  if (wrong.length) return failed(id, `Not an ISO 4217 code: ${wrong.slice(0, MAX_LISTED).join(', ')}.`, { fields: wrong })
  const codes = [...new Set(found.map((leaf) => strip(pyStr(leaf.value))))].sort()
  if (codes.length > 1) {
    return warned(id, `The record states ${codes.length} currencies; amounts of one total are in one currency ` +
      'unless the document says otherwise.', { currencies: codes })
  }
  return passed(id, `One currency, ${codes[0] ?? ''}.`, { currency: codes[0] })
}

/** A check of the registry that the browser build does not run: it skips and never passes. */
function notInBrowser(id: string): CheckResult {
  return skipped(id, `The check ${id} does not run in the browser: the value stays unverified.`, { browser: true })
}

/** Record checks whose answer for a record without list items is known; the others do not run in the browser. */
function recordCheck(id: string, fields: Fields, env: CheckEnv): CheckResult {
  switch (id) {
    case 'finance.invoice_arithmetic':
      return invoiceArithmetic(fields, env)
    case 'finance.currency':
      return currencyCheck(fields)
    case 'generic.sum':
      return skipped(id, 'No parts and total were named for this check.')
    case 'finance.no_carried_forward':
      return skipped(id, 'The record has no transactions.')
    case 'finance.mrz_check_digits':
      if ([1, 2, 3].some((n) => textAt(fields, `mrz_line${n}`) !== null)) return notInBrowser(id)
      return skipped(id, 'The record has no machine-readable zone.')
    case 'finance.statement_reconciles': {
      const opening = numberAt(fields, 'opening_balance')
      const closing = numberAt(fields, 'closing_balance')
      if (opening === null || closing === null) {
        const missing = opening === null ? 'opening' : 'closing'
        return skipped(id, `The statement cannot be reconciled: its ${missing} balance is missing.`)
      }
      return skipped(id, 'The browser reads no statement lines, so the statement cannot be reconciled here.',
        { browser: true })
    }
    default:
      return notInBrowser(id)
  }
}

function fieldCheck(id: string, leaf: Leaf, fields: Fields, env: CheckEnv): CheckResult {
  const digits = CHECKSUMS[id]
  if (digits) return checksum(id, digits, leaf)
  if (id === 'finance.vat_id') return vatId(leaf)
  if (id === 'generic.date_plausible') return datePlausible(leaf, fields, env)
  return notInBrowser(id)
}

/** `_fault`: the reported skip of a check that cannot judge the target. */
function fault(id: string, kind: string, error: string, code: string, detail: string): CheckResult {
  return skipped(id, `The check ${id} could not judge and the value stays unverified: ${error}: ${detail}`,
    { fault: { kind, error, code, detail } })
}

/** `run_check`'s lookup, level and model guards; null when the check may run on the target. */
function guard(id: string, level: 'field' | 'record'): CheckResult | null {
  const own = Object.hasOwn(LEVELS, id) ? LEVELS[id] : undefined
  if (own === undefined) {
    return fault(id, 'lookup', 'DocsightError', 'registry.unknown', `no ${pyRepr(id)} in 'checks'`)
  }
  if (own !== level) {
    return fault(id, 'level', 'ContractError', 'contract.check', `a ${own} check cannot judge a ${level} target`)
  }
  if (NEEDS_MODEL.has(id)) {
    return skipped(id, 'This check calls a model and runs only when it is asked for.', { needs_model: true })
  }
  return null
}

/** `run_field_checks`: the checks a field's spec names on its value, each once, in order. */
export function runFieldChecks(spec: FieldSpec, value: FieldValue, fields: Fields, env: CheckEnv): CheckResult[] {
  const leaf: Leaf = { path: spec.name, value: value.value, raw: value.raw }
  return [...new Set(spec.checks)].map((id) => guard(id, 'field') ?? fieldCheck(id, leaf, fields, env))
}

/** `run_record_checks`: the task's record checks on the record, each once, in order. */
export function runRecordChecks(task: TaskSpec, fields: Fields, env: CheckEnv): CheckResult[] {
  return [...new Set(task.record_checks)].map((id) => guard(id, 'record') ?? recordCheck(id, fields, env))
}
