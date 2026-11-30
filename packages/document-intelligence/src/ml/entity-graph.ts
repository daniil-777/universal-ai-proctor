/**
 * Layer 2c: Canonical Entity Normalization, SI Unit Canonicalization,
 * Heterogeneous Cross-Document Entity Graph, Personalized PageRank,
 * Cross-Document Jaccard Overlap & Contradiction Detection.
 *
 * Pure ES2022 TypeScript — zero Node built-ins; runs identically in Browser Web
 * Workers and Node 24.
 */

import type { ProcessGraph, WorkflowBlock, WorkflowSource } from '../workflow/index.js';
import { classifyAssertion, splitContrastiveClauses, type AssertionStatus } from './assertion.ts';
import { extractCrfSpans, type CrfEntityLabel } from './crf.ts';

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type CanonicalEntityKind = CrfEntityLabel | 'PARAMETER' | 'CODE_ID' | 'GENERIC';

export interface NormalizedEntity {
  raw: string;
  /** Canonical normalized surface form (NFKC, plural/hyphen folded, codes intact). */
  canonical: string;
  /** Typed canonical key (`kind:canonical` when kind provided, else `canonical`). */
  key: string;
  kind: CanonicalEntityKind;
  /** Alphanumeric codes, model numbers, lot numbers, or dimensions preserved verbatim. */
  preservedCodes: string[];
}

export type QuantityDimension =
  | 'time'
  | 'length'
  | 'mass'
  | 'volume'
  | 'temperature'
  | 'pressure'
  | 'torque'
  | 'speed'
  | 'percentage';

export type CanonicalSiUnit = 's' | 'm' | 'g' | 'mL' | '°C' | 'kPa' | 'Nm' | 'rpm' | '%';

export type QuantityComparator = '=' | '<' | '<=' | '>' | '>=' | 'range' | 'approx';

export interface CanonicalQuantity {
  raw: string;
  dimension: QuantityDimension;
  /** Primary numeric value in original unit (midpoint for ranges). */
  value: number;
  unit: string;
  /** Canonical SI-normalized value (midpoint for ranges). */
  siValue: number;
  siUnit: CanonicalSiUnit;
  comparator: QuantityComparator;
  /** Lower bound in SI units (`-Infinity` for `<` / `<=`). */
  minSiValue: number;
  /** Upper bound in SI units (`+Infinity` for `>` / `>=`). */
  maxSiValue: number;
  /** Symmetric tolerance in SI units when expressed as `v ± tol`. */
  toleranceSi?: number;
  start?: number;
  end?: number;
}

export type EntityGraphNodeKind = 'document' | 'stage' | 'entity' | 'table';

export type EntityGraphEdgeKind =
  | 'MENTIONS'
  | 'REQUIRES_TOOL'
  | 'OWNED_BY_ACTOR'
  | 'PROHIBITS'
  | 'CONSTRAINS_METRIC'
  | 'CORROBORATES'
  | 'CONTRADICTS';

export interface EntityGraphNode {
  id: string;
  kind: EntityGraphNodeKind;
  label: string;
  canonicalKey?: string;
  entityKind?: CanonicalEntityKind;
  sourceIds: string[];
  aliases: string[];
  mentionCount: number;
  /** Deterministic Personalized PageRank centrality score (all nodes sum to 1.0). */
  pageRank: number;
}

export interface EntityGraphEdge {
  from: string;
  to: string;
  kind: EntityGraphEdgeKind;
  weight: number;
  sourceId?: string;
  page?: number;
  quote?: string;
}

export interface ContradictionEvidence {
  sourceId: string;
  sourceName: string;
  blockId: string;
  page: number;
  quote: string;
  assertionStatus: AssertionStatus;
  quantity?: CanonicalQuantity;
}

export interface CrossDocContradiction {
  id: string;
  kind: 'quantitative' | 'polarity';
  severity: 'critical' | 'warning';
  canonicalKey: string;
  dimension?: QuantityDimension;
  message: string;
  evidenceA: ContradictionEvidence;
  evidenceB: ContradictionEvidence;
  /** Absolute difference in canonical SI units for quantitative contradictions. */
  deltaSi?: number;
  siUnit?: CanonicalSiUnit;
}

export interface DocumentOverlapEntry {
  sourceA: string;
  sourceB: string;
  jaccard: number;
  sharedEntityKeys: string[];
}

export interface EntityGraphOptions {
  /** Optional structured ProcessGraph whose stages are added as typed `stage` nodes. */
  graph?: ProcessGraph;
  /** Optional node IDs to bias Personalized PageRank teleportation (defaults to uniform). */
  personalizationNodeIds?: readonly string[];
  /** Number of power iterations for Personalized PageRank (default `15`). */
  pageRankIterations?: number;
  /** Damping factor `d` in (0, 1) for Personalized PageRank (default `0.85`). */
  damping?: number;
  /** Relative numeric tolerance (default `0.02` = 2%) before flagging quantitative conflicts. */
  relativeTolerance?: number;
}

export interface HeterogeneousEntityGraph {
  nodes: EntityGraphNode[];
  edges: EntityGraphEdge[];
  /** Entity nodes sorted descending by Personalized PageRank centrality. */
  rankedEntities: EntityGraphNode[];
  /** Detected cross-document quantitative and polarity contradictions. */
  contradictions: CrossDocContradiction[];
  /** Pairwise cross-document entity Jaccard overlap matrix. */
  documentOverlap: DocumentOverlapEntry[];
}

/* -------------------------------------------------------------------------- */
/* Canonical Entity Normalization                                             */
/* -------------------------------------------------------------------------- */

const INVARIANT_PLURALS = new Set<string>([
  'analysis', 'apparatus', 'axis', 'basis', 'bypass', 'celsius', 'chassis',
  'debris', 'diagnosis', 'forceps', 'gas', 'glass', 'lens', 'news', 'pancreas',
  'pelvis', 'ppe', 'process', 'prognosis', 'scissors', 'series', 'species',
  'status', 'stress', 'tongs', 'tweezers',
]);

const IRREGULAR_SINGULARS: Readonly<Record<string, string>> = Object.freeze({
  accessories: 'accessory',
  assemblies: 'assembly',
  batteries: 'battery',
  cavities: 'cavity',
  criteria: 'criterion',
  data: 'datum',
  extremities: 'extremity',
  glasses: 'glass',
  indices: 'index',
  knives: 'knife',
  leaves: 'leaf',
  matrices: 'matrix',
  men: 'man',
  people: 'person',
  personnel: 'personnel',
  shelves: 'shelf',
  valves: 'valve',
  women: 'woman',
});

const ABBREV_EXPANSIONS: Readonly<Record<string, string>> = Object.freeze({
  approx: 'approximately',
  cal: 'calibration',
  equip: 'equipment',
  insp: 'inspector',
  inst: 'instrument',
  max: 'maximum',
  min: 'minimum',
  op: 'operator',
  proc: 'procedure',
  spec: 'specification',
  specs: 'specification',
  steril: 'sterilization',
  tech: 'technician',
  temp: 'temperature',
  vol: 'volume',
});

