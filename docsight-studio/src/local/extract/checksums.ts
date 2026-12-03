/**
 * Check digits (`checks/checksums.py`) and the IBAN validity that schwifty decides (`IBAN(value).is_valid`): the
 * characters, the length and BBAN format of the country (schwifty's IBAN registry, 127 countries), and check digits
 * equal to the ISO 7064 mod-97-10 digits computed from the BBAN.
 */
import { WS, strip } from './py'

const SPACE_RUN = new RegExp(`${WS}+`, 'gu')
const ND = /^\p{Nd}$/u

/** The value of a decimal digit of any script, as Python's `int()` reads it; null for anything else. */
function digitValue(ch: string): number | null {
  if (ch >= '0' && ch <= '9' && ch.length === 1) return ch.charCodeAt(0) - 48
  if (!ND.test(ch)) return null
  // Decimal digits come in runs of ten from zero; a run may follow another (the mathematical digits).
  let start = ch.codePointAt(0) ?? 0
  while (ND.test(String.fromCodePoint(start - 1))) start -= 1
  return ((ch.codePointAt(0) ?? 0) - start) % 10
}

/** Python `int(ch, 36)` for one character: digits of any script, and Latin letters as 10 to 35. */
function base36(ch: string): number {
  const digit = digitValue(ch)
  if (digit !== null) return digit
  return ch.toUpperCase().charCodeAt(0) - 55
}

/** `str.upper()` without whitespace, as the checks clean a value first. */
function squeezeUpper(value: string): string {
  return value.replace(SPACE_RUN, '').toUpperCase()
}

function mod97(text: string): number {
  let rest = 0
  for (const ch of text) {
    for (const d of String(base36(ch))) rest = (rest * 10 + Number(d)) % 97
  }
  return rest
}

const IBAN_SHAPE = /^[A-Z]{2}\p{Nd}{2}[A-Z0-9]{11,30}$/u
const RF_SHAPE = /^RF\p{Nd}{2}[A-Z0-9]{1,21}$/u
const QR_SHAPE = /^\p{Nd}{27}$/u
const NOT_DIGIT = /\P{Nd}/gu

/** `iban_ok`: the country code, check digits and account part pass the ISO 7064 mod-97 test. */
export function ibanOk(value: string): boolean {
  const s = squeezeUpper(value)
  if (!IBAN_SHAPE.test(s)) return false
  const chars = [...s]
  return mod97([...chars.slice(4), ...chars.slice(0, 4)].join('')) === 1
}

/** `iso11649_ok`: an ISO 11649 creditor reference, `RF`, two check digits and up to 21 characters. */
export function iso11649Ok(value: string): boolean {
  const s = squeezeUpper(value)
  if (!RF_SHAPE.test(s)) return false
  const chars = [...s]
  return mod97([...chars.slice(4), ...chars.slice(0, 4)].join('')) === 1
}

const MOD10 = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5]

/** `qr_reference_ok`: 27 digits, the last a recursive modulo-10 check digit. */
export function qrReferenceOk(value: string): boolean {
  const s = value.replace(SPACE_RUN, '')
  if (!QR_SHAPE.test(s)) return false
  const digits = [...s].map((ch) => digitValue(ch) ?? 0)
  let carry = 0
  for (const d of digits.slice(0, -1)) carry = MOD10[(carry + d) % 10] ?? 0
  return (10 - carry) % 10 === digits[digits.length - 1]
}

/** `ean13_ok`: the EAN-13 check digit, as on a Swiss AHV number. */
export function ean13Ok(value: string): boolean {
  const digits = [...value.replace(NOT_DIGIT, '')].map((ch) => digitValue(ch) ?? 0)
  if (digits.length !== 13) return false
  const total = digits.slice(0, 12).reduce((sum, d, i) => sum + d * (i % 2 ? 3 : 1), 0)
  return (10 - (total % 10)) % 10 === digits[12]
}

/** `cas_ok`: a CAS Registry Number such as 64-17-5. */
export function casOk(value: string): boolean {
  const m = /^(\p{Nd}{2,7})-(\p{Nd}{2})-(\p{Nd})$/u.exec(strip(value))
  if (!m) return false
  const digits = [...`${m[1] ?? ''}${m[2] ?? ''}`].reverse().map((ch) => digitValue(ch) ?? 0)
  return digits.reduce((sum, d, i) => sum + (i + 1) * d, 0) % 10 === digitValue(m[3] ?? '')
}

/** `luhn_ok`: the Luhn check digit; separators are ignored. */
export function luhnOk(value: string): boolean {
  const digits = [...value.replace(NOT_DIGIT, '')].map((ch) => digitValue(ch) ?? 0)
  if (digits.length < 2) return false
  let total = 0
  digits.reverse().forEach((d, i) => {
    const n = d * (i % 2 ? 2 : 1)
    total += n > 9 ? n - 9 : n
  })
  return total % 10 === 0
}

