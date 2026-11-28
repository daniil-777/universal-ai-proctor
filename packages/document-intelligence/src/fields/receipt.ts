import type { DocumentBlock } from '../collection.ts';

/** Visible payment labels and complete monetary tokens. Values retain the actual
 * currency, sign and separators, so identifiers and quantities stay distinct. */
const amountLabel =
  /^(?:(?:grand\s+|sub[\s-]?|net\s+)?total(?:\s+(?:due|amount|payment|harga|bayar|belanja))?|amount\s+(?:due|paid|tendered)|(?:cash|card|credit|debit)(?:\s+(?:tendered|payment|received|change|card))?|change(?:\s+due)?|tax|sales\s+tax|vat|ppn|pb1|pajak|discount|diskon|service(?:\s+(?:charge|fee))?|rounding|pembulatan|tunai|kembali(?:an)?|bayar)(?:\s*\(?\d+(?:[.,]\d+)?\s*%\)?)?$/iu;
const money =
  /^(?:[-−+]?\s*(?:(?:rp\.?|idr|usd|eur|gbp|chf|\p{Sc})\s*)?[-−+]?\s*(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,'’]\d+)*(?:[.,]-)?(?:\s*(?:idr|usd|eur|gbp|chf|\p{Sc}))?)$/iu;
const unmark = (text: string) => text.trim().replace(/[\s:：=]+$/u, '');

export function isAmountLabel(text: string) {
  return text.length <= 54 && amountLabel.test(unmark(text));
}
export function isMoney(text: string) {
  return text.length <= 36 && money.test(text.trim());
}

export function inlineAmount(text: string) {
  const parts = text.trim().split(/\s+|(?<=[:：=])(?=\S)/u);
  if (parts.length < 2 || parts.length > 12) return;
  for (let i = 1; i < parts.length; i++) {
    const label = unmark(parts.slice(0, i).join(' '));
    const value = parts
      .slice(i)
      .join(' ')
      .replace(/^\s*[:：=]\s*/u, '');
    if (isAmountLabel(label) && isMoney(value)) return { label, value };
  }
}

type Boxed = DocumentBlock & { bbox: [number, number, number, number] };

/** Receipts often align their amounts to a distant right margin. Require an
 * explicit payment label, a numeric token, vertical overlap and clear space
 * between them. An intervening text column or a second amount is ambiguous. */
export function alignedAmounts(blocks: DocumentBlock[]) {
  const eligible = blocks.filter((b): b is Boxed =>
    Boolean(
      b.bbox &&
      b.bbox.length === 4 &&
      b.bbox.every(Number.isFinite) &&
      b.bbox[2] > b.bbox[0] &&
      b.bbox[3] > b.bbox[1],
    ),
  );
  const linked = new Map<Boxed, Boxed[]>();
  for (const label of eligible.filter((b) => isAmountLabel(b.text))) {
    const [left, top, right, bottom] = label.bbox;
    const row = eligible
      .filter((b) => {
        const [x, y, r, d] = b.bbox;
        const overlap = Math.min(bottom, d) - Math.max(top, y);
        return (
          b !== label &&
          x >= right - 0.006 &&
          r > left &&
          x - right <= 0.72 &&
          overlap >= 0.52 * Math.min(bottom - top, d - y) &&
          Math.abs(y + d - (top + bottom)) <= 1.15 * Math.max(d - y, bottom - top)
        );
      })
      .sort((a, b) => a.bbox[0] - b.bbox[0]);
    const values = row.filter((b) => isMoney(b.text));
    if (values.length !== 1) continue;
    const value = values[0];
    if (row.some((b) => b !== value && b.bbox[0] < value.bbox[0] && /[\p{L}\p{N}]/u.test(b.text)))
      continue;
    const owners = linked.get(value) ?? [];
    owners.push(label);
    linked.set(value, owners);
  }
  return [...linked].flatMap(([value, owners]) =>
    owners.length === 1 ? [{ label: owners[0], value }] : [],
  );
}
