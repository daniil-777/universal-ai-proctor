/**
 * The VAT number validators of python-stdnum 2.2 that docsight calls (`stdnum.ch.vat`, `stdnum.ch.uid`,
 * `stdnum.gb.vat` and `stdnum.eu.vat` with the modules of AT, BE, DE, DK, EL/GR, ES, FI, FR, IE, IT, LU, NL, PL,
 * PT, SE and XI), ported line by line. A validator returns the compact number or throws `VatError` named after the
 * stdnum exception (`InvalidFormat`, `InvalidLength`, `InvalidChecksum`, `InvalidComponent`).
 *
 * The EU states whose validators are not ported (BG, CY, CZ, EE, HR, HU, LT, LV, MT, RO, SI, SK) and the OSS
 * numbers (EU, IM) throw `VatUnported`: the browser cannot judge them and never pretends to.
 */
export type VatErrorName = 'InvalidFormat' | 'InvalidLength' | 'InvalidChecksum' | 'InvalidComponent'

/** A stdnum `ValidationError`, by the name of its class. */
export class VatError extends Error {
  readonly kind: VatErrorName

  constructor(kind: VatErrorName) {
    super(kind)
    this.kind = kind
  }
}

/** A number of an EU state whose validator the browser build does not have. */
export class VatUnported extends Error {}

function fail(kind: VatErrorName): never {
  throw new VatError(kind)
}

/** Python `%`: the result takes the sign of the divisor. */
function pymod(a: number, n: number): number {
  return ((a % n) + n) % n
}

const FULLWIDTH_ZERO = 0xff10
const MATH_ZEROS = [0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6]

/** `stdnum.util.clean`: digits of other forms as ASCII digits, then without `deletechars`. */
function clean(number: string, deletechars: string): string {
  let out = ''
  for (const ch of number) {
    const cp = ch.codePointAt(0) ?? 0
    let mapped = ch
    if (cp >= FULLWIDTH_ZERO && cp < FULLWIDTH_ZERO + 10) mapped = String(cp - FULLWIDTH_ZERO)
    for (const zero of MATH_ZEROS) if (cp >= zero && cp < zero + 10) mapped = String(cp - zero)
    if (!deletechars.includes(mapped)) out += mapped
  }
  return out
}

/** `str.strip()` on the ASCII forms these validators see. */
function compactOf(number: string, deletechars: string): string {
  return clean(number, deletechars).toUpperCase().trim()
}

function isdigits(number: string): boolean {
  return /^[0-9]+$/.test(number)
}

function digits(number: string): number[] {
  return [...number].map(Number)
}

function weighted(weights: readonly number[], number: string): number {
  return digits(number).slice(0, weights.length).reduce((sum, d, i) => sum + (weights[i] ?? 0) * d, 0)
}

// ── shared algorithms ────────────────────────────────────────────────────────────────────────────────────

function luhnChecksum(number: string): number {
  const values = digits(number).reverse()
  let total = 0
  values.forEach((v, i) => {
    total += i % 2 === 0 ? v : Math.floor((v * 2) / 10) + ((v * 2) % 10)
  })
  return total % 10
}

function luhnValidate(number: string): string {
  if (!number) fail('InvalidFormat')
  if (!isdigits(number)) fail('InvalidFormat') // alphabet.index raises; stdnum turns it into InvalidFormat
  if (luhnChecksum(number) !== 0) fail('InvalidChecksum')
  return number
}

function luhnCheckDigit(number: string): string {
  const check = luhnChecksum(`${number}0`)
  return String(pymod(-check, 10))
}

function mod11_10Validate(number: string): void {
  let check = 5
  for (const n of digits(number)) check = (((check || 10) * 2) % 11 + n) % 10
  if (check !== 1) fail('InvalidChecksum')
}

function mod97_10Valid(number: string): boolean {
  let rest = 0
  for (const ch of number) {
    const value = parseInt(ch, 36)
    if (Number.isNaN(value)) return false
    for (const d of String(value)) rest = (rest * 10 + Number(d)) % 97
  }
  return rest === 1
}

// ── the country modules ──────────────────────────────────────────────────────────────────────────────────

function strip2(number: string, ...prefixes: string[]): string {
  return prefixes.some((p) => number.startsWith(p)) ? number.slice(2) : number
}

/** `stdnum.at.uid`. */
function at(input: string): string {
  let number = compactOf(input, ' -./')
  if (number.startsWith('AT')) number = number.slice(2)
  if (number.slice(0, 1) !== 'U' || !isdigits(number.slice(1))) fail('InvalidFormat')
  if (number.length !== 9) fail('InvalidLength')
  const check = String(pymod(6 - luhnChecksum(number.slice(1, -1)), 10))
  if (check !== number.slice(-1)) fail('InvalidChecksum')
  return number
}