/** Matches alphanumeric model/lot/part codes and numeric+unit tokens that must stay intact. */
const CODE_TOKEN_RE = /^(?:[a-z]{1,6}[-_/]\d[\w.-]*|[a-z]*\d[\w.-]*)$/iu;
const PURE_ALPHA_HYPHEN_RE = /^[\p{L}]+(?:-[\p{L}]+)+$/u;
const STOP_ENTITY_PREFIX_RE = /^(?:the|a|an|this|that|these|those|each|every|any|all)\s+/iu;

/** Singularize a pure alphabetic English word without corrupting technical invariants or codes. */
function singularizeToken(word: string): string {
  if (word.length <= 3 || /\d/u.test(word) || INVARIANT_PLURALS.has(word)) return word;
  const irr = IRREGULAR_SINGULARS[word];
  if (irr) return irr;
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (/(?:ches|shes|xes|zzes|sses)$/u.test(word) && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('ves') && word.length > 4) {
    // Handle `valves`/`gloves`/`sleeves`/`knives` cleanly.
    if (/(?:alves|loves|eeves|urves|erves)$/u.test(word)) return word.slice(0, -1);
    return word.slice(0, -3) + 'f';
  }
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is')) {
    return word.slice(0, -1);
  }
  return word;
}

/**
 * Canonicalize an entity surface string via Unicode NFKC, whitespace/punctuation cleanup,
 * hyphen/plural folding, and abbreviation expansion, while STRICTLY preserving distinct
 * alphanumeric codes, model/lot IDs, and numeric dimensions (`Model A-100` != `Model A-200`,
 * `10mm wrench` != `12mm wrench`).
 */
