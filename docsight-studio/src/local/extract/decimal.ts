/**
 * The part of Python's `decimal.Decimal` the checks and normalisers use: exact numbers with their written exponent.
 *
 * A value is a sign, a coefficient and an exponent, as `Decimal.as_tuple()`. Sums, differences and products are
 * exact (the checks run them in a context of maximal precision, `checks/arithmetic.py` `exact()`). `toString` is
 * `str(Decimal)` (scientific form for small and large exponents) and `plain` is `f"{d:f}"`.
 */

export class Dec {
  /** 1 for negative, as `Decimal.as_tuple().sign`. */
  readonly sign: 0 | 1
  readonly coef: bigint
  readonly exp: number

  constructor(sign: 0 | 1, coef: bigint, exp: number) {
    this.sign = sign
    this.coef = coef
    this.exp = exp
  }

  /** `Decimal(text)` for the plain forms the code builds: `[+-]digits[.digits]`. Throws on anything else. */
  static parse(text: string): Dec {
    const match = /^([+-]?)([0-9]*)(?:\.([0-9]*))?$/.exec(text.trim())
    if (!match || (!match[2] && !match[3])) throw new Error(`not a decimal: ${text}`)
    const whole = match[2] ?? ''
    const fraction = match[3] ?? ''
    return new Dec(match[1] === '-' ? 1 : 0, BigInt(`${whole}${fraction}` || '0'), -fraction.length)
  }

  /** `Decimal(int)`. */
  static fromInt(value: number | bigint): Dec {
    const big = BigInt(value)
    return new Dec(big < 0n ? 1 : 0, big < 0n ? -big : big, 0)
  }

  get isZero(): boolean {
    return this.coef === 0n
  }

  /** `copy_negate()`. */
  neg(): Dec {
    return new Dec(this.sign === 1 ? 0 : 1, this.coef, this.exp)
  }

  /** `copy_abs()`. */
  abs(): Dec {
    return new Dec(0, this.coef, this.exp)
  }

  /** `scaleb(n)`: the decimal point moves n places (exact). */
  scaleb(n: number): Dec {
    return new Dec(this.sign, this.coef, this.exp + n)
  }

  private signed(): bigint {
    return this.sign ? -this.coef : this.coef
  }

  private aligned(exp: number): bigint {
    return this.signed() * 10n ** BigInt(this.exp - exp)
  }

  /** Exact sum; the exponent is the smaller one, a zero sum is negative only when both parts are. */
  add(other: Dec): Dec {
    const exp = Math.min(this.exp, other.exp)
    const total = this.aligned(exp) + other.aligned(exp)
    if (total === 0n) return new Dec(this.sign && other.sign ? 1 : 0, 0n, exp)
    return new Dec(total < 0n ? 1 : 0, total < 0n ? -total : total, exp)
  }

  sub(other: Dec): Dec {
    return this.add(other.neg())
  }

  /** Exact product. */
  mul(other: Dec): Dec {
    return new Dec(this.sign === other.sign ? 0 : 1, this.coef * other.coef, this.exp + other.exp)
  }

  /** -1, 0 or 1, comparing values (1.0 equals 1). */
  cmp(other: Dec): number {
    const exp = Math.min(this.exp, other.exp)
    const a = this.aligned(exp)
    const b = other.aligned(exp)
    return a < b ? -1 : a > b ? 1 : 0
  }

  /** Equality by value, as `==` and hashing in Python: `Decimal("1.0") == Decimal("1")`. */
  equals(other: Dec): boolean {
    return this.cmp(other) === 0
  }

  /** A key that is equal for equal values, for sets and dict keys. */
  key(): string {
    if (this.coef === 0n) return '0'
    let coef = this.coef
    let exp = this.exp
    while (coef % 10n === 0n) {
      coef /= 10n
      exp += 1
    }
    return `${this.sign ? '-' : ''}${coef}e${exp}`
  }

  /** `Decimal.adjusted()`: the exponent of the most significant digit. */
  adjusted(): number {
    return this.exp + this.coef.toString().length - 1
  }

  /** `str(Decimal)`: plain while the exponent is not positive and the number not tiny, else scientific. */
  toString(): string {
    const digits = this.coef.toString()
    const leftdigits = this.exp + digits.length
    const dotplace = this.exp <= 0 && leftdigits > -6 ? leftdigits : 1
    let intpart: string
    let fracpart: string
    if (dotplace <= 0) {
      intpart = '0'
      fracpart = `.${'0'.repeat(-dotplace)}${digits}`
    } else if (dotplace >= digits.length) {
      intpart = digits + '0'.repeat(dotplace - digits.length)
      fracpart = ''
    } else {
      intpart = digits.slice(0, dotplace)
      fracpart = `.${digits.slice(dotplace)}`
    }
    const shift = leftdigits - dotplace
    const exp = shift === 0 ? '' : `E${shift > 0 ? '+' : '-'}${Math.abs(shift)}`
    return `${this.sign ? '-' : ''}${intpart}${fracpart}${exp}`
  }

  /** `f"{d:f}"`: fixed point with the digits as written, never an exponent. */
  plain(): string {
    const digits = this.coef.toString()
    const exp = this.coef === 0n && this.exp > 0 ? 0 : this.exp // a zero with a positive exponent prints as 0
    const dotplace = exp + digits.length
    let intpart: string
    let fracpart: string
    if (dotplace < 0) {
      intpart = '0'
      fracpart = '0'.repeat(-dotplace) + digits
    } else if (dotplace > digits.length) {
      intpart = digits + '0'.repeat(dotplace - digits.length)
      fracpart = ''
    } else {
      intpart = digits.slice(0, dotplace) || '0'
      fracpart = digits.slice(dotplace)
    }
    return `${this.sign ? '-' : ''}${intpart}${fracpart ? `.${fracpart}` : ''}`
  }
}

/** Distinct values in order of first appearance, compared by value (`dict.fromkeys` over Decimals). */
export function distinct(values: readonly Dec[]): Dec[] {
  const seen = new Set<string>()
  const out: Dec[] = []
  for (const value of values) {
    const key = value.key()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(value)
    }
  }
  return out
}