/** `stdnum.be.vat`. */
function be(input: string): string {
  let number = strip2(compactOf(input, ' -./'), 'BE')
  if (number.startsWith('(0)')) number = `0${number.slice(3)}`
  if (number.length === 9) number = `0${number}`
  if (!isdigits(number) || Number(number) <= 0) fail('InvalidFormat')
  if (number.length !== 10) fail('InvalidLength')
  if (!'01'.includes(number[0] ?? '')) fail('InvalidComponent')
  if ((Number(number.slice(0, -2)) + Number(number.slice(-2))) % 97 !== 0) fail('InvalidChecksum')
  return number
}

/** `stdnum.de.vat`. */
function de(input: string): string {
  const number = strip2(compactOf(input, ' -./,'), 'DE')
  if (!isdigits(number) || number[0] === '0') fail('InvalidFormat')
  if (number.length !== 9) fail('InvalidLength')
  mod11_10Validate(number)
  return number
}

/** `stdnum.dk.cvr`. */
function dk(input: string): string {
  const number = strip2(compactOf(input, ' -.,/:'), 'DK')
  if (!isdigits(number) || number[0] === '0') fail('InvalidFormat')
  if (number.length !== 8) fail('InvalidLength')
  if (weighted([2, 7, 6, 5, 4, 3, 2, 1], number) % 11 !== 0) fail('InvalidChecksum')
  return number
}

/** `stdnum.gr.vat`. */
function gr(input: string): string {
  let number = strip2(compactOf(input, ' -./:'), 'EL', 'GR')
  if (number.length === 8) number = `0${number}`
  if (!isdigits(number)) fail('InvalidFormat')
  if (number.length !== 9) fail('InvalidLength')
  let checksum = 0
  for (const n of digits(number.slice(0, -1))) checksum = checksum * 2 + n
  if (String(((checksum * 2) % 11) % 10) !== number.slice(-1)) fail('InvalidChecksum')
  return number
}

function dniCheckDigit(number: string): string {
  return 'TRWAGMYFPDXBNJZSQVHLCKE'[Number(number) % 23] ?? ''
}

/** `stdnum.es.nif` (with `dni`, `nie` and `cif`). */
function es(input: string): string {
  const number = strip2(compactOf(input, ' -'), 'ES')
  if (!isdigits(number.slice(1, -1))) fail('InvalidFormat')
  if (number.length !== 9) fail('InvalidLength')
  const first = number[0] ?? ''
  if ('KLM'.includes(first)) {
    if (number.slice(-1) !== dniCheckDigit(number.slice(1, -1))) fail('InvalidChecksum')
  } else if (isdigits(first)) {
    if (!isdigits(number.slice(0, -1))) fail('InvalidFormat')
    if (dniCheckDigit(number.slice(0, -1)) !== number.slice(-1)) fail('InvalidChecksum')
  } else if ('XYZ'.includes(first)) {
    const check = dniCheckDigit(`${'XYZ'.indexOf(first)}${number.slice(1, -1)}`)
    if (check !== number.slice(-1)) fail('InvalidChecksum')
  } else if ('ABCDEFGHJNPQRSUVW'.includes(first)) {
    const check = luhnCheckDigit(number.slice(1, -1))
    const both = check + ('JABCDEFGHI'[Number(check)] ?? '')
    if (!both.includes(number.slice(-1))) fail('InvalidChecksum')
  } else {
    fail('InvalidFormat')
  }
  return number
}

/** `stdnum.fi.alv`. */
function fi(input: string): string {
  const number = strip2(compactOf(input, ' -'), 'FI')
  if (!isdigits(number)) fail('InvalidFormat')
  if (number.length !== 8) fail('InvalidLength')
  if (weighted([7, 9, 10, 5, 8, 4, 2, 1], number) % 11 !== 0) fail('InvalidChecksum')
  return number
}

