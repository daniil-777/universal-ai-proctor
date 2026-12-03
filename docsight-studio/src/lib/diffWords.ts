export interface DiffPart {
  kind: 'same' | 'added' | 'removed'
  text: string
}

/**
 * A word-level diff of two readings of the same region, by longest common subsequence.
 * `removed` words are in `base` only, `added` words are in `other` only. Runs of the same kind are merged.
 * Presentation only; regions are short, so the quadratic table is fine. Very long texts fall back to a
 * plain replace so the UI can never stall.
 */
export function diffWords(base: string, other: string): DiffPart[] {
  const a = base.split(/\s+/).filter(Boolean)
  const b = other.split(/\s+/).filter(Boolean)
  if (a.length * b.length > 250_000) {
    return [
      ...(a.length ? [{ kind: 'removed' as const, text: a.join(' ') }] : []),
      ...(b.length ? [{ kind: 'added' as const, text: b.join(' ') }] : []),
    ]
  }
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }
  const parts: DiffPart[] = []
  const push = (kind: DiffPart['kind'], word: string) => {
    const last = parts[parts.length - 1]
    if (last && last.kind === kind) last.text += ` ${word}`
    else parts.push({ kind, text: word })
  }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]!)
      i += 1
      j += 1
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      push('removed', a[i]!)
      i += 1
    } else {
      push('added', b[j]!)
      j += 1
    }
  }
  while (i < a.length) push('removed', a[i++]!)
  while (j < b.length) push('added', b[j++]!)
  return parts
}
