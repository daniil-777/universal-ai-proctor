import { key, prerequisiteList, references } from "./language.js";

export const fieldKey = (text) => text.normalize("NFC").trim().replace(/\s+/gu, " ");
const gateFields = ["conditions", "prerequisites"];
const gateKey = (items) => JSON.stringify([...new Set(items.map(fieldKey))].sort());
const citesLocalNumber = (item, field) => item[field].some((text) =>
  references(text).length > 0 || (field === "prerequisites" && prerequisiteList(text)));
const samePositiveEvidence = (a, b) => ["actions", "criteria"].every((field) =>
  a.row[field] && b.row[field] && fieldKey(a.row[field]) === fieldKey(b.row[field]));

/** A card may omit constraints. Combine it only when both written actions and
 * acceptance criteria agree, and all supplied guards are consistent. A step
 * number shared across two different sources cannot establish identity. */
export function compatible(a, b) {
  let aOmits = false, bOmits = false;
  for (const field of gateFields) {
    if (a[field].length && b[field].length) {
      if (gateKey(a[field]) !== gateKey(b[field]) || citesLocalNumber(a, field)) return false;
    } else if (a[field].length) bOmits = true;
    else if (b[field].length) aOmits = true;
  }
  if (aOmits && bOmits) return false;
  return !(aOmits || bOmits) || samePositiveEvidence(a, b);
}

export function matchPlan(occurrences) {
  const buckets = new Map(), pairable = new Set(), ambiguous = new Map();
  for (const item of occurrences) {
    const title = key(item.row.step);
    if (!buckets.has(title)) buckets.set(title, []);
    buckets.get(title).push(item);
  }
  for (const [title, bucket] of buckets) {
    // Repetitions within a procedure are genuine separate occurrences.
    if (title.split(/\s+/u).length < 2 || new Set(bucket.map((item) => item.sourceId)).size !== bucket.length) continue;
    pairable.add(title);
    if (bucket.length < 3) continue;
    for (const item of bucket) {
      // Make ambiguity independent of file order. A card compatible with two
      // incompatible qualified variants must never create an unrestricted stage.
      const stronger = bucket.filter((other) => item !== other && compatible(item, other) &&
        gateFields.some((field) => !item[field].length && other[field].length));
      if (stronger.some((a, i) => stronger.slice(i + 1).some((b) => !compatible(a, b))))
        ambiguous.set(item, stronger);
    }
  }
  return { pairable, ambiguous };
}