const FR_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** `stdnum.fr.tva` (with `siren`). */
function fr(input: string): string {
  const number = strip2(compactOf(input, ' -.'), 'FR')
  if (![...number.slice(0, 2)].every((x) => FR_ALPHABET.includes(x))) fail('InvalidFormat')
  if (!isdigits(number.slice(2))) fail('InvalidFormat')
  if (number.length !== 11) fail('InvalidLength')
  if (number.slice(2, 5) !== '000') {
    const siren = number.slice(2)
    if (!isdigits(siren)) fail('InvalidFormat')
    if (siren.length !== 9) fail('InvalidLength')
    luhnValidate(siren)
  }
  if (isdigits(number)) {
    if (Number(number.slice(0, 2)) !== Number(`${number.slice(2)}12`) % 97) fail('InvalidChecksum')
  } else {
    const [a, b] = [FR_ALPHABET.indexOf(number[0] ?? ''), FR_ALPHABET.indexOf(number[1] ?? '')]
    const check = isdigits(number[0] ?? '') ? a * 24 + b - 10 : a * 34 + b - 100
    if (pymod(Number(number.slice(2)) + 1 + Math.floor(check / 11), 11) !== pymod(check, 11)) fail('InvalidChecksum')
  }
  return number
}

const IE_ALPHABET = 'WABCDEFGHIJKLMNOPQRSTUV'

function ieCheckDigit(input: string): string {
  const number = input.padStart(7, '0')
  const sum = digits(number.slice(0, 7)).reduce((total, n, i) => total + (8 - i) * n, 0)
  return IE_ALPHABET[(sum + 9 * IE_ALPHABET.indexOf(number.slice(7))) % 23] ?? ''
}

/** `stdnum.ie.vat`. */
function ie(input: string): string {
  const number = strip2(compactOf(input, ' -'), 'IE')
  if (!isdigits(number.slice(0, 1)) || !isdigits(number.slice(2, 7))) fail('InvalidFormat')
  if (![...number.slice(7)].every((x) => IE_ALPHABET.includes(x))) fail('InvalidFormat')
  if (number.length !== 8 && number.length !== 9) fail('InvalidLength')
  if (isdigits(number.slice(0, 7))) {
    if (number[7] !== ieCheckDigit(number.slice(0, 7) + number.slice(8))) fail('InvalidChecksum')
  } else if ('ABCDEFGHIJKLMNOPQRSTUVWXYZ+*'.includes(number[1] ?? '')) {
    if (number[7] !== ieCheckDigit(number.slice(2, 7) + (number[0] ?? ''))) fail('InvalidChecksum')
  } else {
    fail('InvalidFormat')
  }
  return number
}

/** `stdnum.it.iva`. */
function it(input: string): string {
  const number = strip2(compactOf(input, ' -:'), 'IT')
  if (!isdigits(number) || Number(number.slice(0, 7)) === 0) fail('InvalidFormat')
  if (number.length !== 11) fail('InvalidLength')
  const office = number.slice(7, 10)
  if (!(('001' <= office && office <= '100') || ['120', '121', '888', '999'].includes(office))) fail('InvalidComponent')
  luhnValidate(number)
  return number
}

/** `stdnum.lu.tva`. */
function lu(input: string): string {
  const number = strip2(compactOf(input, ' :.-'), 'LU')
  if (!isdigits(number)) fail('InvalidFormat')
  if (number.length !== 8) fail('InvalidLength')
  if (String(Number(number.slice(0, 6)) % 89).padStart(2, '0') !== number.slice(-2)) fail('InvalidChecksum')
  return number
}

function bsnValid(number: string): boolean {
  if (!isdigits(number) || Number(number) <= 0 || number.length !== 9) return false
  const sum = digits(number.slice(0, -1)).reduce((total, n, i) => total + (9 - i) * n, 0)
  return pymod(sum - Number(number.slice(-1)), 11) === 0
}

/** `stdnum.nl.btw` (with `bsn` and `iso7064.mod_97_10`). */
function nl(input: string): string {
  const raw = strip2(compactOf(input, ' -.'), 'NL')
  const head = clean(raw.slice(0, -3), ' -.').trim().padStart(9, '0')
  const number = head + raw.slice(-3)
  if (!isdigits(number.slice(0, 9)) || Number(number.slice(0, 9)) <= 0) fail('InvalidFormat')
  if (!isdigits(number.slice(10)) || Number(number.slice(10)) <= 0) fail('InvalidFormat')
  if (number.length !== 12) fail('InvalidLength')
  if (number[9] !== 'B') fail('InvalidFormat')
  if (!bsnValid(number.slice(0, 9)) && !mod97_10Valid(`NL${number}`)) fail('InvalidChecksum')
  return number
}

/** `stdnum.pl.nip`. */
function pl(input: string): string {
  const number = strip2(compactOf(input, ' -'), 'PL')
  if (!isdigits(number)) fail('InvalidFormat')
  if (number.length !== 10) fail('InvalidLength')
  if (pymod(weighted([6, 5, 7, 2, 3, 4, 5, 6, 7, -1], number), 11) !== 0) fail('InvalidChecksum')
  return number
}

