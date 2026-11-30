/**
 * Self-contained deterministic NLP, canonical unit normalization, alphanumeric
 * code extraction, and scoped assertion polarity utilities shared across Layer 5.
 *
 * Pure ES2022 — zero Node built-ins, zero external dependencies, byte-deterministic.
 */

import type { Citation } from '../workflow/index.js';
import type { DocumentBlock, DocumentSource } from '../collection.ts';
import type {
  AssertionStatus,
  NormalizedBox,
  QuantitativeComparator,
  QuantitativeDimension,
  QuantitativeThreshold,
} from './types.ts';

// ---------------------------------------------------------------------------
// Text normalization, tokenization & code extraction
// ---------------------------------------------------------------------------

export const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'for',
  'from', 'has', 'have', 'had', 'he', 'her', 'his', 'in', 'into', 'is', 'it',
  'its', 'of', 'on', 'or', 'our', 'she', 'that', 'the', 'their', 'them',
  'there', 'these', 'they', 'this', 'those', 'to', 'was', 'we', 'were',
  'which', 'who', 'will', 'with', 'you', 'your',
  // Multilingual high-frequency function words (DE/FR/IT/ES)
  'der', 'die', 'das', 'und', 'ein', 'eine', 'mit', 'von', 'zu', 'im', 'in',
  'le', 'la', 'les', 'et', 'des', 'du', 'un', 'une', 'pour', 'avec', 'dans',
  'el', 'los', 'las', 'por', 'para', 'con', 'del', 'il', 'lo', 'gli', 'con',
]);

/**
 * Curated procedural / clinical / regulatory / financial synonym clusters used
 * by the built-in semantic dense channel and directional NLI entailment scorer.
 */
export const SYNONYM_CLUSTERS: readonly (readonly string[])[] = [
  ['sterilize', 'sterilization', 'sterile', 'autoclave', 'autoclaving', 'sanitize', 'disinfect', 'aseptic', 'decontaminate'],
  ['prohibit', 'prohibited', 'prohibition', 'forbid', 'forbidden', 'ban', 'banned', 'never', 'contraindicated', 'contraindication', 'avoid', 'disallow', 'disallowed'],
  ['verify', 'verification', 'confirm', 'confirmation', 'inspect', 'inspection', 'validate', 'validation', 'check', 'audit', 'attest'],
  ['threshold', 'limit', 'ceiling', 'maximum', 'max', 'minimum', 'min', 'tolerance', 'range', 'bound', 'boundary', 'cap'],
  ['temperature', 'thermal', 'heat', 'heating', 'warm', 'cool', 'cooling', 'celsius', 'fahrenheit', 'temp'],
  ['pressure', 'psi', 'bar', 'kpa', 'mpa', 'mmhg', 'pressurize', 'depressurize', 'vacuum'],
  ['duration', 'time', 'timing', 'hold', 'dwell', 'elapsed', 'timeout', 'interval', 'window', 'minutes', 'seconds'],
  ['caliper', 'gauge', 'micrometer', 'ruler', 'sensor', 'meter', 'manometer', 'thermometer', 'probe'],
  ['gloves', 'ppe', 'gown', 'mask', 'goggles', 'visor', 'apron', 'protective', 'barrier'],
  ['surgeon', 'clinician', 'physician', 'doctor', 'operator', 'technician', 'nurse', 'practitioner', 'specialist'],
  ['supervisor', 'proctor', 'inspector', 'reviewer', 'auditor', 'lead', 'attending', 'qa'],
  ['patient', 'subject', 'client', 'applicant', 'claimant', 'recipient', 'beneficiary'],
  ['instrument', 'tool', 'device', 'equipment', 'apparatus', 'scope', 'trocar', 'catheter', 'cannula', 'syringe', 'endoscope', 'scalpel', 'clamp'],
  ['reuse', 'reusing', 'reprocess', 'reprocessing', 'single-use', 'disposable', 'discard', 'dispose'],
  ['hazard', 'warning', 'caution', 'danger', 'risk', 'alert', 'safety', 'adverse', 'injury', 'burn', 'contamination'],
  ['prerequisite', 'precondition', 'requirement', 'required', 'mandatory', 'must', 'shall', 'prior', 'before'],
  ['sequence', 'order', 'precede', 'preceding', 'follow', 'following', 'subsequent', 'next', 'stage', 'step', 'phase'],
  ['calibrate', 'calibration', 'zero', 'tare', 'align', 'alignment', 'adjust', 'adjustment', 'tune'],
  ['document', 'record', 'log', 'chart', 'report', 'form', 'worksheet', 'certificate', 'manifest'],
  ['total', 'sum', 'subtotal', 'balance', 'aggregate', 'amount', 'cost', 'price', 'fee', 'invoice', 'charge'],
  ['torque', 'tighten', 'fasten', 'loosen', 'screw', 'bolt', 'nut', 'latch', 'lock', 'unlock'],
  ['clean', 'rinse', 'wash', 'wipe', 'flush', 'purge', 'drain', 'dry', 'soak'],
  ['attach', 'connect', 'mount', 'install', 'insert', 'couple', 'seat', 'engage', 'plug'],
  ['detach', 'disconnect', 'remove', 'unplug', 'extract', 'retract', 'disengage', 'release'],
  ['seal', 'sealed', 'intact', 'unbroken', 'hermetic', 'leak', 'leakage', 'tightness'],
  ['label', 'barcode', 'qr', 'tag', 'lot', 'batch', 'serial', 'expiry', 'expiration', 'identifier', 'id'],
  ['escalate', 'escalation', 'halt', 'abort', 'stop', 'suspend', 'pause', 'terminate', 'quarantine'],
  ['policy', 'procedure', 'protocol', 'guideline', 'standard', 'sop', 'manual', 'specification', 'spec', 'rule'],
  ['approve', 'approval', 'authorize', 'authorization', 'signoff', 'sign-off', 'release', 'accept', 'acceptance', 'pass'],
  ['reject', 'rejection', 'fail', 'failure', 'nonconforming', 'defect', 'deviation', 'exception', 'violation'],
  ['dosage', 'dose', 'concentration', 'volume', 'mass', 'weight', 'solution', 'reagent', 'buffer', 'fluid'],
  ['checkbox', 'checked', 'ticked', 'marked', 'selected', 'signed', 'signature', 'initialed'],
  ['table', 'matrix', 'schedule', 'bom', 'inventory', 'ledger', 'breakdown', 'line-item'],
  ['voltage', 'current', 'power', 'electrical', 'battery', 'ground', 'grounding', 'circuit', 'impedance'],
  ['bleeding', 'hemorrhage', 'perforation', 'embolism', 'ischemia', 'infection', 'sepsis', 'anaphylaxis'],
  ['claim', 'coverage', 'deductible', 'copay', 'premium', 'underwriting', 'eligibility', 'reimbursement', 'exclusion'],
];