// schwifty's IBAN registry: country, IBAN length and the BBAN format (`registry.get_iban_spec`).
const SPECS: readonly string[] = [
  'AD:24:\\d{4}\\d{4}[A-Za-z0-9]{12}', 'AE:23:\\d{3}\\d{16}', 'AL:28:\\d{8}[A-Za-z0-9]{16}', 'AO:25:\\d{21}',
  'AT:20:\\d{5}\\d{11}', 'AX:18:\\d{3}\\d{11}', 'AZ:28:[A-Z]{4}[A-Za-z0-9]{20}',
  'BA:20:\\d{3}\\d{3}\\d{8}\\d{2}', 'BE:16:\\d{3}\\d{7}\\d{2}', 'BF:28:[A-Za-z0-9]{2}\\d{22}',
  'BG:22:[A-Z]{4}\\d{4}\\d{2}[A-Za-z0-9]{8}', 'BH:22:[A-Z]{4}[A-Za-z0-9]{14}', 'BI:27:\\d{5}\\d{5}\\d{11}\\d{2}',
  'BJ:28:[A-Za-z0-9]{2}\\d{22}', 'BL:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}',
  'BR:29:[A-Za-z0-9]{8}\\d{5}\\d{10}[A-Za-z0-9]{1}[A-Za-z0-9]{1}', 'BY:28:[A-Za-z0-9]{4}\\d{4}[A-Za-z0-9]{16}',
  'CF:27:\\d{23}', 'CG:27:\\d{23}', 'CH:21:\\d{5}[A-Za-z0-9]{12}', 'CI:28:[A-Z]{2}\\d{22}', 'CM:27:\\d{23}',
  'CR:22:\\d{4}\\d{14}', 'CV:25:\\d{21}', 'CY:28:\\d{3}\\d{5}[A-Za-z0-9]{16}', 'CZ:24:\\d{4}\\d{6}\\d{10}',
  'DE:22:\\d{8}\\d{10}', 'DJ:27:\\d{23}', 'DK:18:\\d{4}\\d{9}\\d{1}', 'DO:28:[A-Za-z0-9]{4}\\d{20}',
  'DZ:26:\\d{22}', 'EE:20:\\d{2}\\d{2}\\d{11}\\d{1}', 'EG:29:\\d{4}\\d{4}\\d{17}',
  'ES:24:\\d{4}\\d{4}\\d{1}\\d{1}\\d{10}', 'FI:18:\\d{3}\\d{11}', 'FK:18:[A-Z]{2}\\d{12}',
  'FO:18:\\d{4}\\d{9}\\d{1}', 'FR:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'GA:27:\\d{23}',
  'GB:22:[A-Z]{4}\\d{6}\\d{8}', 'GE:22:[A-Z]{2}\\d{16}', 'GF:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}',
  'GG:22:[A-Z]{4}\\d{6}\\d{8}', 'GI:23:[A-Z]{4}[A-Za-z0-9]{15}', 'GL:18:\\d{4}\\d{9}\\d{1}',
  'GP:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'GQ:27:\\d{23}', 'GR:27:\\d{3}\\d{4}[A-Za-z0-9]{16}',
  'GT:28:[A-Za-z0-9]{4}[A-Za-z0-9]{20}', 'GW:25:[A-Za-z0-9]{2}\\d{19}', 'HN:28:[A-Z]{4}\\d{20}',
  'HR:21:\\d{7}\\d{10}', 'HU:28:\\d{3}\\d{4}\\d{1}\\d{15}\\d{1}', 'IE:22:[A-Z]{4}\\d{6}\\d{8}',
  'IL:23:\\d{3}\\d{3}\\d{13}', 'IM:22:[A-Z]{4}\\d{6}\\d{8}', 'IQ:23:[A-Z]{4}\\d{3}\\d{12}', 'IR:26:\\d{22}',
  'IS:26:\\d{4}\\d{2}\\d{6}\\d{10}', 'IT:27:[A-Z]{1}\\d{5}\\d{5}[A-Za-z0-9]{12}', 'JE:22:[A-Z]{4}\\d{6}\\d{8}',
  'JO:30:[A-Z]{4}\\d{4}[A-Za-z0-9]{18}', 'KM:27:\\d{23}', 'KW:30:[A-Z]{4}[A-Za-z0-9]{22}',
  'KZ:20:\\d{3}[A-Za-z0-9]{13}', 'LB:28:\\d{4}[A-Za-z0-9]{20}', 'LC:32:[A-Z]{4}[A-Za-z0-9]{24}',
  'LI:21:\\d{5}[A-Za-z0-9]{12}', 'LT:20:\\d{5}\\d{11}', 'LU:20:\\d{3}[A-Za-z0-9]{13}',
  'LV:21:[A-Z]{4}[A-Za-z0-9]{13}', 'LY:25:\\d{3}\\d{3}\\d{15}', 'MA:28:\\d{24}',
  'MC:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'MD:24:[A-Za-z0-9]{2}[A-Za-z0-9]{18}', 'ME:22:\\d{3}\\d{13}\\d{2}',
  'MF:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'MG:27:\\d{23}', 'MK:19:\\d{3}[A-Za-z0-9]{10}\\d{2}',
  'ML:28:[A-Za-z0-9]{2}\\d{22}', 'MN:20:\\d{4}\\d{12}', 'MQ:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}',
  'MR:27:\\d{5}\\d{5}\\d{11}\\d{2}', 'MT:31:[A-Z]{4}\\d{5}[A-Za-z0-9]{18}',
  'MU:30:[A-Z]{4}\\d{2}\\d{2}\\d{12}\\d{3}[A-Z]{3}', 'MZ:25:\\d{21}', 'NC:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}',
  'NE:28:[A-Z]{2}\\d{22}', 'NI:28:[A-Z]{4}\\d{20}', 'NL:18:[A-Z]{4}\\d{10}', 'NO:15:\\d{4}\\d{6}\\d{1}',
  'OM:23:\\d{3}[A-Za-z0-9]{16}', 'PF:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'PK:24:[A-Z]{4}[A-Za-z0-9]{16}',
  'PL:28:\\d{8}\\d{16}', 'PM:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'PS:29:[A-Z]{4}[A-Za-z0-9]{21}',
  'PT:25:\\d{4}\\d{4}\\d{11}\\d{2}', 'QA:29:[A-Z]{4}[A-Za-z0-9]{21}', 'RE:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}',
  'RO:24:[A-Z]{4}[A-Za-z0-9]{16}', 'RS:22:\\d{3}\\d{13}\\d{2}', 'RU:33:\\d{9}\\d{5}[A-Za-z0-9]{15}',
  'SA:24:\\d{2}[A-Za-z0-9]{18}', 'SC:31:[A-Z]{4}\\d{2}\\d{2}\\d{16}[A-Z]{3}', 'SD:18:\\d{2}\\d{12}',
  'SE:24:\\d{3}\\d{16}\\d{1}', 'SI:19:\\d{5}\\d{8}\\d{2}', 'SK:24:\\d{4}\\d{6}\\d{10}',
  'SM:27:[A-Z]{1}\\d{5}\\d{5}[A-Za-z0-9]{12}', 'SN:28:[A-Z]{2}\\d{22}', 'SO:23:\\d{4}\\d{3}\\d{12}',
  'ST:25:\\d{4}\\d{4}\\d{11}\\d{2}', 'SV:28:[A-Z]{4}\\d{20}', 'TD:27:\\d{23}',
  'TF:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'TG:28:[A-Z]{2}\\d{3}\\d{5}\\d{12}\\d{2}',
  'TL:23:\\d{3}\\d{14}\\d{2}', 'TN:24:\\d{2}\\d{3}\\d{13}\\d{2}', 'TR:26:\\d{5}\\d{1}[A-Za-z0-9]{16}',
  'UA:29:\\d{6}[A-Za-z0-9]{19}', 'VA:22:\\d{3}\\d{15}', 'VG:24:[A-Z]{4}\\d{16}',
  'WF:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}', 'XK:20:\\d{4}\\d{10}\\d{2}', 'YE:30:[A-Z]{4}\\d{4}[A-Za-z0-9]{18}',
  'YT:27:\\d{5}\\d{5}[A-Za-z0-9]{11}\\d{2}',
]

const IBAN_SPECS: ReadonlyMap<string, { length: number; bban: RegExp }> = new Map(SPECS.map((entry) => {
  const [country = '', length = '0', ...body] = entry.split(':')
  return [country, { length: Number(length), bban: new RegExp(`^${body.join(':')}$`) }]
}))

/** `registry.get_iban_spec(country).iban_length`; null for a country without IBANs. */
export function ibanLength(country: string): number | null {
  return IBAN_SPECS.get(country)?.length ?? null
}

/** schwifty `IBAN(value, allow_invalid=True).is_valid`, for a value of capitals and digits. */
export function ibanValid(value: string): boolean {
  if (!/^[A-Z]{2}\p{Nd}{2}[A-Z0-9]+$/u.test(value)) return false
  const spec = IBAN_SPECS.get(value.slice(0, 2))
  if (!spec || spec.length !== [...value].length) return false
  const bban = value.slice(4)
  if (!spec.bban.test(bban)) return false
  if (!/^[A-Z0-9]+$/.test(value)) return false // numerify knows capitals and ASCII digits only
  const computed = 98 - mod97(`${bban}${value.slice(0, 2)}00`)
  return String(computed).padStart(2, '0') === value.slice(2, 4)
}