export function normalizeEntity(
  surface: string,
  entityType: CanonicalEntityKind = 'GENERIC',
): NormalizedEntity {
  const nfkc = surface.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  const stripped = nfkc.replace(STOP_ENTITY_PREFIX_RE, '').replace(/^[,.;:!?()[\]"'“”‘’]+|[,.;:!?()[\]"'“”‘’]+$/gu, '');
  if (!stripped) {
    return {
      raw: surface,
      canonical: '',
      key: entityType === 'GENERIC' ? '' : `${entityType}:`,
      kind: entityType,
      preservedCodes: [],
    };
  }

  const rawTokens = stripped.split(/\s+/u);
  const preservedCodes: string[] = [];
  const normalizedTokens: string[] = [];

  for (const rawTok of rawTokens) {
    // Trim outer non-alphanumeric punctuation while keeping internal hyphens/dots/slashes.
    const clean = rawTok.replace(/^[^\p{L}\p{N}°%µ]+|[^\p{L}\p{N}°%µ]+$/gu, '');
    if (!clean) continue;

    // 1. Preserve exact alphanumeric codes / model IDs / lot numbers / dimensions.
    if (CODE_TOKEN_RE.test(clean)) {
      const codeNorm = clean.toLowerCase();
      preservedCodes.push(clean);
      normalizedTokens.push(codeNorm);
      continue;
    }

    const lower = clean.toLowerCase();

    // 2. Fold pure-letter compound hyphens (`re-use` -> `reuse`, `single-use` -> `single use`).
    if (PURE_ALPHA_HYPHEN_RE.test(lower)) {
      if (lower === 're-use' || lower === 're-used' || lower === 're-usable') {
        normalizedTokens.push(lower.replace('-', ''));
      } else {
        for (const part of lower.split('-')) {
          if (part) normalizedTokens.push(singularizeToken(ABBREV_EXPANSIONS[part] ?? part));
        }
      }
      continue;
    }

    // 3. Expand known technical abbreviations (when not an acronym with digits) and fold plurals.
    const noDot = lower.replace(/\.+$/u, '');
    const expanded = ABBREV_EXPANSIONS[noDot] ?? noDot;
    normalizedTokens.push(singularizeToken(expanded));
  }

  const canonical = normalizedTokens.join(' ').trim();
  const key = entityType === 'GENERIC' ? canonical : `${entityType}:${canonical}`;
  return {
    raw: surface,
    canonical,
    key,
    kind: entityType,
    preservedCodes,
  };
}

/* -------------------------------------------------------------------------- */
/* SI Base Unit Canonicalization                                              */
/* -------------------------------------------------------------------------- */

interface UnitSpec {
  dimension: QuantityDimension;
  siUnit: CanonicalSiUnit;
  toSi: (v: number) => number;
  deltaToSi: (d: number) => number;
}

const UNIT_SPECS: Readonly<Record<string, UnitSpec>> = (() => {
  const linear = (dimension: QuantityDimension, siUnit: CanonicalSiUnit, factor: number): UnitSpec => ({
    dimension,
    siUnit,
    toSi: (v) => v * factor,
    deltaToSi: (d) => Math.abs(d) * factor,
  });

  const degC: UnitSpec = {
    dimension: 'temperature',
    siUnit: '°C',
    toSi: (v) => v,
    deltaToSi: (d) => Math.abs(d),
  };
  const degF: UnitSpec = {
    dimension: 'temperature',
    siUnit: '°C',
    toSi: (v) => ((v - 32) * 5) / 9,
    deltaToSi: (d) => (Math.abs(d) * 5) / 9,
  };
  const kelvin: UnitSpec = {
    dimension: 'temperature',
    siUnit: '°C',
    toSi: (v) => v - 273.15,
    deltaToSi: (d) => Math.abs(d),
  };

  const map: Record<string, UnitSpec> = {
    // Time -> s
    ms: linear('time', 's', 1e-3),
    msec: linear('time', 's', 1e-3),
    millisecond: linear('time', 's', 1e-3),
    milliseconds: linear('time', 's', 1e-3),
    s: linear('time', 's', 1),
    sec: linear('time', 's', 1),
    secs: linear('time', 's', 1),
    second: linear('time', 's', 1),
    seconds: linear('time', 's', 1),
    min: linear('time', 's', 60),
    mins: linear('time', 's', 60),
    minute: linear('time', 's', 60),
    minutes: linear('time', 's', 60),
    h: linear('time', 's', 3600),
    hr: linear('time', 's', 3600),
    hrs: linear('time', 's', 3600),
    hour: linear('time', 's', 3600),
    hours: linear('time', 's', 3600),
    d: linear('time', 's', 86400),
    day: linear('time', 's', 86400),
    days: linear('time', 's', 86400),

    // Length -> m
    'µm': linear('length', 'm', 1e-6),
    um: linear('length', 'm', 1e-6),
    micron: linear('length', 'm', 1e-6),
    microns: linear('length', 'm', 1e-6),
    micrometer: linear('length', 'm', 1e-6),
    micrometers: linear('length', 'm', 1e-6),
    mm: linear('length', 'm', 1e-3),
    millimeter: linear('length', 'm', 1e-3),
    millimeters: linear('length', 'm', 1e-3),
    millimetre: linear('length', 'm', 1e-3),
    millimetres: linear('length', 'm', 1e-3),
    cm: linear('length', 'm', 1e-2),
    centimeter: linear('length', 'm', 1e-2),
    centimeters: linear('length', 'm', 1e-2),
    centimetre: linear('length', 'm', 1e-2),
    centimetres: linear('length', 'm', 1e-2),
    m: linear('length', 'm', 1),
    meter: linear('length', 'm', 1),
    meters: linear('length', 'm', 1),
    metre: linear('length', 'm', 1),
    metres: linear('length', 'm', 1),
    km: linear('length', 'm', 1000),
    in: linear('length', 'm', 0.0254),
    inch: linear('length', 'm', 0.0254),
    inches: linear('length', 'm', 0.0254),
    ft: linear('length', 'm', 0.3048),
    foot: linear('length', 'm', 0.3048),
    feet: linear('length', 'm', 0.3048),

    // Mass -> g
    'µg': linear('mass', 'g', 1e-6),
    ug: linear('mass', 'g', 1e-6),
    mcg: linear('mass', 'g', 1e-6),
    mg: linear('mass', 'g', 1e-3),
    milligram: linear('mass', 'g', 1e-3),
    milligrams: linear('mass', 'g', 1e-3),
    g: linear('mass', 'g', 1),
    gm: linear('mass', 'g', 1),
    gram: linear('mass', 'g', 1),
    grams: linear('mass', 'g', 1),
    kg: linear('mass', 'g', 1000),
    kilogram: linear('mass', 'g', 1000),
    kilograms: linear('mass', 'g', 1000),
    oz: linear('mass', 'g', 28.349523125),
    lb: linear('mass', 'g', 453.59237),
    lbs: linear('mass', 'g', 453.59237),

    // Volume -> mL
    'µl': linear('volume', 'mL', 1e-3),
    ul: linear('volume', 'mL', 1e-3),
    ml: linear('volume', 'mL', 1),
    cc: linear('volume', 'mL', 1),
    milliliter: linear('volume', 'mL', 1),
    milliliters: linear('volume', 'mL', 1),
    millilitre: linear('volume', 'mL', 1),
    millilitres: linear('volume', 'mL', 1),
    l: linear('volume', 'mL', 1000),
    liter: linear('volume', 'mL', 1000),
    liters: linear('volume', 'mL', 1000),
    litre: linear('volume', 'mL', 1000),
    litres: linear('volume', 'mL', 1000),

    // Temperature -> °C
    '°c': degC,
    'deg c': degC,
    'deg. c': degC,
    celsius: degC,
    '°f': degF,
    'deg f': degF,
    'deg. f': degF,
    fahrenheit: degF,
    k: kelvin,
    kelvin,

    // Pressure -> kPa
    pa: linear('pressure', 'kPa', 1e-3),
    kpa: linear('pressure', 'kPa', 1),
    mpa: linear('pressure', 'kPa', 1000),
    bar: linear('pressure', 'kPa', 100),
    mbar: linear('pressure', 'kPa', 0.1),
    hpa: linear('pressure', 'kPa', 0.1),
    psi: linear('pressure', 'kPa', 6.894757293),
    mmhg: linear('pressure', 'kPa', 0.133322368),
    torr: linear('pressure', 'kPa', 0.133322368),

    // Torque -> Nm
    nm: linear('torque', 'Nm', 1),
    'n·m': linear('torque', 'Nm', 1),
    'n-m': linear('torque', 'Nm', 1),
    'n m': linear('torque', 'Nm', 1),
    ncm: linear('torque', 'Nm', 0.01),
    'n·cm': linear('torque', 'Nm', 0.01),
    mnm: linear('torque', 'Nm', 1e-3),
    'in-lb': linear('torque', 'Nm', 0.112984829),
    'in·lb': linear('torque', 'Nm', 0.112984829),
    'lbf-in': linear('torque', 'Nm', 0.112984829),
    'ft-lb': linear('torque', 'Nm', 1.355817948),
    'ft·lb': linear('torque', 'Nm', 1.355817948),
    'lbf-ft': linear('torque', 'Nm', 1.355817948),

    // Speed -> rpm
    rpm: linear('speed', 'rpm', 1),
    'rev/min': linear('speed', 'rpm', 1),
    'r/min': linear('speed', 'rpm', 1),
    rps: linear('speed', 'rpm', 60),

    // Percentage -> %
    '%': linear('percentage', '%', 1),
    pct: linear('percentage', '%', 1),
    percent: linear('percentage', '%', 1),
  };

  return Object.freeze(map);
})();

function lookupUnit(rawUnit: string): UnitSpec | undefined {
  const trimmed = rawUnit.normalize('NFKC').trim();
  // Guard lowercase standalone `l` or `k` or `d` to avoid false positives on prose letters.
  if (trimmed === 'l' || trimmed === 'k' || trimmed === 'd') return undefined;
  const key = trimmed.toLowerCase().replace(/\s+/gu, ' ').replace(/\.$/u, '');
  return UNIT_SPECS[key];
}

function parseComparator(rawComp?: string): QuantityComparator {
  if (!rawComp) return '=';
  const c = rawComp.toLowerCase().replace(/\s+/gu, ' ').trim();
  if (c === '<=' || c === '≤' || c === 'at most' || c === 'no more than' || c === 'not more than' || c === 'max' || c === 'maximum' || c === 'no later than' || c === 'not later than') {
    return '<=';
  }
  if (c === '<' || c === 'below' || c === 'under' || c === 'less than') return '<';
  if (c === '>=' || c === '≥' || c === 'at least' || c === 'no less than' || c === 'not less than' || c === 'min' || c === 'minimum') {
    return '>=';
  }
  if (c === '>' || c === 'above' || c === 'over' || c === 'more than' || c === 'exceeds' || c === 'greater than') {
    return '>';
  }
  if (c === '≈' || c === '~' || c === 'approx' || c === 'approx.' || c === 'approximately') {
    return 'approx';
  }
  return '=';
}

const UNIT_ALTERNATION =
  '°[CF]|deg\\.?\\s*[CF]|celsius|fahrenheit|kelvin|milliseconds?|msec|ms|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|micrometers?|microns?|µm|um|millimet(?:er|re)s?|mm|centimet(?:er|re)s?|cm|met(?:er|re)s?|km|inches|inch|feet|foot|ft|mcg|µg|ug|milligrams?|mg|kilograms?|kg|grams?|gm|lbs?|oz|µL|uL|millilit(?:er|re)s?|mL|ml|cc|lit(?:er|re)s?|L|kPa|MPa|mbar|hPa|bar|psi|mmHg|torr|Pa|N[·-]m|N\\s+m|Nm|N·?cm|mNm|in[·-]lb|ft[·-]lb|lbf-(?:in|ft)|rev\\/min|r\\/min|rpm|rps|percent|pct|%|K|s|m|g|h';

const QUANTITY_RE = new RegExp(
  `(?:(<=|>=|[<>≤≥=≈~]|\\b(?:at\\s+least|at\\s+most|no\\s+more\\s+than|not\\s+more\\s+than|no\\s+less\\s+than|not\\s+less\\s+than|no\\s+later\\s+than|minimum|maximum|max|min|below|under|above|over|approx\\.?|approximately|between)\\b)\\s*)?` +
    `([+-]?\\d+(?:[.,]\\d+)?)` +
    `(?:\\s*(?:(±|\\+\\/-)\\s*(\\d+(?:[.,]\\d+)?)|(?:[-–—]|\\bto\\b|\\band\\b)\\s*([+-]?\\d+(?:[.,]\\d+)?)))?` +
    `\\s*(${UNIT_ALTERNATION})(?![\\p{L}\\p{N}])`,
  'giu',
);

function parseNum(raw: string): number {
  return Number.parseFloat(raw.replace(',', '.'));
}

/**
 * Extract all canonicalized SI quantities from a text passage with exact UTF-16 offsets.
 */
export function extractQuantities(text: string): CanonicalQuantity[] {
  const nfkc = text.normalize('NFKC');
  const results: CanonicalQuantity[] = [];
  const re = new RegExp(QUANTITY_RE.source, QUANTITY_RE.flags);
  let m: RegExpExecArray | null;

  while ((m = re.exec(nfkc)) !== null) {
    const rawComp = m[1];
    const v1 = parseNum(m[2]);
    const tolOp = m[3];
    const tolRaw = m[4];
    const v2Raw = m[5];
    const rawUnit = m[6];

    if (!Number.isFinite(v1)) continue;
    // Guard against matching plain text numbers inside words/codes (e.g., `ISO-13485` followed by `m`).
    if (m.index > 0 && /[\p{L}-]/u.test(nfkc[m.index - 1]) && !rawComp) {
      // Allow negative numbers or leading space/punctuation; skip `A-100m` part codes unless unit is explicit.
      if (/[A-Za-z]-$/u.test(nfkc.slice(Math.max(0, m.index - 2), m.index))) continue;
    }

    const spec = lookupUnit(rawUnit);
    if (!spec) continue;

    // Avoid matching `and` as a range connector unless `between` preceded it.
    if (v2Raw !== undefined && /\band\b/iu.test(m[0]) && !rawComp?.toLowerCase().includes('between')) {
      continue;
    }

    const si1 = spec.toSi(v1);
    let comparator: QuantityComparator = parseComparator(rawComp);
    let siValue = si1;
    let value = v1;
    let minSiValue = si1;
    let maxSiValue = si1;
    let toleranceSi: number | undefined;

    if (tolOp && tolRaw) {
      const tol = parseNum(tolRaw);
      toleranceSi = spec.deltaToSi(tol);
      minSiValue = si1 - toleranceSi;
      maxSiValue = si1 + toleranceSi;
      comparator = 'range';
    } else if (v2Raw !== undefined) {
      const v2 = parseNum(v2Raw);
      const si2 = spec.toSi(v2);
      minSiValue = Math.min(si1, si2);
      maxSiValue = Math.max(si1, si2);
      siValue = (minSiValue + maxSiValue) * 0.5;
      value = (v1 + v2) * 0.5;
      comparator = 'range';
    } else if (comparator === '<' || comparator === '<=') {
      minSiValue = -Infinity;
      maxSiValue = si1;
    } else if (comparator === '>' || comparator === '>=') {
      minSiValue = si1;
      maxSiValue = Infinity;
    } else if (comparator === 'approx') {
      const margin = Math.max(1e-6, Math.abs(si1) * 0.1);
      minSiValue = si1 - margin;
      maxSiValue = si1 + margin;
    }

    results.push({
      raw: m[0].trim(),
      dimension: spec.dimension,
      value,
      unit: rawUnit.trim(),
      siValue,
      siUnit: spec.siUnit,
      comparator,
      minSiValue,
      maxSiValue,
      ...(toleranceSi !== undefined && { toleranceSi }),
      start: m.index,
      end: m.index + m[0].length,
    });
  }

  return results;
}

/**
 * Canonicalize a single quantitative expression string (e.g., `"2 min"` -> `120 s`,
 * `"121 °C"` -> `121 °C`, `"249.8 °F"` -> `121 °C`, `"15 ± 2 min"` -> `[780, 1020] s`).
 * Returns `null` if no recognized numeric quantity + unit is found.
 */
export function canonicalizeQuantity(rawText: string): CanonicalQuantity | null {
  const found = extractQuantities(rawText);
  return found[0] ?? null;
}

/* -------------------------------------------------------------------------- */
/* Heterogeneous Cross-Document Entity Graph & Personalized PageRank          */
/* -------------------------------------------------------------------------- */

const INLINE_LABEL_RE = /^([^:：=]{2,48}?)\s*[:：=]\s*(.+)$/u;

const ACTION_STEM_MAP: Readonly<Record<string, string>> = Object.freeze({
  applied: 'apply',
  applying: 'apply',
  applies: 'apply',
  cleaned: 'clean',
  cleaning: 'clean',
  cleans: 'clean',
  closed: 'close',
  closing: 'close',
  closes: 'close',
  dried: 'dry',
  drying: 'dry',
  dries: 'dry',
  heated: 'heat',
  heating: 'heat',
  heats: 'heat',
  immersed: 'immerse',
  immersing: 'immerse',
  opened: 'open',
  opening: 'open',
  opens: 'open',
  reprocessed: 'reprocess',
  reprocessing: 'reprocess',
  reused: 'reuse',
  reusing: 'reuse',
  reuses: 'reuse',
  rinsed: 'rinse',
  rinsing: 'rinse',
  rinses: 'rinse',
  sealed: 'seal',
  sealing: 'seal',
  seals: 'seal',
  sterilized: 'sterilize',
  sterilizing: 'sterilize',
  sterilizes: 'sterilize',
  submerged: 'submerge',
  submerging: 'submerge',
  tightened: 'tighten',
  tightening: 'tighten',
  tightens: 'tighten',
  used: 'use',
  using: 'use',
  uses: 'use',
  verified: 'verify',
  verifying: 'verify',
  verifies: 'verify',
});

const CLAUSE_STOP_WORDS = new Set<string>([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as',
  'is', 'are', 'be', 'been', 'being', 'must', 'shall', 'should', 'may', 'can', 'will',
  'do', 'does', 'did', 'not', 'never', 'no', 'don', 'dont', 'prohibited', 'forbidden',
  'contraindicated', 'avoid', 'avoided', 'instead', 'and', 'or', 'but', 'if', 'when',
  'then', 'after', 'before', 'during', 'directly', 'immediately', 'strictly', 'only',
  'all', 'each', 'every', 'this', 'that', 'these', 'those', 'it', 'its', 'per', 'via',
]);

function normalizeVerbStem(word: string): string {
  const lower = word.toLowerCase().replace(/^re-use/u, 'reuse');
  if (ACTION_STEM_MAP[lower]) return ACTION_STEM_MAP[lower];
  if (lower.length > 4 && lower.endsWith('ed') && !lower.endsWith('eed')) {
    return lower.slice(0, -2);
  }
  if (lower.length > 5 && lower.endsWith('ing')) {
    return lower.slice(0, -3);
  }
  if (lower.length > 4 && lower.endsWith('s') && !lower.endsWith('ss')) {
    return lower.slice(0, -1);
  }
  return lower;
}

/** Extract meaningful canonical content terms from a clause for topic alignment. */
function extractTopicTokens(text: string): Set<string> {
  const out = new Set<string>();
  const words = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];
  for (const w of words) {
    if (w.length < 3 || /^\d+$/u.test(w) || CLAUSE_STOP_WORDS.has(w)) continue;
    if (UNIT_SPECS[w]) continue;
    const norm = normalizeEntity(w);
    const stem = normalizeVerbStem(norm.canonical || w);
    if (stem.length >= 3 && !CLAUSE_STOP_WORDS.has(stem)) {
      out.add(stem);
    }
  }
  return out;
}

interface QuantityMentionRecord {
  sourceId: string;
  sourceName: string;
  blockId: string;
  page: number;
  quote: string;
  assertionStatus: AssertionStatus;
  quantity: CanonicalQuantity;
  /** Normalized topic tokens co-occurring with this quantity (label/action/object/stage). */
  topics: Set<string>;
  /** Explicit key/parameter label if from `Label: Value` or table column header. */
  explicitLabel?: string;
}

interface PolarityMentionRecord {
  sourceId: string;
  sourceName: string;
  blockId: string;
  page: number;
  quote: string;
  status: 'PRESENT_MANDATORY' | 'NEGATED_PROHIBITED';
  /** Canonical normalized directive signature keys (e.g. `reuse cartridge`, `direct heat`). */
  keys: string[];
  actionStems: Set<string>;
  topicTokens: Set<string>;
  entityNodeIds: string[];
}

const PROHIBITED_VERB_RE =
  /\b(?:do\s+not|don['’]t|never|must\s+not|shall\s+not|should\s+not|avoid|refrain\s+from|prohibited\s+from|forbidden\s+to)\s+(?:be\s+)?([a-z][a-z-]{2,})\b/giu;

const GENERIC_ACTION_STEMS = new Set<string>(['use', 'allow', 'perform', 'apply']);

/**
 * Deterministic Personalized PageRank over a heterogeneous graph via power iteration.
 * Handles dangling nodes by redistributing their mass along personalization vector `v`,
 * ensuring exact probability conservation (`sum(pr) === 1.0`).
 */
function runPersonalizedPageRank(
  nodes: readonly EntityGraphNode[],
  edges: readonly EntityGraphEdge[],
  personalizationNodeIds?: readonly string[],
  iterations = 15,
  damping = 0.85,
): Float64Array {
  const N = nodes.length;
  if (N === 0) return new Float64Array(0);

  const idxById = new Map<string, number>();
  for (let i = 0; i < N; i++) idxById.set(nodes[i].id, i);

  // Build weighted adjacency list (forward weight 1.0, reverse propagation 0.45 so
  // entity hubs receive flow from documents/stages and propagate back cleanly).
  const outNeighbors: { to: number; w: number }[][] = Array.from({ length: N }, () => []);
  const outWeightSum = new Float64Array(N);

  for (const e of edges) {
    const u = idxById.get(e.from);
    const v = idxById.get(e.to);
    if (u === undefined || v === undefined || u === v) continue;
    const w = Math.max(0.05, e.weight);
    outNeighbors[u].push({ to: v, w });
    outWeightSum[u] += w;
    const revW = w * 0.45;
    outNeighbors[v].push({ to: u, w: revW });
    outWeightSum[v] += revW;
  }

  // Personalization vector v (sums to 1.0).
  const pers = new Float64Array(N);
  const validSeeds = (personalizationNodeIds ?? []).filter((id) => idxById.has(id));
  if (validSeeds.length > 0) {
    const share = 1 / validSeeds.length;
    for (const id of validSeeds) pers[idxById.get(id)!] += share;
  } else {
    pers.fill(1 / N);
  }

  let pr = new Float64Array(pers);
  let nextPr = new Float64Array(N);
  const d = Math.max(0.05, Math.min(0.99, damping));
  const steps = Math.max(1, iterations);

  for (let iter = 0; iter < steps; iter++) {
    nextPr.fill(0);
    let danglingMass = 0;
    for (let u = 0; u < N; u++) {
      const rankU = pr[u];
      const denom = outWeightSum[u];
      if (denom <= 0) {
        danglingMass += rankU;
        continue;
      }
      const contrib = (d * rankU) / denom;
      for (const edge of outNeighbors[u]) {
        nextPr[edge.to] += contrib * edge.w;
      }
    }
    const teleportBase = 1 - d + d * danglingMass;
    for (let i = 0; i < N; i++) {
      nextPr[i] += teleportBase * pers[i];
    }
    const tmp = pr;
    pr = nextPr;
    nextPr = tmp;
  }

  // Final normalization guard against floating-point drift.
  let sum = 0;
  for (let i = 0; i < N; i++) sum += pr[i];
  if (sum > 0) {
    for (let i = 0; i < N; i++) pr[i] /= sum;
  }
  return pr;
}

/** Check whether two canonical SI quantity intervals `[minA, maxA]` and `[minB, maxB]` conflict. */
function checkQuantityIntervalConflict(
  a: CanonicalQuantity,
  b: CanonicalQuantity,
  relTol: number,
): { conflicts: boolean; corroborates: boolean; deltaSi: number } {
  const scale = Math.max(1e-6, Math.abs(a.siValue), Math.abs(b.siValue));
  const eps = Math.max(1e-4, scale * relTol);

  const aLo = a.minSiValue - eps;
  const aHi = a.maxSiValue + eps;
  const bLo = b.minSiValue - eps;
  const bHi = b.maxSiValue + eps;

  // Intervals overlap within tolerance -> consistent / corroborating.
  if (aLo <= bHi && bLo <= aHi) {
    return {
      conflicts: false,
      corroborates: true,
      deltaSi: Math.abs(a.siValue - b.siValue),
    };
  }

  const gap = aHi < bLo ? b.minSiValue - a.maxSiValue : a.minSiValue - b.maxSiValue;
  return {
    conflicts: true,
    corroborates: false,
    deltaSi: Math.max(Math.abs(gap), Math.abs(a.siValue - b.siValue)),
  };
}

/**
 * Build a typed heterogeneous cross-document entity graph (`document`, `stage`, `entity`,
 * `table` nodes; `MENTIONS`, `REQUIRES_TOOL`, `OWNED_BY_ACTOR`, `PROHIBITS`,
 * `CONSTRAINS_METRIC`, `CORROBORATES`, `CONTRADICTS` edges), compute deterministic
 * Personalized PageRank centrality, pairwise document entity Jaccard overlap, and
 * cross-document quantitative + polarity contradictions.
 */
export function buildHeterogeneousEntityGraph(
  sources: readonly WorkflowSource[],
  options: EntityGraphOptions = {},
): HeterogeneousEntityGraph {
  const nodeMap = new Map<string, EntityGraphNode>();
  const edges: EntityGraphEdge[] = [];
  const docEntityKeys = new Map<string, Set<string>>();
  const quantityMentions: QuantityMentionRecord[] = [];
  const polarityMentions: PolarityMentionRecord[] = [];

  const upsertNode = (
    id: string,
    kind: EntityGraphNodeKind,
    label: string,
    extra?: { canonicalKey?: string; entityKind?: CanonicalEntityKind; sourceId?: string; alias?: string },
  ): EntityGraphNode => {
    let node = nodeMap.get(id);
    if (!node) {
      node = {
        id,
        kind,
        label,
        ...(extra?.canonicalKey && { canonicalKey: extra.canonicalKey }),
        ...(extra?.entityKind && { entityKind: extra.entityKind }),
        sourceIds: extra?.sourceId ? [extra.sourceId] : [],
        aliases: extra?.alias ? [extra.alias] : [label],
        mentionCount: 1,
        pageRank: 0,
      };
      nodeMap.set(id, node);
    } else {
      node.mentionCount++;
      if (extra?.sourceId && !node.sourceIds.includes(extra.sourceId)) {
        node.sourceIds.push(extra.sourceId);
      }
      if (extra?.alias && !node.aliases.includes(extra.alias)) {
        node.aliases.push(extra.alias);
      }
    }
    return node;
  };

  const addEdge = (edge: EntityGraphEdge) => {
    edges.push(edge);
  };

  // 1. Register Document nodes and optional Stage nodes from ProcessGraph.
  for (const src of sources) {
    const docNodeId = `doc:${src.id}`;
    upsertNode(docNodeId, 'document', src.name, { sourceId: src.id });
    docEntityKeys.set(src.id, new Set<string>());
  }

  if (options.graph) {
    for (const stage of options.graph.stages) {
      const stageNodeId = `stage:${stage.id}`;
      const srcIds = [...new Set(stage.citations.map((c) => c.sourceId))];
      const stageNode = upsertNode(stageNodeId, 'stage', stage.title, {
        sourceId: srcIds[0],
      });
      for (const sid of srcIds) {
        if (!stageNode.sourceIds.includes(sid)) stageNode.sourceIds.push(sid);
        if (nodeMap.has(`doc:${sid}`)) {
          addEdge({ from: `doc:${sid}`, to: stageNodeId, kind: 'MENTIONS', weight: 1.0, sourceId: sid });
        }
      }
      // Link explicit instruments/actions/duration on the stage to canonical entity nodes.
      if (stage.row.instruments) {
        for (const piece of stage.row.instruments.split(/[,;/]+/u)) {
          const norm = normalizeEntity(piece, 'OBJECT_TOOL');
          if (!norm.canonical) continue;
          const eId = `ent:${norm.key}`;
          upsertNode(eId, 'entity', norm.canonical, {
            canonicalKey: norm.key,
            entityKind: 'OBJECT_TOOL',
            sourceId: srcIds[0],
            alias: piece.trim(),
          });
          addEdge({ from: stageNodeId, to: eId, kind: 'REQUIRES_TOOL', weight: 1.2, sourceId: srcIds[0] });
          for (const sid of srcIds) docEntityKeys.get(sid)?.add(norm.key);
        }
      }
    }
  }

  // 2. Process every block across every source: CRF spans, assertions, quantities, tables.
  for (const src of sources) {
    const docNodeId = `doc:${src.id}`;
    const srcEnts = docEntityKeys.get(src.id)!;
    let activeTableHeader: readonly string[] | undefined;
    let tableIndex = 0;

    for (let bIdx = 0; bIdx < src.blocks.length; bIdx++) {
      const block: WorkflowBlock = src.blocks[bIdx];
      const blockId = block.id ?? `b${bIdx + 1}`;
      const page = block.page ?? 1;
      const text = (block.text ?? '').trim();
      if (!text) continue;

      let anchorNodeId = docNodeId;

      // Track table nodes and header labels for column-aware quantitative comparison.
      if (block.kind === 'table' || (block.cells && block.cells.length >= 2)) {
        const isHeaderRow =
          block.cells &&
          block.cells.length >= 2 &&
          block.cells.every((c) => !/\d/u.test(c) && c.trim().length > 0 && c.trim().length <= 40);
        if (isHeaderRow) {
          activeTableHeader = block.cells;
          tableIndex++;
          const tblId = `table:${src.id}:p${page}:t${tableIndex}`;
          upsertNode(tblId, 'table', block.cells!.join(' | '), { sourceId: src.id });
          addEdge({ from: docNodeId, to: tblId, kind: 'MENTIONS', weight: 1.0, sourceId: src.id, page });
          anchorNodeId = tblId;
        } else if (tableIndex > 0) {
          anchorNodeId = `table:${src.id}:p${page}:t${tableIndex}`;
          if (!nodeMap.has(anchorNodeId)) {
            upsertNode(anchorNodeId, 'table', `Table ${tableIndex} (p.${page})`, { sourceId: src.id });
            addEdge({ from: docNodeId, to: anchorNodeId, kind: 'MENTIONS', weight: 1.0, sourceId: src.id, page });
          }
        }
      } else {
        activeTableHeader = undefined;
      }

      // Link list/procedure blocks to stage nodes if no ProcessGraph stages were supplied.
      if (!options.graph && (block.role === 'procedure-step' || block.role === 'activity' || block.kind === 'list')) {
        const stId = `stage:${src.id}:${blockId}`;
        upsertNode(stId, 'stage', text.slice(0, 80), { sourceId: src.id });
        addEdge({ from: docNodeId, to: stId, kind: 'MENTIONS', weight: 1.0, sourceId: src.id, page });
        anchorNodeId = stId;
      }

      // Extract inline `Label: Value` parameter context when present.
      const inlineMatch = INLINE_LABEL_RE.exec(text);
      const inlineLabel =
        inlineMatch && !/^(?:warning|caution|note|important|step\s+\d+)/iu.test(inlineMatch[1].trim())
          ? normalizeEntity(inlineMatch[1], 'PARAMETER').canonical
          : undefined;

      // Split into contrastive clauses so opposing directives within a single sentence are modeled accurately!
      const clauses = splitContrastiveClauses(text);
      const effectiveClauses = clauses.length > 0 ? clauses : [{ text, start: 0, end: text.length }];

      for (const clause of effectiveClauses) {
        const assertion = classifyAssertion(clause.text);
        const spans = extractCrfSpans(clause.text);
        const quantities = extractQuantities(clause.text);

        const clauseActions: string[] = [];
        const clauseObjects: string[] = [];
        const clauseEntityNodeIds: string[] = [];

        for (const span of spans) {
          const norm = normalizeEntity(span.text, span.label);
          if (!norm.canonical) continue;

          const entId = `ent:${norm.key}`;
          upsertNode(entId, 'entity', norm.canonical, {
            canonicalKey: norm.key,
            entityKind: span.label,
            sourceId: src.id,
            alias: span.text,
          });
          srcEnts.add(norm.key);
          clauseEntityNodeIds.push(entId);

          let edgeKind: EntityGraphEdgeKind = 'MENTIONS';
          if (span.label === 'OBJECT_TOOL') edgeKind = 'REQUIRES_TOOL';
          else if (span.label === 'ACTOR') edgeKind = 'OWNED_BY_ACTOR';
          else if (span.label === 'METRIC_TIME') edgeKind = 'CONSTRAINS_METRIC';
          else if (span.label === 'HAZARD_PROHIBITION' || assertion.status === 'NEGATED_PROHIBITED') {
            edgeKind = 'PROHIBITS';
          }

          addEdge({
            from: anchorNodeId,
            to: entId,
            kind: edgeKind,
            weight: Math.max(0.4, span.marginalProbability),
            sourceId: src.id,
            page,
            quote: span.text,
          });

          if (span.label === 'ACTION') clauseActions.push(normalizeVerbStem(norm.canonical));
          if (span.label === 'OBJECT_TOOL') clauseObjects.push(norm.canonical);
          if (span.label === 'HAZARD_PROHIBITION') {
            // Also extract normalized action/object tokens from inside prohibition spans
            // so `"Do not reuse cartridges"` aligns cleanly with `"Reuse cartridges"`!
            const subTokens = extractTopicTokens(span.text);
            for (const tok of subTokens) clauseObjects.push(tok);
          }
        }

        // Also register table-cell column labels paired with quantities.
        const clauseTopics = extractTopicTokens(clause.text);
        if (inlineLabel) {
          for (const tok of extractTopicTokens(inlineLabel)) clauseTopics.add(tok);
        }
        if (activeTableHeader && block.cells && block.cells.length === activeTableHeader.length) {
          for (let ci = 0; ci < block.cells.length; ci++) {
            const cellQs = extractQuantities(block.cells[ci]);
            const colLabel = normalizeEntity(activeTableHeader[ci], 'PARAMETER').canonical;
            const rowTopic = normalizeEntity(block.cells[0], 'GENERIC').canonical;
            for (const q of cellQs) {
              const cellTopics = new Set<string>([
                ...extractTopicTokens(colLabel),
                ...extractTopicTokens(rowTopic),
              ]);
              quantityMentions.push({
                sourceId: src.id,
                sourceName: src.name,
                blockId,
                page,
                quote: `${activeTableHeader[ci]}: ${block.cells[ci]}`,
                assertionStatus: assertion.status,
                quantity: q,
                topics: cellTopics,
                explicitLabel: colLabel || undefined,
              });
            }
          }
        } else {
          for (const q of quantities) {
            quantityMentions.push({
              sourceId: src.id,
              sourceName: src.name,
              blockId,
              page,
              quote: clause.text,
              assertionStatus: assertion.status,
              quantity: q,
              topics: clauseTopics,
              explicitLabel: inlineLabel,
            });
          }
        }

        // Record unconditional affirmative / prohibited clauses for polarity contradiction detection.
        if (
          assertion.status === 'PRESENT_MANDATORY' ||
          assertion.status === 'NEGATED_PROHIBITED'
        ) {
          const directiveKeys = new Set<string>();
          for (const a of clauseActions) {
            for (const o of clauseObjects) {
              if (a !== o) directiveKeys.add(`${a}|${o}`);
            }
          }
          // Add canonical content signature for passive/short directives (e.g., `"Direct heat is prohibited"`).
          const sortedTopics = [...clauseTopics].sort();
          if (sortedTopics.length >= 2) {
            for (let i = 0; i < sortedTopics.length; i++) {
              for (let j = i + 1; j < sortedTopics.length; j++) {
                directiveKeys.add(`${sortedTopics[i]}+${sortedTopics[j]}`);
              }
            }
          } else if (sortedTopics.length === 1) {
            directiveKeys.add(`topic:${sortedTopics[0]}`);
          }

          if (directiveKeys.size > 0) {
            const actionStems = new Set<string>(clauseActions);
            PROHIBITED_VERB_RE.lastIndex = 0;
            let pvMatch: RegExpExecArray | null;
            while ((pvMatch = PROHIBITED_VERB_RE.exec(clause.text)) !== null) {
              const stem = normalizeVerbStem(pvMatch[1].toLowerCase());
              if (stem.length >= 3 && !CLAUSE_STOP_WORDS.has(stem)) {
                actionStems.add(stem);
              }
            }
            polarityMentions.push({
              sourceId: src.id,
              sourceName: src.name,
              blockId,
              page,
              quote: clause.text,
              status: assertion.status,
              keys: [...directiveKeys],
              actionStems,
              topicTokens: clauseTopics,
              entityNodeIds: clauseEntityNodeIds,
            });
          }
        }
      }
    }
  }

  // 3. Cross-document Quantitative Contradiction & Corroboration Detection.
  const contradictions: CrossDocContradiction[] = [];
  const seenConflictPairs = new Set<string>();
  const relTol = options.relativeTolerance ?? 0.02;

  const activeQuantities = quantityMentions.filter(
    (q) => q.assertionStatus !== 'HISTORICAL_CONTEXT',
  );

  for (let i = 0; i < activeQuantities.length; i++) {
    const qa = activeQuantities[i];
    for (let j = i + 1; j < activeQuantities.length; j++) {
      const qb = activeQuantities[j];
      if (qa.sourceId === qb.sourceId) continue;
      if (qa.quantity.dimension !== qb.quantity.dimension) continue;

      // Require semantic topic alignment so unrelated durations (e.g. "preheat 10 min" vs "cool 2 min")
      // are NOT falsely flagged, while same-label or shared-action/object parameters ARE compared.
      const labelMatch =
        qa.explicitLabel !== undefined &&
        qb.explicitLabel !== undefined &&
        qa.explicitLabel === qb.explicitLabel;
      const sharedTopics: string[] = [];
      for (const tok of qa.topics) {
        if (qb.topics.has(tok)) sharedTopics.push(tok);
      }
      if (!labelMatch && sharedTopics.length === 0) continue;

      const cmp = checkQuantityIntervalConflict(qa.quantity, qb.quantity, relTol);
      const docA = `doc:${qa.sourceId}`;
      const docB = `doc:${qb.sourceId}`;

      if (cmp.corroborates) {
        addEdge({
          from: docA,
          to: docB,
          kind: 'CORROBORATES',
          weight: 0.8,
          sourceId: qa.sourceId,
          page: qa.page,
          quote: `${qa.quantity.raw} ≈ ${qb.quantity.raw}`,
        });
      } else if (cmp.conflicts) {
        const topicName = labelMatch ? qa.explicitLabel! : sharedTopics.sort().slice(0, 3).join(' ');
        const pairKey = [
          'quant',
          qa.quantity.dimension,
          topicName,
          ...[qa.sourceId, qb.sourceId].sort(),
          qa.quantity.siValue.toFixed(4),
          qb.quantity.siValue.toFixed(4),
        ].join('|');
        if (seenConflictPairs.has(pairKey)) continue;
        seenConflictPairs.add(pairKey);

        contradictions.push({
          id: `conflict-quant-${contradictions.length + 1}`,
          kind: 'quantitative',
          severity: 'critical',
          canonicalKey: `${qa.quantity.dimension}:${topicName}`,
          dimension: qa.quantity.dimension,
          message: `Cross-document ${qa.quantity.dimension} contradiction on "${topicName}": ${qa.sourceName} specifies ${qa.quantity.raw} (${qa.quantity.siValue} ${qa.quantity.siUnit}) vs ${qb.sourceName} specifies ${qb.quantity.raw} (${qb.quantity.siValue} ${qb.quantity.siUnit}).`,
          evidenceA: {
            sourceId: qa.sourceId,
            sourceName: qa.sourceName,
            blockId: qa.blockId,
            page: qa.page,
            quote: qa.quote,
            assertionStatus: qa.assertionStatus,
            quantity: qa.quantity,
          },
          evidenceB: {
            sourceId: qb.sourceId,
            sourceName: qb.sourceName,
            blockId: qb.blockId,
            page: qb.page,
            quote: qb.quote,
            assertionStatus: qb.assertionStatus,
            quantity: qb.quantity,
          },
          deltaSi: cmp.deltaSi,
          siUnit: qa.quantity.siUnit,
        });

        addEdge({
          from: docA,
          to: docB,
          kind: 'CONTRADICTS',
          weight: 1.5,
          sourceId: qa.sourceId,
          page: qa.page,
          quote: `${qa.quantity.raw} vs ${qb.quantity.raw}`,
        });
      }
    }
  }

  // 4. Cross-document Polarity Contradiction Detection (PRESENT_MANDATORY vs NEGATED_PROHIBITED).
  const keyToPolarityMentions = new Map<string, PolarityMentionRecord[]>();
  for (const pm of polarityMentions) {
    for (const k of pm.keys) {
      let bucket = keyToPolarityMentions.get(k);
      if (!bucket) {
        bucket = [];
        keyToPolarityMentions.set(k, bucket);
      }
      bucket.push(pm);
    }
  }

  for (const [key, mentions] of keyToPolarityMentions) {
    if (mentions.length < 2) continue;
    for (let i = 0; i < mentions.length; i++) {
      const ma = mentions[i];
      for (let j = i + 1; j < mentions.length; j++) {
        const mb = mentions[j];
        if (ma.sourceId === mb.sourceId) continue;

        const docPairKey = [ma.sourceId, mb.sourceId].sort().join('|');
        const clausePairKey = [ma.blockId, mb.blockId].sort().join('|');

        if (ma.status === mb.status) {
          addEdge({
            from: `doc:${ma.sourceId}`,
            to: `doc:${mb.sourceId}`,
            kind: 'CORROBORATES',
            weight: 0.6,
            sourceId: ma.sourceId,
            page: ma.page,
            quote: key,
          });
          continue;
        }

        // Guard against distinct actions on the same tool (e.g., "Inspect optical probe" vs
        // "Do not drop optical probe"): when both clauses name explicit non-generic verbs,
        // require at least one shared canonical action stem to declare a polarity contradiction.
        if (ma.actionStems.size > 0 && mb.actionStems.size > 0) {
          let sharesAction = false;
          for (const act of ma.actionStems) {
            if (mb.actionStems.has(act) || GENERIC_ACTION_STEMS.has(act)) {
              sharesAction = true;
              break;
            }
          }
          if (!sharesAction) {
            for (const act of mb.actionStems) {
              if (GENERIC_ACTION_STEMS.has(act)) {
                sharesAction = true;
                break;
              }
            }
          }
          if (!sharesAction) continue;
        }

        // Verify strong topical overlap (>= 2 shared meaningful tokens or exact action|object match)
        // to eliminate spurious collisions on generic single words.
        let overlap = 0;
        for (const tok of ma.topicTokens) {
          if (mb.topicTokens.has(tok)) overlap++;
        }
        const isStrongMatch =
          overlap >= 2 ||
          (overlap === 1 && ma.topicTokens.size <= 2 && mb.topicTokens.size <= 2);
        if (!isStrongMatch) continue;

        const dedupKey = `polarity|${docPairKey}|${clausePairKey}`;
        if (seenConflictPairs.has(dedupKey)) continue;
        seenConflictPairs.add(dedupKey);

        const pos = ma.status === 'PRESENT_MANDATORY' ? ma : mb;
        const neg = ma.status === 'NEGATED_PROHIBITED' ? ma : mb;
        const labelKey = key.replace(/[|+]/gu, ' ');

        contradictions.push({
          id: `conflict-pol-${contradictions.length + 1}`,
          kind: 'polarity',
          severity: 'critical',
          canonicalKey: labelKey,
          message: `Cross-document polarity contradiction on "${labelKey}": ${pos.sourceName} instructs PRESENT_MANDATORY ("${pos.quote}") while ${neg.sourceName} asserts NEGATED_PROHIBITED ("${neg.quote}").`,
          evidenceA: {
            sourceId: pos.sourceId,
            sourceName: pos.sourceName,
            blockId: pos.blockId,
            page: pos.page,
            quote: pos.quote,
            assertionStatus: pos.status,
          },
          evidenceB: {
            sourceId: neg.sourceId,
            sourceName: neg.sourceName,
            blockId: neg.blockId,
            page: neg.page,
            quote: neg.quote,
            assertionStatus: neg.status,
          },
        });

        addEdge({
          from: `doc:${pos.sourceId}`,
          to: `doc:${neg.sourceId}`,
          kind: 'CONTRADICTS',
          weight: 1.8,
          sourceId: pos.sourceId,
          page: pos.page,
          quote: labelKey,
        });
      }
    }
  }

  // 5. Run Deterministic Personalized PageRank (default 15 iterations, d = 0.85).
  const nodes = [...nodeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  const pr = runPersonalizedPageRank(
    nodes,
    edges,
    options.personalizationNodeIds,
    options.pageRankIterations ?? 15,
    options.damping ?? 0.85,
  );
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].pageRank = pr[i];
  }

  const rankedEntities = nodes
    .filter((n) => n.kind === 'entity')
    .sort((a, b) => b.pageRank - a.pageRank || a.id.localeCompare(b.id));

  // 6. Compute pairwise cross-document entity Jaccard overlap matrix.
  const documentOverlap: DocumentOverlapEntry[] = [];
  for (let i = 0; i < sources.length; i++) {
    for (let j = i + 1; j < sources.length; j++) {
      const aId = sources[i].id;
      const bId = sources[j].id;
      const setA = docEntityKeys.get(aId) ?? new Set<string>();
      const setB = docEntityKeys.get(bId) ?? new Set<string>();
      const shared: string[] = [];
      for (const k of setA) {
        if (setB.has(k)) shared.push(k);
      }
      const unionSize = setA.size + setB.size - shared.length;
      documentOverlap.push({
        sourceA: aId,
        sourceB: bId,
        jaccard: unionSize > 0 ? shared.length / unionSize : 0,
        sharedEntityKeys: shared.sort(),
      });
    }
  }

  return {
    nodes,
    edges,
    rankedEntities,
    contradictions,
    documentOverlap,
  };
}