const STEM_TO_CLUSTER = new Map<string, number>();

/** Lightweight deterministic English/multilingual morphological stemmer. */
export function simpleStem(word: string): string {
  const w = word.toLowerCase().normalize('NFKC');
  if (w.length <= 3) return w;
  if (/^[a-z0-9]+[-_/][a-z0-9]+$/i.test(w)) return w; // Keep structured codes intact.
  return w
    .replace(/(?:izations?|isations?)$/u, 'iz')
    .replace(/(?:ational|tional|ities|ments?|nesses?|ingly|edly)$/u, '')
    .replace(/(?:ation|ition|ative|izing|ising|ized|ised|able|ible|ence|ance|ally)$/u, '')
    .replace(/(?:ings?|ers?|est|ies|ied|es|ed|ly|s)$/u, (m, _offset, str) => {
      if (str.length - m.length < 3) return m;
      if (m === 'ies' || m === 'ied') return 'y';
      return '';
    });
}

for (let ci = 0; ci < SYNONYM_CLUSTERS.length; ci++) {
  for (const term of SYNONYM_CLUSTERS[ci]) {
    STEM_TO_CLUSTER.set(term.toLowerCase(), ci);
    STEM_TO_CLUSTER.set(simpleStem(term), ci);
  }
}

export function lookupSynonymCluster(token: string): number | undefined {
  const lower = token.toLowerCase();
  return STEM_TO_CLUSTER.get(lower) ?? STEM_TO_CLUSTER.get(simpleStem(lower));
}

/**
 * Regex matching structured alphanumeric codes/IDs such as:
 * `SOP-104`, `SOP-42`, `ISO-13485`, `LOT-2026A`, `REF-402B`, `ICD-10`, `J18.9`, `510(k)`, `P/N-440`.
 */
const CODE_PATTERN =
  /\b(?:[A-Z]{2,8}[-_/#.]\d[\w.-]*|[A-Z]{1,4}\d{2,}(?:[.\-/][A-Z0-9]+)*[A-Z0-9-]*|\d{2,}[-_/][A-Z0-9]{2,}|v\d+\.\d+(?:\.\d+)?)\b/gu;

export function extractAlphanumericCodes(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(CODE_PATTERN)) {
    const raw = match[0].replace(/[.,;:)]+$/u, '');
    // Skip obvious simple date-like/time-like tokens only if pure digits with punctuation
    if (!/[A-Za-z]/u.test(raw) || !/\d/u.test(raw)) continue;
    const key = raw.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(raw);
    }
  }
  return out;
}

/**
 * Code- and unit-preserving tokenizer for BM25 and lexical comparison.
 * Keeps exact alphanumeric codes (`sop-104`), numeric+unit tokens (`121°c`, `15min`),
 * and normalized Unicode words (`\p{L}\p{N}`).
 */
export function tokenizePreservingCodes(text: string): string[] {
  const normalized = text.normalize('NFKC');
  const tokens: string[] = [];

  // 1. Preserve exact structured alphanumeric codes (lowercased exact token)
  for (const code of extractAlphanumericCodes(normalized)) {
    const lower = code.toLowerCase();
    tokens.push(lower);
    // Also index compact form without separators so "SOP 104" and "SOP-104" link.
    const compact = lower.replace(/[-_/#.]/gu, '');
    if (compact !== lower && compact.length >= 3) tokens.push(compact);
  }

  // 2. Preserve numeric + unit compounds (e.g., "121°c", "15ml", "5.0mm", "30psi", "95%")
  const numUnitRe =
    /(?:[+-]?\d+(?:[.,]\d+)?)\s*(?:°\s*[CFK]|µ?[mMkKgGlLsS]|[mMkKM]?Pa|bar|psi|mmHg|min|sec|hr|hrs|rpm|Hz|kHz|N[·\- ]?m|%|USD|EUR|CHF|GBP)(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(numUnitRe)) {
    const compact = m[0].replace(/\s+/gu, '').toLowerCase();
    if (compact.length >= 2) tokens.push(compact);
  }

  // 3. Standard Unicode alphanumeric tokens (including hyphenated compounds)
  const wordRe = /[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+)*/gu;
  for (const m of normalized.matchAll(wordRe)) {
    const raw = m[0].toLowerCase();
    if (!raw) continue;
    tokens.push(raw);
    // Split hyphenated/slashed compounds into constituent pieces too
    if (/[-_./]/u.test(raw)) {
      for (const part of raw.split(/[-_./]+/u)) {
        if (part.length >= 2) tokens.push(part);
      }
    }
  }

  return tokens;
}

export function extractContentTokens(text: string): string[] {
  return tokenizePreservingCodes(text).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  );
}

/** Generate character n-grams (default 3..5) over normalized text for dense subword matching. */
export function charNgrams(text: string, minN = 3, maxN = 5): string[] {
  const clean = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s°%]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const grams: string[] = [];
  for (const word of words) {
    if (word.length < 2) continue;
    const padded = `<${word}>`;
    for (let n = minN; n <= maxN; n++) {
      if (padded.length < n) continue;
      for (let i = 0; i <= padded.length - n; i++) {
        grams.push(padded.slice(i, i + n));
      }
    }
  }
  return grams;
}