/** `stdnum.pt.nif`. */
function pt(input: string): string {
  const number = strip2(compactOf(input, ' -.'), 'PT')
  if (!isdigits(number) || number[0] === '0') fail('InvalidFormat')
  if (number.length !== 9) fail('InvalidLength')
  const s = digits(number.slice(0, -1)).reduce((total, n, i) => total + (9 - i) * n, 0)
  if (String(pymod(11 - s, 11) % 10) !== number.slice(-1)) fail('InvalidChecksum')
  return number
}

/** `stdnum.se.vat` (with `orgnr`). */
function se(input: string): string {
  const number = strip2(compactOf(input, ' -.'), 'SE')
  if (!isdigits(number) || number.slice(-2) !== '01') fail('InvalidFormat')
  const org = clean(number.slice(0, -2), ' -.').trim()
  if (!isdigits(org)) fail('InvalidFormat')
  if (org.length !== 10) fail('InvalidLength')
  luhnValidate(org)
  return number
}

/** `stdnum.gb.vat` (also XI numbers). */
export function gbVat(input: string): string {
  const number = strip2(compactOf(input, ' -.'), 'GB', 'XI')
  const n = (from: number, to?: number): number => Number(number.slice(from, to))
  if (number.length === 5) {
    if (!isdigits(number.slice(2))) fail('InvalidFormat')
    if (!((number.startsWith('GD') && n(2) < 500) || (number.startsWith('HA') && n(2) >= 500))) {
      fail('InvalidComponent')
    }
  } else if (number.length === 11 && ['GD8888', 'HA8888'].includes(number.slice(0, 6))) {
    if (!isdigits(number.slice(6))) fail('InvalidFormat')
    if (!((number.startsWith('GD') && n(6, 9) < 500) || (number.startsWith('HA') && n(6, 9) >= 500))) {
      fail('InvalidComponent')
    }
    if (n(6, 9) % 97 !== n(9, 11)) fail('InvalidChecksum')
  } else if (number.length === 9 || number.length === 12) {
    if (!isdigits(number)) fail('InvalidFormat')
    const sum = weighted([8, 7, 6, 5, 4, 3, 2, 10, 1], number.slice(0, 9)) % 97
    if (n(0, 3) >= 100) {
      if (![0, 42, 55].includes(sum)) fail('InvalidChecksum')
    } else if (sum !== 0) {
      fail('InvalidChecksum')
    }
  } else {
    fail('InvalidLength')
  }
  return number
}

function uidCompact(input: string): string {
  const number = clean(input, ' -.').trim().toUpperCase()
  return number.length === 9 && isdigits(number) ? `CHE${number}` : number
}

/** `stdnum.ch.uid`. */
export function chUid(input: string): string {
  const number = uidCompact(input)
  if (number.length !== 12) fail('InvalidLength')
  if (!number.startsWith('CHE')) fail('InvalidComponent')
  if (!isdigits(number.slice(3))) fail('InvalidFormat')
  const sum = weighted([5, 4, 3, 2, 7, 6, 5, 4], number.slice(3, -1))
  if (number.slice(-1) !== String(pymod(11 - sum, 11))) fail('InvalidChecksum')
  return number
}

/** `stdnum.ch.vat`: a UID with its register, MWST, TVA, IVA or TPV. */
export function chVat(input: string): string {
  const number = uidCompact(input)
  if (number.length !== 15 && number.length !== 16) fail('InvalidLength')
  chUid(number.slice(0, 12))
  if (!['MWST', 'TVA', 'IVA', 'TPV'].includes(number.slice(12))) fail('InvalidComponent')
  return number
}

const MODULES: Readonly<Record<string, (number: string) => string>> = {
  at, be, de, dk, gr, es, fi, fr, ie, it, lu, nl, pl, pt, se, gb: gbVat,
}
const MEMBER_STATES = new Set(['at', 'be', 'bg', 'cy', 'cz', 'de', 'dk', 'ee', 'es', 'fi', 'fr', 'gr', 'hr', 'hu',
  'ie', 'it', 'lt', 'lu', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'se', 'si', 'sk', 'xi'])

/** `stdnum.eu.vat.validate`: the number with its country prefix. */
export function euVat(input: string): string {
  const number = compactOf(input, '')
  const cc = number.slice(0, 2)
  let key = cc.toLowerCase()
  if (key === 'eu' || key === 'im') throw new VatUnported(cc)
  if (key === 'el') key = 'gr'
  if (!MEMBER_STATES.has(key)) fail('InvalidComponent')
  if (key === 'xi') key = 'gb'
  const module = MODULES[key]
  if (!module) throw new VatUnported(cc)
  const valid = module(number)
  return valid.startsWith(cc) ? valid : cc + valid
}