/** Deterministic 32-bit FNV-1a hash (unsigned). */
export function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Canonical SI Unit Normalization & Quantitative Threshold Extraction
// ---------------------------------------------------------------------------

interface UnitDefinition {
  canonicalUnit: string;
  dimension: QuantitativeDimension;
  toCanonical: (v: number) => number;
}

const UNIT_TABLE: Record<string, UnitDefinition> = {
  // Temperature -> °C
  '°c': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => v },
  'degc': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => v },
  'celsius': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => v },
  'c': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => v },
  '°f': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => ((v - 32) * 5) / 9 },
  'degf': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => ((v - 32) * 5) / 9 },
  'fahrenheit': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => ((v - 32) * 5) / 9 },
  'f': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => ((v - 32) * 5) / 9 },
  'k': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => v - 273.15 },
  'kelvin': { canonicalUnit: '°C', dimension: 'temperature', toCanonical: (v) => v - 273.15 },

  // Time -> s
  'ms': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 0.001 },
  'msec': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 0.001 },
  'millisecond': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 0.001 },
  'milliseconds': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 0.001 },
  's': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'sec': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'secs': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'second': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'seconds': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'sek': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'sekunden': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v },
  'min': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 60 },
  'mins': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 60 },
  'minute': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 60 },
  'minutes': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 60 },
  'minuten': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 60 },
  'h': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },
  'hr': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },
  'hrs': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },
  'hour': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },
  'hours': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },
  'stunde': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },
  'stunden': { canonicalUnit: 's', dimension: 'time', toCanonical: (v) => v * 3600 },

  // Length -> mm
  'µm': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 0.001 },
  'um': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 0.001 },
  'mm': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v },
  'cm': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 10 },
  'm': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 1000 },
  'in': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 25.4 },
  'inch': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 25.4 },
  'inches': { canonicalUnit: 'mm', dimension: 'length', toCanonical: (v) => v * 25.4 },

  // Volume -> mL
  'µl': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 0.001 },
  'ul': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 0.001 },
  'ml': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v },
  'l': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 1000 },
  'liter': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 1000 },
  'liters': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 1000 },
  'litre': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 1000 },
  'litres': { canonicalUnit: 'mL', dimension: 'volume', toCanonical: (v) => v * 1000 },

  // Mass -> g
  'µg': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 1e-6 },
  'ug': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 1e-6 },
  'mcg': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 1e-6 },
  'mg': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 0.001 },
  'g': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v },
  'kg': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 1000 },
  'lb': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 453.59237 },
  'lbs': { canonicalUnit: 'g', dimension: 'mass', toCanonical: (v) => v * 453.59237 },

  // Pressure -> kPa
  'pa': { canonicalUnit: 'kPa', dimension: 'pressure', toCanonical: (v) => v * 0.001 },
  'kpa': { canonicalUnit: 'kPa', dimension: 'pressure', toCanonical: (v) => v },
  'mpa': { canonicalUnit: 'kPa', dimension: 'pressure', toCanonical: (v) => v * 1000 },
  'bar': { canonicalUnit: 'kPa', dimension: 'pressure', toCanonical: (v) => v * 100 },
  'psi': { canonicalUnit: 'kPa', dimension: 'pressure', toCanonical: (v) => v * 6.894757 },
  'mmhg': { canonicalUnit: 'kPa', dimension: 'pressure', toCanonical: (v) => v * 0.133322 },

  // Percentage / ratio
  '%': { canonicalUnit: '%', dimension: 'percentage', toCanonical: (v) => v },
  'percent': { canonicalUnit: '%', dimension: 'percentage', toCanonical: (v) => v },
  'pct': { canonicalUnit: '%', dimension: 'percentage', toCanonical: (v) => v },

  // Torque -> N·m
  'n·m': { canonicalUnit: 'N·m', dimension: 'torque', toCanonical: (v) => v },
  'nm': { canonicalUnit: 'N·m', dimension: 'torque', toCanonical: (v) => v },
  'n-m': { canonicalUnit: 'N·m', dimension: 'torque', toCanonical: (v) => v },

  // Electrical
  'mv': { canonicalUnit: 'V', dimension: 'voltage', toCanonical: (v) => v * 0.001 },
  'v': { canonicalUnit: 'V', dimension: 'voltage', toCanonical: (v) => v },
  'volt': { canonicalUnit: 'V', dimension: 'voltage', toCanonical: (v) => v },
  'volts': { canonicalUnit: 'V', dimension: 'voltage', toCanonical: (v) => v },
  'ma': { canonicalUnit: 'mA', dimension: 'current', toCanonical: (v) => v },
  'a': { canonicalUnit: 'mA', dimension: 'current', toCanonical: (v) => v * 1000 },

  // Rotational speed / frequency
  'rpm': { canonicalUnit: 'rpm', dimension: 'speed', toCanonical: (v) => v },
  'hz': { canonicalUnit: 'Hz', dimension: 'frequency', toCanonical: (v) => v },
  'khz': { canonicalUnit: 'Hz', dimension: 'frequency', toCanonical: (v) => v * 1000 },

  // Currency
  '$': { canonicalUnit: 'USD', dimension: 'currency', toCanonical: (v) => v },
  'usd': { canonicalUnit: 'USD', dimension: 'currency', toCanonical: (v) => v },
  '€': { canonicalUnit: 'EUR', dimension: 'currency', toCanonical: (v) => v },
  'eur': { canonicalUnit: 'EUR', dimension: 'currency', toCanonical: (v) => v },
  '£': { canonicalUnit: 'GBP', dimension: 'currency', toCanonical: (v) => v },
  'gbp': { canonicalUnit: 'GBP', dimension: 'currency', toCanonical: (v) => v },
  'chf': { canonicalUnit: 'CHF', dimension: 'currency', toCanonical: (v) => v },
};

export function normalizeUnitKey(rawUnit?: string): string {
  if (!rawUnit) return '';
  return rawUnit
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, '')
    .replace(/^º/u, '°')
    .toLowerCase();
}

export function lookupUnit(rawUnit?: string): UnitDefinition | undefined {
  const key = normalizeUnitKey(rawUnit);
  return key ? UNIT_TABLE[key] : undefined;
}

export function convertToCanonicalUnit(
  value: number,
  rawUnit?: string,
): { canonicalValue: number; canonicalUnit?: string; dimension: QuantitativeDimension } {
  const def = lookupUnit(rawUnit);
  if (!def) {
    return {
      canonicalValue: value,
      canonicalUnit: rawUnit?.trim() || undefined,
      dimension: 'generic',
    };
  }
  return {
    canonicalValue: roundStable(def.toCanonical(value)),
    canonicalUnit: def.canonicalUnit,
    dimension: def.dimension,
  };
}

export function roundStable(n: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

const UNIT_ALTERNATION =
  '(?:°\\s*[CFK]|deg\\s*[CF]|celsius|fahrenheit|kelvin|milliseconds?|msecs?|ms|seconds?|secs?|sekunden|sek|minutes?|mins?|minuten|min|hours?|hrs?|hr|stunden|stunde|µm|um|mm|cm|inches|inch|µL|uL|mL|ml|liters?|litres?|L|µg|ug|mcg|mg|kg|lbs?|g|MPa|kPa|Pa|bar|psi|mmHg|N[·\\-]m|Nm|mV|volts?|V|mA|rpm|kHz|Hz|%|percent|pct|USD|EUR|GBP|CHF|s|h|m)';

function parseNumberLiteral(raw: string): number {
  const cleaned = raw.replace(/\s+/gu, '');
  // Handle European decimal comma when no dot is present (e.g. "12,5")
  if (cleaned.includes(',') && !cleaned.includes('.')) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length !== 3) {
      return Number(cleaned.replace(',', '.'));
    }
  }
  return Number(cleaned.replace(/,/gu, ''));
}

function inferComparatorFromPrefix(prefix: string): QuantitativeComparator {
  const tail = prefix.slice(Math.max(0, prefix.length - 48)).toLowerCase();
  if (/(?:>=|≥|\bat\s+least\b|\bmin(?:imum)?\b|\bno\s+less\s+than\b|\bnot\s+less\s+than\b|\bminimum\s+of\b)\s*$/u.test(tail)) {
    return '>=';
  }
  if (/(?:<=|≤|\bat\s+most\b|\bmax(?:imum)?\b|\bno\s+more\s+than\b|\bnot\s+more\s+than\b|\b(?:do\s+not|must\s+not|shall\s+not|never)\s+exceed\b|\bnot\s+(?:to\s+)?exceed(?:ing)?\b|\bup\s+to\b|\bmaximum\s+of\b)\s*$/u.test(tail)) {
    return '<=';
  }
  if (/(?:!=|≠|\bnot\s+equal\s+to\b)\s*$/u.test(tail)) {
    return '!=';
  }
  if (/(?:>|\bgreater\s+than\b|\bmore\s+than\b|\babove\b|\bexceeds?\b|\bover\b)\s*$/u.test(tail)) {
    return '>';
  }
  if (/(?:<|\bless\s+than\b|\bbelow\b|\bunder\b|\bfewer\s+than\b)\s*$/u.test(tail)) {
    return '<';
  }
  // Check clause-wide cues right before number (e.g. "maximum temperature of 45 °C")
  if (/\b(?:do\s+not|must\s+not|shall\s+not|never)\s+exceed\b[^.,;]{0,24}$/u.test(tail) ||
      /\bmax(?:imum)?\b[^.,;]{0,20}(?:of|is|:)?\s*$/u.test(tail)) {
    return '<=';
  }
  if (/\bmin(?:imum)?\b[^.,;]{0,20}(?:of|is|:)?\s*$/u.test(tail) ||
      /\bat\s+least\b[^.,;]{0,16}$/u.test(tail)) {
    return '>=';
  }
  return '==';
}

function inferParameterName(prefix: string, dimension?: string): string | undefined {
  const tail = prefix.slice(Math.max(0, prefix.length - 56)).trim();
  const known =
    /\b(temperature|temp|pressure|torque|duration|hold\s+time|dwell\s+time|time|volume|dose|dosage|flow(?:\s+rate)?|voltage|current|speed|humidity|concentration|weight|mass|length|depth|diameter|clearance|gap|total|subtotal|amount|tolerance|angle|ph|rpm)\b/giu;
  let last: string | undefined;
  for (const m of tail.matchAll(known)) {
    last = m[1].toLowerCase().replace(/\s+/gu, ' ');
  }
  return last ?? dimension;
}

/**
 * Deterministically extract quantitative expressions & thresholds from text,
 * normalizing them to SI canonical units while preserving verbatim raw strings.
 */
export function extractQuantitativeThresholds(text: string): QuantitativeThreshold[] {
  const normalized = text.normalize('NFKC');
  const results: QuantitativeThreshold[] = [];
  const covered: [number, number][] = [];

  const isCovered = (start: number, end: number) =>
    covered.some(([s, e]) => start < e && end > s);

  // 1. Tolerance syntax: "5.0 ± 0.2 mm" or "5.0 +/- 0.2 mm"
  const tolRe = new RegExp(
    `([+-]?\\d+(?:[.,]\\d+)?)\\s*(?:±|\\+\\/-)\\s*(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_ALTERNATION})?`,
    'giu',
  );
  for (const m of normalized.matchAll(tolRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    const val = parseNumberLiteral(m[1]);
    const tol = parseNumberLiteral(m[2]);
    if (!Number.isFinite(val) || !Number.isFinite(tol)) continue;
    const unit = m[3]?.trim();
    const min = roundStable(val - tol);
    const max = roundStable(val + tol);
    const cVal = convertToCanonicalUnit(val, unit);
    const cMin = convertToCanonicalUnit(min, unit);
    const cMax = convertToCanonicalUnit(max, unit);
    covered.push([start, end]);
    results.push({
      raw: m[0].trim(),
      parameter: inferParameterName(normalized.slice(0, start), cVal.dimension),
      comparator: 'between',
      value: val,
      min,
      max,
      tolerance: tol,
      unit,
      canonicalValue: cVal.canonicalValue,
      canonicalMin: cMin.canonicalValue,
      canonicalMax: cMax.canonicalValue,
      canonicalUnit: cVal.canonicalUnit,
      dimension: cVal.dimension,
    });
  }

  // 2. Range syntax: "between 1.8 and 2.2 N·m", "10-15 mL", "10 to 15 min", "10–20 °C"
  const rangeRe = new RegExp(
    `(between\\s+)?([+-]?\\d+(?:[.,]\\d+)?)\\s*(${UNIT_ALTERNATION})?\\s*(and|to|–|—|-)\\s*([+-]?\\d+(?:[.,]\\d+)?)\\s*(${UNIT_ALTERNATION})(?![A-Za-z])`,
    'giu',
  );
  for (const m of normalized.matchAll(rangeRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    // Only treat "and" as a range connector when preceded by "between" (so "5 mg and 10 mL" stays two items)
    if (m[4].toLowerCase() === 'and' && !m[1]) continue;
    // Avoid matching codes like "ISO-13485" or dates like "2026-05"
    if (start > 0 && /[A-Za-z]/u.test(normalized[start - 1])) continue;
    const a = parseNumberLiteral(m[2]);
    const b = parseNumberLiteral(m[5]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const unitA = m[3]?.trim() || m[6]?.trim();
    const unitB = m[6]?.trim();
    const cA = convertToCanonicalUnit(a, unitA);
    const cB = convertToCanonicalUnit(b, unitB);
    // Endpoints with incompatible physical dimensions are distinct measurements, not a range
    if (cA.dimension !== cB.dimension) continue;
    const minVal = Math.min(a, b);
    const maxVal = Math.max(a, b);
    const cMin = Math.min(cA.canonicalValue, cB.canonicalValue);
    const cMax = Math.max(cA.canonicalValue, cB.canonicalValue);
    covered.push([start, end]);
    results.push({
      raw: m[0].trim(),
      parameter: inferParameterName(normalized.slice(0, start), cB.dimension),
      comparator: 'between',
      min: minVal,
      max: maxVal,
      unit: unitB,
      canonicalMin: cMin,
      canonicalMax: cMax,
      canonicalUnit: cB.canonicalUnit,
      dimension: cB.dimension,
    });
  }

  // 3. Explicit unit quantities: ">= 121 °C", "at least 15 min", "90 s", "30 psi", "95%"
  const singleUnitRe = new RegExp(
    `(?<![A-Za-z0-9_])([+-]?\\d+(?:[.,]\\d+)?)(\\s*)(${UNIT_ALTERNATION})(?![A-Za-z])`,
    'giu',
  );
  for (const m of normalized.matchAll(singleUnitRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    // Avoid false single-letter unit matches on section labels like "1 A" or "2 C" unless degree symbol present
    const spacing = m[2];
    const unit = m[3].trim();
    if (/^[a-zA-Z]$/u.test(unit) && !['%', 'v', 'g', 'l', 's', 'h', 'm'].includes(unit.toLowerCase())) {
      continue;
    }
    // Single-letter 'c', 'f' require °C / °F or celsius/fahrenheit
    if (/^[cf]$/iu.test(unit)) continue;
    if (/^[a]$/iu.test(unit) && !/\b(?:amp|current|fuse|draw)\b/iu.test(normalized.slice(Math.max(0, start - 24), start))) {
      continue;
    }
    const val = parseNumberLiteral(m[1]);
    if (!Number.isFinite(val)) continue;
    // Guard against decades like "1990s" being misread as seconds
    if (unit.toLowerCase() === 's' && spacing.length === 0 && val >= 1900 && val <= 2100 && Number.isInteger(val)) {
      continue;
    }
    const prefix = normalized.slice(0, start);
    const comparator = inferComparatorFromPrefix(prefix);
    const c = convertToCanonicalUnit(val, unit);
    covered.push([start, end]);
    results.push({
      raw: m[0].trim(),
      parameter: inferParameterName(prefix, c.dimension),
      comparator,
      value: val,
      unit,
      canonicalValue: c.canonicalValue,
      canonicalUnit: c.canonicalUnit,
      dimension: c.dimension,
    });
  }

  // 4. Currency-prefixed amounts: "$1,250.00", "€45.50", "£200"
  const currencyRe = /([$€£])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)/gu;
  for (const m of normalized.matchAll(currencyRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    const val = parseNumberLiteral(m[2]);
    if (!Number.isFinite(val)) continue;
    const unit = m[1];
    const c = convertToCanonicalUnit(val, unit);
    const prefix = normalized.slice(0, start);
    covered.push([start, end]);
    results.push({
      raw: m[0].trim(),
      parameter: inferParameterName(prefix, 'currency'),
      comparator: inferComparatorFromPrefix(prefix),
      value: val,
      unit,
      canonicalValue: c.canonicalValue,
      canonicalUnit: c.canonicalUnit,
      dimension: 'currency',
    });
  }

  // 5a. Bare range syntax without units: "between 2 and 4"
  const bareRangeRe = /\bbetween\s+([+-]?\d+(?:[.,]\d+)?)\s+and\s+([+-]?\d+(?:[.,]\d+)?)\b/giu;
  for (const m of normalized.matchAll(bareRangeRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    const a = parseNumberLiteral(m[1]);
    const b = parseNumberLiteral(m[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const minVal = Math.min(a, b);
    const maxVal = Math.max(a, b);
    const param = inferParameterName(normalized.slice(0, start), 'count');
    covered.push([start, end]);
    results.push({
      raw: m[0].trim(),
      parameter: param,
      parameterHint: param,
      comparator: 'between',
      min: minVal,
      max: maxVal,
      canonicalMin: minVal,
      canonicalMax: maxVal,
      dimension: 'count',
    });
  }

  // 5b. Comparator-governed bare numbers: ">= 3", "at least 2", "max 5"
  const bareCompRe =
    /(?:>=|<=|≥|≤|!=|≠|>|<|\b(?:at\s+least|at\s+most|min(?:imum)?|max(?:imum)?|not\s+(?:to\s+)?exceed|no\s+more\s+than|no\s+less\s+than))\s*(\d+(?:[.,]\d+)?)\b/giu;
  for (const m of normalized.matchAll(bareCompRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isCovered(start, end)) continue;
    const val = parseNumberLiteral(m[1]);
    if (!Number.isFinite(val)) continue;
    const opPrefix = m[0].slice(0, m[0].length - m[1].length);
    const comparator = inferComparatorFromPrefix(opPrefix + ' ');
    const param = inferParameterName(normalized.slice(0, start), 'count');
    covered.push([start, end]);
    results.push({
      raw: m[0].trim(),
      parameter: param,
      parameterHint: param,
      comparator,
      value: val,
      canonicalValue: val,
      dimension: 'count',
    });
  }

  return results;
}

/** Extract all standalone numbers (with offsets) for strict numeric conservation checks. */
export function extractRawNumbers(text: string): number[] {
  const out: number[] = [];
  const normalized = text.normalize('NFKC');
  // Strip structured codes first so "SOP-104" is checked as a code rather than a loose number
  const withoutCodes = normalized.replace(CODE_PATTERN, ' ');
  for (const m of withoutCodes.matchAll(/(?<![A-Za-z0-9_])([+-]?\d+(?:,\d{3})*(?:\.\d+)?)(?![A-Za-z0-9_])/gu)) {
    const n = Number(m[1].replace(/,/gu, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Check if two quantities are mathematically equivalent after canonical unit conversion. */
export function areQuantitiesEquivalent(
  a: QuantitativeThreshold,
  b: QuantitativeThreshold,
  relTol = 1e-2,
): boolean {
  if (a.dimension && b.dimension && a.dimension !== b.dimension) return false;
  if (a.comparator === 'between' || b.comparator === 'between') {
    if (a.comparator !== b.comparator) return false;
    const aMin = a.canonicalMin ?? a.min;
    const aMax = a.canonicalMax ?? a.max;
    const bMin = b.canonicalMin ?? b.min;
    const bMax = b.canonicalMax ?? b.max;
    if (aMin === undefined || aMax === undefined || bMin === undefined || bMax === undefined) {
      return false;
    }
    const tolMin = Math.max(1e-3, Math.abs(aMin) * relTol);
    const tolMax = Math.max(1e-3, Math.abs(aMax) * relTol);
    return Math.abs(aMin - bMin) <= tolMin && Math.abs(aMax - bMax) <= tolMax;
  }
  const va = a.canonicalValue ?? a.value;
  const vb = b.canonicalValue ?? b.value;
  if (va === undefined || vb === undefined) return false;
  const tol = Math.max(1e-3, Math.max(Math.abs(va), Math.abs(vb)) * relTol);
  return Math.abs(va - vb) <= tol;
}

/** Detect incompatible/inverted comparators (e.g. `<=` vs `>=` or `<` vs `>`). */
export function areComparatorsConflicting(
  claimComp: QuantitativeComparator,
  premiseComp: QuantitativeComparator,
): boolean {
  if (claimComp === premiseComp) return false;
  // Exact value stated in premise can be restated as ==; conflicting directional bounds are errors.
  const upper = new Set<QuantitativeComparator>(['<=', '<']);
  const lower = new Set<QuantitativeComparator>(['>=', '>']);
  if (upper.has(claimComp) && lower.has(premiseComp)) return true;
  if (lower.has(claimComp) && upper.has(premiseComp)) return true;
  if ((claimComp === '!=' && premiseComp === '==') || (claimComp === '==' && premiseComp === '!=')) {
    return true;
  }
  // Changing a strict upper bound (<=) to exact or vice-versa when explicitly bounded
  if ((upper.has(premiseComp) && claimComp === '==') || (lower.has(premiseComp) && claimComp === '==')) {
    return false;
  }
  if ((claimComp === '<' && premiseComp === '<=') || (claimComp === '>' && premiseComp === '>=')) {
    return false;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Scoped Assertion Status Classification & Antonym/Contrast Families
// ---------------------------------------------------------------------------

const PSEUDO_NEGATION_SHIELDS = [
  /\bnot\s+only\b/giu,
  /\bno\s+longer\s+(?:prohibited|forbidden|restricted)\b/giu,
  /\bwithout\s+(?:fail|delay|exception)\b/giu,
  /\bdo\s+not\s+hesitate\b/giu,
  /\b(?:cannot|can['’]t|must\s+not|shall\s+not|never|do\s+not|don['’]t)\s+(?:be\s+)?(?:omit|omitted|skip|skipped|forget|forgotten|bypass|bypassed|ignore|ignored)\b/giu,
];

const PRE_PROHIBITION_RE =
  /\b(do\s+not|don['’]t|never|must\s+not|shall\s+not|should\s+not|cannot|can['’]t|avoid|prohibited(?:\s+from)?|forbidden(?:\s+to)?|refrain\s+from|contraindicated|not\s+permitted|not\s+allowed|no\s+reuse|single[- ]use\s+only|ban(?:ned)?|stop[- ]work|unterlassen|verboten|nicht\s+(?:verwenden|öffnen|wiederverwenden)|ne\s+pas|interdit|no\s+debe|prohibido|vietato)\b/iu;

const POST_PROHIBITION_RE =
  /\b(is\s+prohibited|are\s+prohibited|is\s+forbidden|are\s+forbidden|is\s+contraindicated|are\s+contraindicated|is\s+not\s+permitted|is\s+not\s+allowed|must\s+be\s+avoided|should\s+be\s+avoided|is\s+absent|not\s+applicable|is\s+banned|strictly\s+prohibited)\b/iu;

const CONDITIONAL_RE =
  /\b(if|when|unless|only\s+if|only\s+when|in\s+case\s+of|provided\s+that|except(?:\s+when|\s+if)?|contingent\s+on|where\s+required|if\s+applicable|optional(?:ly)?|may\s+be|might|rule\s+out|suspected|falls|wenn|si\s+le)\b/iu;

const HISTORICAL_RE =
  /\b(previously|formerly|deprecated|superseded|obsolete|in\s+prior\s+version|historically|for\s+example|e\.g\.|for\s+reference\s+only|archived|was\s+previously\s+used|has\s+been\s+replaced|prior\s+revision)\b/iu;

export interface LocalAssertionResult {
  status: AssertionStatus;
  triggerQuote?: string;
  conditionGuard?: string;
  hasExceptionGuard: boolean;
  confidence: number;
}

/**
 * Deterministic scoped assertion classifier implementing Q5:
 * distinguishes active `PRESENT` requirements from `NEGATED_PROHIBITED` rules,
 * `CONDITIONAL_POSSIBLE` branches, and `HISTORICAL_CONTEXT`, with pseudo-negation shielding.
 */
export function classifyAssertionText(text: string): LocalAssertionResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { status: 'PRESENT', hasExceptionGuard: false, confidence: 0.5 };
  }

  // Mask pseudo-negations / double-negation mandatory rules before checking triggers
  let shielded = trimmed;
  let hadDoubleNegationMandatory = false;
  for (const re of PSEUDO_NEGATION_SHIELDS) {
    if (re.test(shielded)) {
      hadDoubleNegationMandatory = true;
      shielded = shielded.replace(re, ' MANDATORY_SHIELD ');
    }
  }

  // Detect leading conditional guard ("If pressure exceeds 5 bar, DO NOT open valve")
  let conditionGuard: string | undefined;
  const condPrefix = /^((?:if|when|unless|only\s+if|only\s+when|in\s+case\s+of|provided\s+that)\s+[^,;:]{3,140})[,;:]/iu.exec(trimmed);
  if (condPrefix) {
    conditionGuard = condPrefix[1].trim();
  }

  const hasExceptionGuard = /\b(?:unless|except|only\s+if|only\s+when|excluding)\b/iu.test(trimmed);

  // Check prohibition first (highest safety priority — even inside a conditional!)
  const preProhib = PRE_PROHIBITION_RE.exec(shielded);
  if (preProhib) {
    return {
      status: 'NEGATED_PROHIBITED',
      triggerQuote: preProhib[0],
      conditionGuard,
      hasExceptionGuard,
      confidence: 0.92,
    };
  }
  const postProhib = POST_PROHIBITION_RE.exec(shielded);
  if (postProhib) {
    return {
      status: 'NEGATED_PROHIBITED',
      triggerQuote: postProhib[0],
      conditionGuard,
      hasExceptionGuard,
      confidence: 0.9,
    };
  }
  // Bare negation with explicit absence ("without sterile barrier", "no leakage permitted")
  if (/\b(?:without\s+(?:sterile|proper|valid|prior|signed|calibrated|gloves|ppe|approval|authorization)|no\s+(?:reuse|smoking|food|open\s+flame|metal|unsterile))\b/iu.test(shielded)) {
    return {
      status: 'NEGATED_PROHIBITED',
      triggerQuote: 'prohibited absence',
      conditionGuard,
      hasExceptionGuard,
      confidence: 0.84,
    };
  }

  if (hadDoubleNegationMandatory) {
    return {
      status: 'PRESENT',
      triggerQuote: 'mandatory-double-negation',
      conditionGuard,
      hasExceptionGuard,
      confidence: 0.9,
    };
  }

  const hist = HISTORICAL_RE.exec(shielded);
  if (hist) {
    return {
      status: 'HISTORICAL_CONTEXT',
      triggerQuote: hist[0],
      conditionGuard,
      hasExceptionGuard,
      confidence: 0.86,
    };
  }

  const cond = CONDITIONAL_RE.exec(shielded);
  if (cond) {
    return {
      status: 'CONDITIONAL_POSSIBLE',
      triggerQuote: cond[0],
      conditionGuard: conditionGuard ?? cond[0],
      hasExceptionGuard,
      confidence: 0.84,
    };
  }

  return {
    status: 'PRESENT',
    hasExceptionGuard,
    confidence: 0.88,
  };
}

/** Mutually exclusive procedural/directional antonym families for contradiction checks. */
export const ANTONYM_PAIRS: readonly (readonly [string, string])[] = [
  ['left', 'right'],
  ['open', 'close'],
  ['opened', 'closed'],
  ['inlet', 'outlet'],
  ['clockwise', 'counterclockwise'],
  ['increase', 'decrease'],
  ['attach', 'detach'],
  ['connect', 'disconnect'],
  ['enable', 'disable'],
  ['enabled', 'disabled'],
  ['lock', 'unlock'],
  ['locked', 'unlocked'],
  ['sterile', 'non-sterile'],
  ['sterile', 'unsterile'],
  ['above', 'below'],
  ['before', 'after'],
  ['pass', 'fail'],
  ['accept', 'reject'],
  ['allow', 'prohibit'],
  ['allowed', 'prohibited'],
  ['permitted', 'forbidden'],
  ['reuse', 'discard'],
  ['red', 'blue'],
  ['green', 'red'],
  ['positive', 'negative'],
  ['minimum', 'maximum'],
  ['min', 'max'],
  ['start', 'stop'],
  ['insert', 'remove'],
  ['tighten', 'loosen'],
];

/**
 * Returns opposing antonym pairs where one pole appears exclusively in `claim`
 * and its opposite appears exclusively in `premise`.
 */
export function findAntonymConflicts(claim: string, premise: string): string[] {
  const cTokens = new Set(tokenizePreservingCodes(claim));
  const pTokens = new Set(tokenizePreservingCodes(premise));
  const conflicts: string[] = [];

  for (const [a, b] of ANTONYM_PAIRS) {
    const claimHasA = cTokens.has(a);
    const claimHasB = cTokens.has(b);
    const premiseHasA = pTokens.has(a);
    const premiseHasB = pTokens.has(b);
    if (claimHasA && !claimHasB && premiseHasB && !premiseHasA) {
      conflicts.push(`"${a}" vs premise "${b}"`);
    } else if (claimHasB && !claimHasA && premiseHasA && !premiseHasB) {
      conflicts.push(`"${b}" vs premise "${a}"`);
    }
  }
  return conflicts;
}

// ---------------------------------------------------------------------------
// Citation & Bounding Box Helpers
// ---------------------------------------------------------------------------

export function toNormalizedBox(bbox?: readonly number[]): NormalizedBox | undefined {
  if (!bbox || bbox.length < 4) return undefined;
  const [x0, y0, x1, y1] = bbox;
  if (![x0, y0, x1, y1].every((v) => Number.isFinite(v))) return undefined;
  return [x0, y0, x1, y1] as const;
}

/**
 * Build an exact UTF-16 offset Citation pointing into a DocumentBlock.
 * Always ensures `block.text.slice(start, end) === quote`.
 */
export function buildExactCitation(
  source: DocumentSource,
  block: DocumentBlock,
  quote?: string,
): Citation {
  const full = block.text;
  let start = 0;
  let end = full.length;
  let resolvedQuote = full;

  if (quote && quote.length > 0 && quote !== full) {
    const idx = full.indexOf(quote);
    if (idx >= 0) {
      start = idx;
      end = idx + quote.length;
      resolvedQuote = full.slice(start, end);
    } else {
      const trimmed = quote.trim();
      const tIdx = trimmed ? full.indexOf(trimmed) : -1;
      if (tIdx >= 0) {
        start = tIdx;
        end = tIdx + trimmed.length;
        resolvedQuote = full.slice(start, end);
      }
    }
  }

  const line = full.slice(0, start).split('\n').length;
  return {
    sourceId: source.id,
    sourceName: source.name,
    page: block.page,
    blockId: block.id,
    line,
    start,
    end,
    quote: resolvedQuote,
    method: block.method || 'native',
    ...(block.confidence !== undefined && { confidence: block.confidence }),
    ...(block.bbox && { bbox: [...block.bbox] }),
  };
}

const ABBREV_END_RE = /\b(?:fig|dr|mr|mrs|ms|prof|no|nr|p|pp|sec|vol|rev|approx|min|max|vs|etc|e\.g|i\.e|st|dept|ref|inc|ltd)\.$/iu;

/**
 * Split a single line into sentences while preserving exact UTF-16 character offsets
 * and protecting decimals (`37.5`), structured codes (`J18.9`), and abbreviations (`Fig. 1`).
 */
function splitLineIntoSentencesWithOffsets(
  rawLine: string,
  lineOffset: number,
  lineNumber: number,
): { text: string; start: number; end: number; line: number }[] {
  const out: { text: string; start: number; end: number; line: number }[] = [];
  let segStart = 0;

  const pushSlice = (rawEnd: number) => {
    const slice = rawLine.slice(segStart, rawEnd);
    const trimmed = slice.trim();
    if (!trimmed) return;
    const innerLead = slice.indexOf(trimmed);
    const start = lineOffset + segStart + innerLead;
    out.push({
      text: trimmed,
      start,
      end: start + trimmed.length,
      line: lineNumber,
    });
  };

  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== ';') continue;

    // Require trailing whitespace before splitting (keeps decimals 37.5 and codes J18.9 intact)
    const next = rawLine[i + 1];
    if (next === undefined || !/\s/u.test(next)) continue;

    // Skip common abbreviations ending in '.'
    if (ch === '.') {
      const prefix = rawLine.slice(segStart, i + 1);
      if (ABBREV_END_RE.test(prefix)) continue;
      // Skip numbered list markers like "1. Verify..." at the start of a segment
      if (/^\s*(?:\d+(?:\.\d+)*|[A-Za-z])\.$/u.test(prefix)) continue;
    }

    // Consume contiguous sentence-ending punctuation
    let endIdx = i + 1;
    while (endIdx < rawLine.length && (rawLine[endIdx] === '.' || rawLine[endIdx] === '!' || rawLine[endIdx] === '?')) {
      endIdx++;
    }

    // Only split if the remaining text after whitespace has substantive content
    const rest = rawLine.slice(endIdx).trim();
    const current = rawLine.slice(segStart, endIdx).trim();
    if (current.length >= 8 && rest.length >= 8) {
      pushSlice(endIdx);
      segStart = endIdx;
      i = endIdx - 1;
    }
  }

  pushSlice(rawLine.length);
  return out;
}

/** Split a block into sentence-like passages while preserving exact UTF-16 start/end offsets. */
export function splitBlockWithOffsets(
  text: string,
): { text: string; start: number; end: number; line: number }[] {
  if (!text.trim()) return [];
  // Keep tab-delimited table rows atomic so column values stay aligned with their row context
  if (text.includes('\t') && !text.includes('\n')) {
    const lead = text.length - text.trimStart().length;
    const trimmed = text.trim();
    return [{ text: trimmed, start: lead, end: lead + trimmed.length, line: 1 }];
  }

  const results: { text: string; start: number; end: number; line: number }[] = [];
  let lineOffset = 0;
  let lineNumber = 1;
  const lines = text.split('\n');

  for (const rawLine of lines) {
    const lineTrimmed = rawLine.trim();
    if (lineTrimmed.length > 0) {
      if (rawLine.includes('\t')) {
        const lead = rawLine.indexOf(lineTrimmed);
        const start = lineOffset + lead;
        results.push({
          text: lineTrimmed,
          start,
          end: start + lineTrimmed.length,
          line: lineNumber,
        });
      } else {
        results.push(...splitLineIntoSentencesWithOffsets(rawLine, lineOffset, lineNumber));
      }
    }
    lineOffset += rawLine.length + 1;
    lineNumber += 1;
  }

  return results;
}

/** Deduplicate citations by `(sourceId, blockId, start, end)` preserving deterministic order. */
export function dedupeCitations(citations: readonly Citation[]): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const c of citations) {
    const k = `${c.sourceId}|${c.page}|${c.blockId}|${c.start}|${c.end}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
  }
  return out;
}

/** Clamp a finite number to `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Standard sigmoid `1 / (1 + exp(-x))`. */
export function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}
