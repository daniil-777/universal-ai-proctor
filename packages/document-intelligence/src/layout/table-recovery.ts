/**
 * Layer 1 — General-Domain Split-and-Merge Table Recovery, Multi-Page Stitching & Arithmetic Validation.
 *
 * Recovers structured tables from arbitrary documents — borderless, ruled, nested,
 * non-procedural, multi-column, OCR-jittered, AND native structured table blocks
 * (tab/pipe/markdown/HTML/Office cells) — without depending on hardcoded procedural headers.
 *
 * Pipeline stages:
 *   1. Native structured table extraction (`block.cells`, `kind === 'table'`, tab/pipe/markdown rows)
 *      normalized into the exact same `RecoveredTable` schema.
 *   2. Positioned visual table recovery:
 *        a. Row-band clustering (`|cy_a - cy_b| <= max(6, 0.55 * min(h_a, h_b))`)
 *        b. 1D X-projection valley column discovery (excluding wide spanning banners)
 *        c. Non-prose discriminator (separates 2-column prose from 2-column tables)
 *        d. Logical `(rowStart, rowEnd, colStart, colEnd)` grid with `colSpan`,
 *           multi-row hierarchical header composition (`Super > Sub`), and wrapped
 *           multi-line cell merging (preserving every physical `blockId` and union `bbox`).
 *   3. Multi-page table stitching: merges tables across consecutive pages when
 *      column-center drift `<= 0.045` (45/1000) and either headers repeat (deduplicated)
 *      or column data-type signatures match (`cos >= 0.72`).
 *   4. Deterministic arithmetic & structural validation (`validateTableArithmetic`):
 *      locale-aware numeric/currency/percent/unit/range/duration parsing with exact
 *      checks for column sums (`Subtotal`/`Total`/`Grand Total`/`Sum`/`Gesamt`/`Summe`),
 *      horizontal `Qty * Unit Price = Amount`, `Min <= Target <= Max` range inversions,
 *      percentage allocation totals, and procedure duration rollups.
 *
 * Zero Node-only imports; pure ES2022 compatible with Web Workers and Node 24.
 */

import { classifyFieldLabel } from '../fields/labels.ts';
import {
  clamp01,
  cy,
  fromBox1000,
  height,
  isValidBox,
  median,
  medianHeight,
  medianWidth,
  resolveBlockId,
  toBox1000,
  unionBox1000,
  width,
  type Box1000,
  type BoxNormalized,
  type SpatialBlockLike,
} from './coords.ts';
import { detectRunningHeadersFooters } from './xycut.ts';

/** Semantic data type inferred for a recovered table cell. */
export type CellDataType =
  | 'text'
  | 'number'
  | 'currency'
  | 'percent'
  | 'quantity'
  | 'duration'
  | 'range'
  | 'date'
  | 'code'
  | 'empty';

/** Parsed numeric / unit / range representation of a cell value. */
export interface ParsedCellValue {
  dataType: CellDataType;
  numericValue?: number;
  unit?: string;
  /** Canonical base-unit value (seconds for time, mm for length, g for mass, mL for volume, kPa for pressure, °C for temp). */
  canonicalValue?: number;
  canonicalUnit?: string;
  dimension?: 'time' | 'length' | 'mass' | 'volume' | 'temperature' | 'pressure' | 'percent' | 'currency';
  rangeMin?: number;
  rangeMax?: number;
  currency?: string;
}

/** Single logical cell within a `RecoveredTable`, preserving full multi-block provenance. */
export interface RecoveredCell {
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
  text: string;
  isHeader: boolean;
  dataType: CellDataType;
  numericValue?: number;
  unit?: string;
  canonicalValue?: number;
  canonicalUnit?: string;
  dimension?: ParsedCellValue['dimension'];
  rangeMin?: number;
  rangeMax?: number;
  currency?: string;
  page: number;
  /** All contributing physical block IDs (multiple IDs when wrapped multi-line cells merge). */
  blockIds: string[];
  bbox?: BoxNormalized;
  confidence: number;
}

/** Citation entry pointing back to an exact physical block inside a table. */
export interface TableCellCitation {
  page: number;
  blockId: string;
  quote: string;
}

/** Deterministic arithmetic / range / structural check kind. */
export type TableValidationKind =
  | 'column-sum'
  | 'percent-sum'
  | 'row-product'
  | 'min-max-range'
  | 'duration-rollup';

/** Result of a single deterministic table arithmetic or range check. */
export interface TableValidationCheck {
  kind: TableValidationKind;
  status: 'passed' | 'failed';
  severity: 'error' | 'warning' | 'info';
  rowIndex?: number;
  colIndex?: number;
  computedValue: number;
  statedValue: number;
  /** Alias for `computedValue` for blueprint compatibility. */
  expected: number;
  /** Alias for `statedValue` for blueprint compatibility. */
  observed: number;
  delta: number;
  unit?: string;
  message: string;
  /** Deduplicated block IDs of every cell involved in the check. */
  blockIds: string[];
  citations: TableCellCitation[];
}

/** Failed deterministic validation check emitted by `validateTableArithmetic`. */
export interface TableValidationIssue extends TableValidationCheck {
  status: 'failed';
}

/** Physical column interval tracked in normalized `[0, 1]` page coordinates. */
export interface TableColumnInterval {
  colIndex: number;
  left: number;
  right: number;
  center: number;
}

/** Complete recovered logical table across one or more pages. */
export interface RecoveredTable {
  id: string;
  sourceId: string;
  origin: 'visual-split-merge' | 'native-structured';
  pages: number[];
  stitched: boolean;
  repeatedHeaderStripped: boolean;
  rowCount: number;
  headerRowCount: number;
  colCount: number;
  /** Flattened canonical column headers (hierarchical spans joined via ` > `). */
  headers: string[];
  /** Physical column intervals (present for positioned visual tables). */
  columns: TableColumnInterval[];
  cells: RecoveredCell[];
  /** All deterministic arithmetic and range checks (both passed and failed). */
  validations: TableValidationCheck[];
  /** Failed arithmetic/range checks only (`validations.filter(v => v.status === 'failed')`). */
  issues: TableValidationIssue[];
  confidence: number;
}

/** Source-shaped container accepted by `recoverTables`. */
export interface TableSourceLike {
  id?: string;
  sourceId?: string;
  blocks: readonly SpatialBlockLike[];
}

/** Flexible input union accepted by `recoverTables`. */
export type RecoverTablesInput =
  | readonly SpatialBlockLike[]
  | readonly (readonly SpatialBlockLike[])[]
  | readonly TableSourceLike[];

/** Configuration options for `recoverTables`. */
export interface TableRecoveryOptions {
  /** Default source ID when raw blocks or page arrays are passed. Default `'source-1'`. */
  sourceId?: string;
  /** Maximum column-center drift in normalized `[0, 1]` units for multi-page stitching. Default `0.045`. */
  maxStitchCenterDrift?: number;
  /** Minimum column-type profile cosine similarity for headerless multi-page stitching. Default `0.72`. */
  minStitchTypeSimilarity?: number;
  /** Automatically strip cross-page running headers/footers before recovery. Default `true`. */
  ignoreRunningHeadersFooters?: boolean;
  /** Minimum number of rows required to accept a borderless visual table. Default `2`. */
  minTableRows?: number;
}

// ============================================================================
// Locale-Aware Numeric, Currency, Percentage, Unit, Range & Duration Parser
// ============================================================================

const CURRENCY_TOKEN_RE = /(?:€|\$|£|¥|₹|CHF|USD|EUR|GBP|CAD|AUD|JPY|PLN|SEK|NOK|DKK|Rp\.?|IDR)/iu;
const DATE_RE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{2,4})$/iu;
const CODE_RE = /^(?:[A-Z]{1,6}[-_#/.]\d[\w.-]*|\d{2,}[-_/][A-Z0-9-]+|[A-Z]{2,5}\d{2,}[A-Z0-9-]*)$/u;

const UNIT_CONVERSION: Record<
  string,
  { dimension: NonNullable<ParsedCellValue['dimension']>; canonicalUnit: string; toCanonical: (v: number) => number }
> = {
  ms: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 0.001 },
  msec: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 0.001 },
  s: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v },
  sec: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v },
  secs: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v },
  second: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v },
  seconds: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v },
  sek: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v },
  min: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 60 },
  mins: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 60 },
  minute: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 60 },
  minutes: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 60 },
  h: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 3600 },
  hr: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 3600 },
  hrs: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 3600 },
  hour: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 3600 },
  hours: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 3600 },
  std: { dimension: 'time', canonicalUnit: 's', toCanonical: (v) => v * 3600 },

  um: { dimension: 'length', canonicalUnit: 'mm', toCanonical: (v) => v * 0.001 },
  'µm': { dimension: 'length', canonicalUnit: 'mm', toCanonical: (v) => v * 0.001 },
  mm: { dimension: 'length', canonicalUnit: 'mm', toCanonical: (v) => v },
  cm: { dimension: 'length', canonicalUnit: 'mm', toCanonical: (v) => v * 10 },
  m: { dimension: 'length', canonicalUnit: 'mm', toCanonical: (v) => v * 1000 },
  in: { dimension: 'length', canonicalUnit: 'mm', toCanonical: (v) => v * 25.4 },

  ug: { dimension: 'mass', canonicalUnit: 'g', toCanonical: (v) => v * 1e-6 },
  'µg': { dimension: 'mass', canonicalUnit: 'g', toCanonical: (v) => v * 1e-6 },
  mg: { dimension: 'mass', canonicalUnit: 'g', toCanonical: (v) => v * 0.001 },
  g: { dimension: 'mass', canonicalUnit: 'g', toCanonical: (v) => v },
  kg: { dimension: 'mass', canonicalUnit: 'g', toCanonical: (v) => v * 1000 },
  lb: { dimension: 'mass', canonicalUnit: 'g', toCanonical: (v) => v * 453.59237 },

  ul: { dimension: 'volume', canonicalUnit: 'mL', toCanonical: (v) => v * 0.001 },
  'µl': { dimension: 'volume', canonicalUnit: 'mL', toCanonical: (v) => v * 0.001 },
  ml: { dimension: 'volume', canonicalUnit: 'mL', toCanonical: (v) => v },
  l: { dimension: 'volume', canonicalUnit: 'mL', toCanonical: (v) => v * 1000 },

  '°c': { dimension: 'temperature', canonicalUnit: '°C', toCanonical: (v) => v },
  c: { dimension: 'temperature', canonicalUnit: '°C', toCanonical: (v) => v },
  '°f': { dimension: 'temperature', canonicalUnit: '°C', toCanonical: (v) => ((v - 32) * 5) / 9 },
  f: { dimension: 'temperature', canonicalUnit: '°C', toCanonical: (v) => ((v - 32) * 5) / 9 },
  k: { dimension: 'temperature', canonicalUnit: '°C', toCanonical: (v) => v - 273.15 },

  pa: { dimension: 'pressure', canonicalUnit: 'kPa', toCanonical: (v) => v * 0.001 },
  kpa: { dimension: 'pressure', canonicalUnit: 'kPa', toCanonical: (v) => v },
  mpa: { dimension: 'pressure', canonicalUnit: 'kPa', toCanonical: (v) => v * 1000 },
  mbar: { dimension: 'pressure', canonicalUnit: 'kPa', toCanonical: (v) => v * 0.1 },
  bar: { dimension: 'pressure', canonicalUnit: 'kPa', toCanonical: (v) => v * 100 },
  psi: { dimension: 'pressure', canonicalUnit: 'kPa', toCanonical: (v) => v * 6.894757 },
};

/**
 * Parse a locale-aware scalar number supporting US (`1,234.56`), EU (`1.234,56`),
 * Swiss (`1'234.50`), French space-grouped (`1 234,50`), Unicode minus `−`, and
 * accounting parentheses `(125.00)`.
 */
export function parseLocaleNumber(raw: string): number | undefined {
  let s = raw.trim();
  if (!s) return undefined;

  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^−/u, '-').replace(/^\+/u, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1).trim();
  }

  // Strip narrow/regular spaces and Swiss apostrophes used strictly as thousands separators.
  s = s.replace(/(\d)[\s\u00a0\u202f'’](?=\d{3}\b)/gu, '$1');

  if (!/^\d[\d.,]*$/u.test(s)) return undefined;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  let normalized = s;
  if (lastComma !== -1 && lastDot !== -1) {
    // Whichever separator appears last is the decimal separator.
    if (lastComma > lastDot) {
      normalized = s.replace(/\./gu, '').replace(',', '.');
    } else {
      normalized = s.replace(/,/gu, '');
    }
  } else if (lastComma !== -1) {
    const parts = s.split(',');
    if (parts.length > 2) {
      // Multiple commas -> thousands grouping (e.g. 1,234,567).
      if (!parts.slice(1).every((p) => p.length === 3)) return undefined;
      normalized = parts.join('');
    } else {
      const frac = parts[1];
      // Single comma: 3 trailing digits with <=3 leading digits -> thousands (1,250), else decimal (12,50).
      if (frac.length === 3 && parts[0].length >= 1 && parts[0].length <= 3 && parts[0] !== '0') {
        normalized = parts.join('');
      } else {
        normalized = `${parts[0]}.${frac}`;
      }
    }
  } else if (lastDot !== -1) {
    const parts = s.split('.');
    if (parts.length > 2) {
      if (!parts.slice(1).every((p) => p.length === 3)) return undefined;
      normalized = parts.join('');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return undefined;
  return negative ? -num : num;
}

/**
 * Parse a cell's text into a structured semantic `ParsedCellValue` covering
 * currency, percentage, compound/simple duration, numeric ranges (`10–20 mm`,
 * `180 ± 5 °C`), physical unit quantities, dates, alphanumeric codes, and plain numbers.
 */
export function parseCellValue(rawText: string): ParsedCellValue {
  const text = rawText.replace(/\s+/gu, ' ').trim();
  if (!text || text === '-' || text === '—' || text === '–' || /^n\/?a$/iu.test(text)) {
    return { dataType: 'empty' };
  }

  if (DATE_RE.test(text)) {
    return { dataType: 'date' };
  }

  // Compound duration (e.g. "1 h 30 min", "2 min 15 s", "1h 20m").
  const compoundDur = /^(?:(\d+(?:[.,]\d+)?)\s*(?:h|hrs?|hours?|std)\.?\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:min|mins?|minutes?)\.?\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:s|secs?|seconds?|sek)\.?)?$/iu;
  if (/[a-z]/iu.test(text)) {
    const cm = compoundDur.exec(text);
    if (cm && (cm[1] || cm[2] || cm[3])) {
      const hrs = cm[1] ? parseLocaleNumber(cm[1]) ?? 0 : 0;
      const mins = cm[2] ? parseLocaleNumber(cm[2]) ?? 0 : 0;
      const secs = cm[3] ? parseLocaleNumber(cm[3]) ?? 0 : 0;
      const totalSec = hrs * 3600 + mins * 60 + secs;
      if (Number.isFinite(totalSec)) {
        return {
          dataType: 'duration',
          numericValue: totalSec,
          canonicalValue: totalSec,
          unit: 's',
          canonicalUnit: 's',
          dimension: 'time',
        };
      }
    }
  }

  // Clock duration `mm:ss` or `hh:mm:ss` (e.g. "02:30", "01:15:00").
  const clockMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/u.exec(text);
  if (clockMatch) {
    const a = Number(clockMatch[1]);
    const b = Number(clockMatch[2]);
    const c = clockMatch[3] !== undefined ? Number(clockMatch[3]) : undefined;
    const totalSec = c !== undefined ? a * 3600 + b * 60 + c : a * 60 + b;
    return {
      dataType: 'duration',
      numericValue: totalSec,
      canonicalValue: totalSec,
      unit: 's',
      canonicalUnit: 's',
      dimension: 'time',
    };
  }

  // Tolerance range: `180 ± 5 °C` or `10 +/- 0.5 mm`.
  const tolMatch = /^([-−+]?\d[\d.,\s'’]*)\s*(?:±|\+\/-|\+-)\s*(\d[\d.,\s'’]*)\s*([^\d\s][^]*?)?$/u.exec(text);
  if (tolMatch) {
    const center = parseLocaleNumber(tolMatch[1]);
    const tol = parseLocaleNumber(tolMatch[2]);
    if (center !== undefined && tol !== undefined) {
      const unitRaw = tolMatch[3]?.trim();
      const conv = unitRaw ? UNIT_CONVERSION[unitRaw.toLowerCase()] : undefined;
      return {
        dataType: 'range',
        numericValue: center,
        rangeMin: center - Math.abs(tol),
        rangeMax: center + Math.abs(tol),
        unit: unitRaw || undefined,
        canonicalValue: conv ? conv.toCanonical(center) : undefined,
        canonicalUnit: conv?.canonicalUnit,
        dimension: conv?.dimension,
      };
    }
  }

  // Explicit interval range: `10 - 20 mm`, `10–20 °C`, `10..20`, `10 to 20 s`.
  const rangeMatch =
    /^([-−+]?\d[\d.,'’]*)\s*(?:–|—|\.\.|\bto\b|\s-\s|-)\s*([-−+]?\d[\d.,'’]*)\s*(%|°[CF]|µ?[a-zA-Z]{1,6})?$/iu.exec(
      text,
    );
  if (rangeMatch && !DATE_RE.test(text) && !CODE_RE.test(text)) {
    const lo = parseLocaleNumber(rangeMatch[1]);
    const hi = parseLocaleNumber(rangeMatch[2]);
    if (lo !== undefined && hi !== undefined) {
      const unitRaw = rangeMatch[3]?.trim();
      const conv = unitRaw ? UNIT_CONVERSION[unitRaw.toLowerCase()] : undefined;
      return {
        dataType: 'range',
        numericValue: (lo + hi) / 2,
        rangeMin: lo,
        rangeMax: hi,
        unit: unitRaw || undefined,
        canonicalValue: conv ? conv.toCanonical((lo + hi) / 2) : undefined,
        canonicalUnit: conv?.canonicalUnit,
        dimension: conv?.dimension,
      };
    }
  }

  // Percentage: `12.5%`, `45,5 %`.
  const pctMatch = /^([(]?[-−+]?\d[\d.,\s'’]*[)]?)\s*%$/u.exec(text);
  if (pctMatch) {
    const num = parseLocaleNumber(pctMatch[1]);
    if (num !== undefined) {
      return {
        dataType: 'percent',
        numericValue: num,
        canonicalValue: num,
        unit: '%',
        canonicalUnit: '%',
        dimension: 'percent',
      };
    }
  }

  // Currency: prefix (`$1,234.50`, `€ 45,50`, `CHF 1'200.00`, `($40.00)`) or suffix (`1.234,50 €`, `450.00 USD`).
  const currPrefix = /^([(]?[-−+]?)\s*(€|\$|£|¥|₹|CHF|USD|EUR|GBP|CAD|AUD|JPY|PLN|SEK|NOK|DKK|Rp\.?|IDR)\s*([-−+]?\d[\d.,\s\u00a0'’]*[)]?)$/iu.exec(text);
  if (currPrefix) {
    const numStr = `${currPrefix[1]}${currPrefix[3]}`.trim();
    const num = parseLocaleNumber(numStr);
    if (num !== undefined) {
      const currency = currPrefix[2].toUpperCase();
      return {
        dataType: 'currency',
        numericValue: num,
        canonicalValue: num,
        unit: currency,
        canonicalUnit: currency,
        currency,
        dimension: 'currency',
      };
    }
  }
  const currSuffix = /^([(]?[-−+]?\d[\d.,\s\u00a0'’]*[)]?)\s*(€|\$|£|¥|₹|CHF|USD|EUR|GBP|CAD|AUD|JPY|PLN|SEK|NOK|DKK|Rp\.?|IDR)$/iu.exec(text);
  if (currSuffix) {
    const num = parseLocaleNumber(currSuffix[1]);
    if (num !== undefined) {
      const currency = currSuffix[2].toUpperCase();
      return {
        dataType: 'currency',
        numericValue: num,
        canonicalValue: num,
        unit: currency,
        canonicalUnit: currency,
        currency,
        dimension: 'currency',
      };
    }
  }

  // Quantity with physical unit (e.g. `121 °C`, `2.5 bar`, `350 mg`, `12.5 mm`, `24 V DC`).
  const unitMatch = /^([-−+]?\d[\d.,\s'’]*)\s*(°[CF]|µ?[a-zA-Z]{1,7}(?:\/[a-zA-Z]{1,4})?(?:\s+(?:DC|AC))?)$/u.exec(text);
  if (unitMatch) {
    const num = parseLocaleNumber(unitMatch[1]);
    const unitRaw = unitMatch[2].trim();
    if (num !== undefined && !CURRENCY_TOKEN_RE.test(unitRaw)) {
      const baseUnitKey = unitRaw.split(/\s+/u)[0].toLowerCase();
      const conv = UNIT_CONVERSION[baseUnitKey];
      return {
        dataType: conv?.dimension === 'time' ? 'duration' : 'quantity',
        numericValue: num,
        unit: unitRaw,
        canonicalValue: conv ? conv.toCanonical(num) : num,
        canonicalUnit: conv?.canonicalUnit ?? unitRaw,
        dimension: conv?.dimension,
      };
    }
  }

  // Plain scalar number.
  const plainNum = parseLocaleNumber(text);
  if (plainNum !== undefined) {
    return {
      dataType: 'number',
      numericValue: plainNum,
      canonicalValue: plainNum,
    };
  }

  // Alphanumeric identifier/part code (e.g. `PN-4021`, `ISO-13485`, `LOT-99`).
  if (CODE_RE.test(text)) {
    return { dataType: 'code' };
  }

  return { dataType: 'text' };
}

// ============================================================================
// Header & Row Classification Helpers
// ============================================================================

const SUMMARY_ROW_RE =
  /^(?:(?:sub[\s-]?|grand\s+|net\s+|gross\s+|overall\s+|cumulative\s+|cycle\s+)?total(?:\s+(?:amount|cost|price|duration|time|qty|quantity|hours?|mins?))?|sum(?:me|mary)?|gesamt(?:summe|betrag|dauer|zeit)?|somme|totale)\b/iu;
const SUBTOTAL_ROW_RE = /^sub[\s-]?total\b|^zwischensumme\b|^sous[\s-]?total\b/iu;
const ADJUSTMENT_ROW_RE = /^(?:tax|vat|mwst|ust|gst|shipping|freight|handling|discount|rebate|fee)\b/iu;

const HEADER_LEXICON_RE =
  /^(?:item|part(?:\s*(?:no|num|number|id|#))?|sku|code|id|ref|description|desc|component|material|parameter|property|attribute|metric|spec(?:ification)?|value|qty|quantity|count|units?|pcs|unit\s*price|unit\s*cost|price|rate|cost|amount|line\s*total|subtotal|total|min(?:imum)?|max(?:imum)?|target|nom(?:inal)?|tolerance|range|limit|duration|time|hold\s*time|dwell|cycle|status|result|outcome|check|criterion|criteria|step|stage|phase|action|task|instruction|tool|equipment|operator|owner|date|notes?|remarks?|weight|mass|volume|temp(?:erature)?|pressure|voltage|current|power|share|allocation|%|menge|preis|betrag|gesamt|dauer|schritt|étape)\b/iu;

const QTY_HEADER_RE = /\b(?:qty|quantity|count|units?|pcs|pieces|menge|anzahl|quantit[eé])\b/iu;
const UNIT_PRICE_HEADER_RE =
  /\b(?:unit\s*(?:price|cost|rate)|price\s*(?:\/|per)\s*unit|rate|einzelpreis|st[uü]ckpreis|prix\s*unitaire|price|cost)\b/iu;
const AMOUNT_HEADER_RE =
  /\b(?:amount|line\s*total|ext(?:ended)?\s*(?:price|cost|total)|total|subtotal|betrag|gesamt|montant)\b/iu;
const DURATION_HEADER_RE =
  /\b(?:duration|time|hold\s*time|dwell|cycle\s*time|elapsed|dauer|dur[eé]e|mins?|secs?|hours?)\b/iu;
const MIN_HEADER_RE = /\b(?:min(?:imum)?|lower|lsl|low)\b/iu;
const TARGET_HEADER_RE = /\b(?:target|nom(?:inal)?|setpoint|typ(?:ical)?|median|mean|standard)\b/iu;
const MAX_HEADER_RE = /\b(?:max(?:imum)?|upper|usl|high)\b/iu;

function isStructuredValueType(dt: CellDataType): boolean {
  return (
    dt === 'number' ||
    dt === 'currency' ||
    dt === 'percent' ||
    dt === 'quantity' ||
    dt === 'duration' ||
    dt === 'range' ||
    dt === 'date' ||
    dt === 'code'
  );
}

function isNumericComputableType(dt: CellDataType): boolean {
  return (
    dt === 'number' ||
    dt === 'currency' ||
    dt === 'percent' ||
    dt === 'quantity' ||
    dt === 'duration'
  );
}

function rowHasSummaryLabel(cells: readonly { text: string }[]): {
  isSummary: boolean;
  isSubtotal: boolean;
  isAdjustment: boolean;
} {
  for (const cell of cells) {
    const t = cell.text.trim().replace(/[:：]\s*$/u, '');
    if (!t) continue;
    if (SUBTOTAL_ROW_RE.test(t)) {
      return { isSummary: true, isSubtotal: true, isAdjustment: false };
    }
    if (SUMMARY_ROW_RE.test(t)) {
      return { isSummary: true, isSubtotal: false, isAdjustment: false };
    }
    if (ADJUSTMENT_ROW_RE.test(t)) {
      return { isSummary: false, isSubtotal: false, isAdjustment: true };
    }
  }
  return { isSummary: false, isSubtotal: false, isAdjustment: false };
}

// ============================================================================
// Native Structured Table Parser (cells / tab / pipe / markdown)
// ============================================================================

const MD_SEPARATOR_ROW_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/u;

function splitNativeTableRow(block: SpatialBlockLike): string[] | undefined {
  if (block.cells && block.cells.length >= 2) {
    return block.cells.map((c) => c.trim());
  }
  const text = block.text.trim();
  if (!text) return undefined;
  if (MD_SEPARATOR_ROW_RE.test(text)) return []; // explicit markdown separator row (skip)

  if (text.includes('\t')) {
    const parts = text.split('\t').map((p) => p.trim());
    if (parts.length >= 2) return parts;
  }

  if (block.kind === 'table' || (text.includes('|') && (text.startsWith('|') || text.split('|').length >= 3))) {
    const stripped = text.replace(/^\|/u, '').replace(/\|$/u, '');
    const parts = stripped.split('|').map((p) => p.trim());
    if (parts.length >= 2) return parts;
  }

  return undefined;
}

// ============================================================================
// Visual Split-and-Merge Borderless / Ruled Table Recovery
// ============================================================================

interface VisualBlock {
  block: SpatialBlockLike;
  index: number;
  blockId: string;
  page: number;
  box: Box1000;
  parsed: ParsedCellValue;
  confidence: number;
}

interface VisualRow {
  items: VisualBlock[];
  y0: number;
  y1: number;
  cy: number;
}

function clusterVisualRows(items: readonly VisualBlock[]): VisualRow[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const rows: VisualRow[] = [];

  for (const item of sorted) {
    let bestRow: VisualRow | undefined;
    let bestDist = Infinity;
    const ih = Math.max(6, height(item.box));

    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 4); i--) {
      const row = rows[i];
      const rowH = Math.max(6, row.y1 - row.y0);
      const tol = Math.max(6, 0.55 * Math.min(ih, rowH));
      const d = Math.abs(cy(item.box) - row.cy);
      const ovY =
        Math.max(0, Math.min(item.box[3], row.y1) - Math.max(item.box[1], row.y0)) /
        Math.max(1, Math.min(ih, rowH));
      if (d <= tol || ovY >= 0.45) {
        if (d < bestDist) {
          bestDist = d;
          bestRow = row;
        }
      }
    }

    if (bestRow) {
      bestRow.items.push(item);
      bestRow.y0 = Math.min(bestRow.y0, item.box[1]);
      bestRow.y1 = Math.max(bestRow.y1, item.box[3]);
      bestRow.cy = (bestRow.y0 + bestRow.y1) / 2;
    } else {
      rows.push({
        items: [item],
        y0: item.box[1],
        y1: item.box[3],
        cy: cy(item.box),
      });
    }
  }

  for (const row of rows) {
    row.items.sort((a, b) => a.box[0] - b.box[0]);
  }
  rows.sort((a, b) => a.y0 - b.y0);
  return rows;
}

/**
 * Discover column intervals `[left, right]` in `[0, 1000]` space using a 1D X-projection
 * occupancy histogram across body/non-spanning cells.
 */
function discoverColumns1D(
  rows: readonly VisualRow[],
  medH: number,
  extraItems: readonly VisualBlock[] = [],
): { left: number; right: number; center: number }[] {
  const allItems = extraItems.length > 0 ? [...rows.flatMap((r) => r.items), ...extraItems] : rows.flatMap((r) => r.items);
  if (allItems.length < 2) return [];

  const multiRowItems = rows.filter((r) => r.items.length >= 2).flatMap((r) => r.items);
  const refItems = multiRowItems.length >= 2 ? multiRowItems : allItems;
  const medCellW = Math.max(12, medianWidth(refItems.map((i) => i.box)));

  // Exclude wide spanning super-headers (cells spanning across >=2 distinct sibling boxes).
  const bodyCells = allItems.filter((item) => {
    const w = width(item.box);
    if (w <= Math.max(180, 1.45 * medCellW)) return true;
    // Check if another row has >=2 non-overlapping cells inside this item's horizontal span.
    for (const r of rows) {
      if (r.items.length < 2) continue;
      let covered = 0;
      for (const peer of r.items) {
        if (peer.box[0] >= item.box[0] - 12 && peer.box[2] <= item.box[2] + 12) {
          covered++;
        }
      }
      if (covered >= 2) return false;
    }
    return true;
  });

  const sample = bodyCells.length >= 2 ? bodyCells : allItems;
  const occ = new Uint16Array(1001);
  let minX = 1000;
  let maxX = 0;

  for (const item of sample) {
    const trim = width(item.box) > 12 ? 1 : 0;
    const x0 = Math.max(0, item.box[0] + trim);
    const x1 = Math.min(1000, item.box[2] - trim);
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    for (let x = x0; x <= x1; x++) occ[x]++;
  }

  if (maxX <= minX) return [];

  // Extract contiguous non-zero column bands separated by whitespace valleys >= minGap.
  const minValleyGap = Math.max(6, Math.min(18, Math.round(0.45 * medH)));
  const rawBands: { left: number; right: number }[] = [];
  let inBand = false;
  let bandStart = minX;

  for (let x = minX; x <= maxX; x++) {
    if (occ[x] > 0) {
      if (!inBand) {
        inBand = true;
        bandStart = x;
      }
    } else if (inBand) {
      rawBands.push({ left: bandStart, right: x - 1 });
      inBand = false;
    }
  }
  if (inBand) rawBands.push({ left: bandStart, right: maxX });

  // Merge adjacent bands separated by a tiny intra-cell gap (< minValleyGap) UNLESS
  // rows actually contain distinct cells on both sides of the gap.
  const merged: { left: number; right: number }[] = [];
  for (const band of rawBands) {
    const prev = merged.at(-1);
    if (!prev) {
      merged.push({ ...band });
      continue;
    }
    const gap = band.left - prev.right - 1;
    if (gap < minValleyGap) {
      const splitMid = (prev.right + band.left) / 2;
      const separateRowCount = rows.filter(
        (r) =>
          r.items.some((it) => it.box[2] <= splitMid + 2) &&
          r.items.some((it) => it.box[0] >= splitMid - 2),
      ).length;
      if (separateRowCount < 2) {
        prev.right = band.right;
        continue;
      }
    }
    merged.push({ ...band });
  }

  return merged.map((b) => ({
    left: b.left,
    right: b.right,
    center: (b.left + b.right) / 2,
  }));
}

/**
 * Non-prose discriminator distinguishing multi-column prose articles (e.g., 2-column
 * newspapers/manuals) from true 2+ column borderless tables.
 *
 * Returns `true` if the candidate region looks like flowing multi-column prose and
 * should be REJECTED as a table.
 */
function isMultiColumnProse(
  rows: readonly VisualRow[],
  cols: readonly { left: number; right: number; center: number }[],
): boolean {
  if (cols.length < 2 || rows.length < 2) return false;

  // Compute per-column statistics: average words, chars, width, structured value ratio,
  // and vertical line-wrap prose continuity (lowercase starts following non-terminal lines).
  const colStats = cols.map((col, cIdx) => {
    const cells: VisualBlock[] = [];
    for (const r of rows) {
      for (const it of r.items) {
        const icx = (it.box[0] + it.box[2]) / 2;
        if (icx >= col.left - 12 && icx <= col.right + 12) {
          cells.push(it);
        }
      }
    }
    const total = Math.max(1, cells.length);
    const words = cells.map((c) => c.block.text.trim().split(/\s+/u).filter(Boolean).length);
    const chars = cells.map((c) => c.block.text.trim().length);
    const meanWords = words.reduce((a, b) => a + b, 0) / total;
    const meanChars = chars.reduce((a, b) => a + b, 0) / total;
    const structuredCount = cells.filter((c) => isStructuredValueType(c.parsed.dataType)).length;
    const structuredRatio = structuredCount / total;
    const colWidth = col.right - col.left;

    let wrapContinuations = 0;
    for (let i = 1; i < cells.length; i++) {
      const prevTxt = cells[i - 1].block.text.trim();
      const curTxt = cells[i].block.text.trim();
      if (!/[.!?]\s*$/u.test(prevTxt) && /^\p{Ll}/u.test(curTxt)) {
        wrapContinuations++;
      }
    }
    const wrapRatio = cells.length > 1 ? wrapContinuations / (cells.length - 1) : 0;
    const hasHeaderCue =
      cells.length > 0 &&
      (HEADER_LEXICON_RE.test(cells[0].block.text.trim()) ||
        classifyFieldLabel(cells[0].block.text.trim()) !== undefined);

    return {
      cIdx,
      count: cells.length,
      colWidth,
      meanWords,
      meanChars,
      structuredRatio,
      wrapRatio,
      hasHeaderCue,
    };
  });

  const totalCells = colStats.reduce((s, c) => s + c.count, 0) || 1;
  const overallStructuredRatio =
    colStats.reduce((s, c) => s + c.structuredRatio * c.count, 0) / totalCells;
  const headerCueCount = colStats.filter((c) => c.hasHeaderCue).length;

  // If the first row has strong table header cues across >=2 columns or substantial structured values, it's a table.
  if (headerCueCount >= 2 && overallStructuredRatio >= 0.15) return false;
  if (overallStructuredRatio >= 0.25) return false;

  // 2-column prose signature: BOTH columns are wide narrative text columns (>= 260/1000)
  // carrying multi-word flowing sentences (meanWords >= 5.0 and meanChars >= 28) with
  // very low structured/numeric content and vertical wrap continuations.
  if (cols.length === 2) {
    const bothWide = colStats.every((c) => c.colWidth >= 250);
    const bothLong = colStats.every((c) => c.meanWords >= 4.8 && c.meanChars >= 26);
    const anyWrapFlow = colStats.some((c) => c.wrapRatio >= 0.25);
    const bothFlowing = colStats.every((c) => c.wrapRatio >= 0.15);
    if (bothWide && bothLong && overallStructuredRatio < 0.15 && (anyWrapFlow || headerCueCount === 0)) {
      return true;
    }
    if (bothLong && bothFlowing && overallStructuredRatio < 0.12) {
      return true;
    }
  }

  // 3+ column newsletter prose signature: ALL columns are long prose lines with wrap flow
  // and almost zero structured numbers/units/codes.
  if (cols.length >= 3) {
    const allLong = colStats.every((c) => c.meanWords >= 5.0 && c.meanChars >= 28);
    const avgWrap = colStats.reduce((s, c) => s + c.wrapRatio, 0) / cols.length;
    if (allLong && avgWrap >= 0.3 && overallStructuredRatio < 0.1) {
      return true;
    }
  }

  return false;
}

interface GridRowDraft {
  rowIndex: number;
  page: number;
  y0: number;
  y1: number;
  cells: {
    colStart: number;
    colEnd: number;
    rowEnd?: number;
    text: string;
    blockIds: string[];
    box: Box1000;
    confidence: number;
    parsed: ParsedCellValue;
  }[];
}

/**
 * Determine how many leading rows (`0..3`) form the table header (including multi-row
 * `colSpan` super-headers such as `Tolerance` above `Min | Target | Max`).
 */
function detectHeaderRowCount(rows: readonly GridRowDraft[], colCount: number): number {
  if (rows.length < 2) return 0;

  const rowNumericRatio = (row: GridRowDraft): number => {
    const nonEmpty = row.cells.filter((c) => c.text.trim().length > 0);
    if (nonEmpty.length === 0) return 0;
    const structCount = nonEmpty.filter((c) => isStructuredValueType(c.parsed.dataType)).length;
    return structCount / nonEmpty.length;
  };

  const rowHeaderCueRatio = (row: GridRowDraft): number => {
    const nonEmpty = row.cells.filter((c) => c.text.trim().length > 0);
    if (nonEmpty.length === 0) return 0;
    const cueCount = nonEmpty.filter((c) => {
      const t = c.text.trim();
      return HEADER_LEXICON_RE.test(t) || classifyFieldLabel(t) !== undefined;
    }).length;
    return cueCount / nonEmpty.length;
  };

  const r0 = rows[0];
  const r0HasColSpan = r0.cells.some((c) => c.colEnd > c.colStart);
  const r0NumRatio = rowNumericRatio(r0);
  const r0CueRatio = rowHeaderCueRatio(r0);

  // If row 0 is already predominantly numeric/currency/code data, treat as headerless
  // continuation table (0 headers) — critical for multi-page headerless table continuations!
  if (!r0HasColSpan && r0NumRatio >= 0.45 && r0CueRatio < 0.35) {
    return 0;
  }

  // Case 1: Super-header row with colSpan above leaf header row(s).
  if (r0HasColSpan && rows.length >= 3) {
    const r1 = rows[1];
    const r1NumRatio = rowNumericRatio(r1);
    if (r1NumRatio <= 0.25) {
      // Check optional 3rd header row if row 1 also spans.
      if (rows.length >= 4 && r1.cells.some((c) => c.colEnd > c.colStart) && rowNumericRatio(rows[2]) <= 0.25) {
        return 3;
      }
      return 2;
    }
    return 1;
  }

  // Case 2: Standard single-row header detected via lexicon cues, type shift, or height shift.
  const bodySample = rows.slice(1, Math.min(rows.length, 6));
  const bodyNumRatio =
    bodySample.reduce((s, r) => s + rowNumericRatio(r), 0) / Math.max(1, bodySample.length);
  const r0Height = Math.max(1, r0.y1 - r0.y0);
  const bodyHeight = Math.max(1, median(bodySample.map((r) => r.y1 - r.y0)));
  const r0AllShortText = r0.cells.every(
    (c) => c.text.trim().split(/\s+/u).length <= 5 && !isNumericComputableType(c.parsed.dataType),
  );

  if (
    r0CueRatio >= 0.4 ||
    (r0NumRatio <= 0.2 && bodyNumRatio >= r0NumRatio + 0.2) ||
    (r0NumRatio === 0 && r0AllShortText && r0.cells.length >= Math.min(2, colCount)) ||
    (r0NumRatio <= 0.2 && r0Height >= bodyHeight * 1.15)
  ) {
    // Check if row 1 is a sub-header row (e.g., units row `°C | bar | s` or secondary labels).
    if (rows.length >= 3) {
      const r1 = rows[1];
      const r1Num = rowNumericRatio(r1);
      const r1Cues = rowHeaderCueRatio(r1);
      const r2Num = rowNumericRatio(rows[2]);
      if (r1Num <= 0.15 && r1Cues >= 0.5 && r2Num >= 0.35 && r1.cells.length > r0.cells.length) {
        return 2;
      }
    }
    return 1;
  }

  return 0;
}

/**
 * Flatten 1..N header rows (including `colSpan` super-headers) into canonical
 * column names such as `Tolerance > Min`, `Tolerance > Target`, `Tolerance > Max`.
 */
function composeFlattenedHeaders(
  headerCells: readonly RecoveredCell[],
  colCount: number,
): string[] {
  const headers: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const parts = headerCells
      .filter((cell) => cell.colStart <= c && cell.colEnd >= c)
      .sort((a, b) => a.rowStart - b.rowStart || a.colStart - b.colStart)
      .map((cell) => cell.text.replace(/\s+/gu, ' ').trim())
      .filter((t) => t.length > 0);
    const deduped: string[] = [];
    for (const p of parts) {
      if (!deduped.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
        deduped.push(p);
      }
    }
    headers.push(deduped.length > 0 ? deduped.join(' > ') : `Column ${c + 1}`);
  }
  return headers;
}

/**
 * Assemble a `RecoveredTable` from logical rows (shared by both visual split-and-merge
 * and native structured table paths).
 */
function finalizeTable(
  id: string,
  sourceId: string,
  origin: RecoveredTable['origin'],
  pages: number[],
  colCount: number,
  columns: TableColumnInterval[],
  rows: readonly GridRowDraft[],
  headerRowCount: number,
  stitched = false,
  repeatedHeaderStripped = false,
): RecoveredTable {
  const cells: RecoveredCell[] = [];
  let confSum = 0;

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    const isHeader = rIdx < headerRowCount;
    for (const c of row.cells) {
      const parsed = isHeader ? { dataType: 'text' as CellDataType } : parseCellValue(c.text);
      const cell: RecoveredCell = {
        rowStart: rIdx,
        rowEnd: c.rowEnd !== undefined ? Math.max(rIdx, c.rowEnd) : rIdx,
        colStart: c.colStart,
        colEnd: c.colEnd,
        text: c.text,
        isHeader,
        dataType: parsed.dataType,
        ...(parsed.numericValue !== undefined && { numericValue: parsed.numericValue }),
        ...(parsed.unit !== undefined && { unit: parsed.unit }),
        ...(parsed.canonicalValue !== undefined && { canonicalValue: parsed.canonicalValue }),
        ...(parsed.canonicalUnit !== undefined && { canonicalUnit: parsed.canonicalUnit }),
        ...(parsed.dimension !== undefined && { dimension: parsed.dimension }),
        ...(parsed.rangeMin !== undefined && { rangeMin: parsed.rangeMin }),
        ...(parsed.rangeMax !== undefined && { rangeMax: parsed.rangeMax }),
        ...(parsed.currency !== undefined && { currency: parsed.currency }),
        page: row.page,
        blockIds: [...c.blockIds],
        ...(c.box[2] > c.box[0] && c.box[3] > c.box[1] && { bbox: fromBox1000(c.box) }),
        confidence: Number(clamp01(c.confidence).toFixed(4)),
      };
      cells.push(cell);
      confSum += cell.confidence;
    }
  }

  const headerCells = cells.filter((c) => c.isHeader);
  const headers = composeFlattenedHeaders(headerCells, colCount);
  const avgConf = cells.length > 0 ? confSum / cells.length : 0.8;

  const table: RecoveredTable = {
    id,
    sourceId,
    origin,
    pages: [...new Set(pages)].sort((a, b) => a - b),
    stitched,
    repeatedHeaderStripped,
    rowCount: rows.length,
    headerRowCount,
    colCount,
    headers,
    columns,
    cells,
    validations: [],
    issues: [],
    confidence: Number(clamp01(avgConf).toFixed(4)),
  };

  const checks = runAllTableValidations(table);
  table.validations = checks;
  table.issues = checks.filter((c): c is TableValidationIssue => c.status === 'failed');
  return table;
}

/**
 * Recover borderless and ruled positioned tables on a single page via Split-and-Merge.
 */
function recoverVisualTablesOnPage(
  items: readonly VisualBlock[],
  page: number,
  sourceId: string,
  minTableRows: number,
  idPrefix: string,
): { tables: RecoveredTable[]; pageBottomY: number; pageTopY: number } {
  if (items.length < 4) return { tables: [], pageBottomY: 0, pageTopY: 1000 };

  const medH = Math.max(8, medianHeight(items.map((i) => i.box)));

  // Separate genuine vertical rowSpan cells (tall boxes overlapping >=2 vertically disjoint
  // peer rows with horizontally disjoint neighbors) before row clustering so they do not
  // collapse multiple physical rows into one band.
  const tallThreshold = Math.max(28, 1.75 * medH);
  const tallCandidates = items.filter((it) => height(it.box) >= tallThreshold);
  const normalCandidates = items.filter((it) => height(it.box) < tallThreshold);

  interface ConfirmedRowSpan {
    item: VisualBlock;
    startRow: VisualRow;
    endRow: VisualRow;
  }

  let visualRows: VisualRow[];
  const confirmedRowSpans: ConfirmedRowSpan[] = [];

  if (tallCandidates.length > 0 && normalCandidates.length >= 4) {
    const tempRows = clusterVisualRows(normalCandidates);
    const spanIndexSet = new Set<number>();
    for (const tall of tallCandidates) {
      const covered = tempRows.filter((r) => {
        const rowH = Math.max(1, r.y1 - r.y0);
        const interY = Math.max(0, Math.min(tall.box[3], r.y1) - Math.max(tall.box[1], r.y0));
        if (interY / rowH < 0.45) return false;
        return r.items.some(
          (peer) => peer.box[2] <= tall.box[0] + 6 || peer.box[0] >= tall.box[2] - 6,
        );
      });
      if (covered.length >= 2) {
        spanIndexSet.add(tall.index);
      }
    }

    if (spanIndexSet.size > 0) {
      const nonSpanItems = items.filter((it) => !spanIndexSet.has(it.index));
      visualRows = clusterVisualRows(nonSpanItems);
      for (const tall of tallCandidates) {
        if (!spanIndexSet.has(tall.index)) continue;
        const covered = visualRows.filter((r) => {
          const rowH = Math.max(1, r.y1 - r.y0);
          const interY = Math.max(0, Math.min(tall.box[3], r.y1) - Math.max(tall.box[1], r.y0));
          if (interY / rowH < 0.45) return false;
          return r.items.some(
            (peer) => peer.box[2] <= tall.box[0] + 6 || peer.box[0] >= tall.box[2] - 6,
          );
        });
        if (covered.length >= 2) {
          confirmedRowSpans.push({
            item: tall,
            startRow: covered[0],
            endRow: covered[covered.length - 1],
          });
        }
      }
    } else {
      visualRows = clusterVisualRows(items);
    }
  } else {
    visualRows = clusterVisualRows(items);
  }

  if (visualRows.length === 0) return { tables: [], pageBottomY: 0, pageTopY: 1000 };
  const pageTopY = Math.min(...visualRows.map((r) => r.y0));
  const pageBottomY = Math.max(...visualRows.map((r) => r.y1));

  // Count how many confirmed rowSpan cells also occupy each visual row so 2-column tables
  // with a spanned left column still register >=2 cells per row during region segmentation.
  const rowSpanCountByRow = new Map<VisualRow, number>();
  for (const span of confirmedRowSpans) {
    const sIdx = visualRows.indexOf(span.startRow);
    const eIdx = visualRows.indexOf(span.endRow);
    if (sIdx >= 0 && eIdx > sIdx) {
      for (let ri = sIdx; ri <= eIdx; ri++) {
        rowSpanCountByRow.set(visualRows[ri], (rowSpanCountByRow.get(visualRows[ri]) ?? 0) + 1);
      }
    }
  }
  const effectiveRowCellCount = (r: VisualRow): number =>
    r.items.length + (rowSpanCountByRow.get(r) ?? 0);

  // Segment visual rows into contiguous candidate table regions.
  const candidateRegions: VisualRow[][] = [];
  let current: VisualRow[] = [];

  const flushCurrent = () => {
    if (
      current.length >= minTableRows &&
      current.filter((r) => effectiveRowCellCount(r) >= 2).length >= 2
    ) {
      candidateRegions.push(current);
    }
    current = [];
  };

  for (let i = 0; i < visualRows.length; i++) {
    const row = visualRows[i];
    const prev = current.at(-1);
    const vGap = prev ? row.y0 - prev.y1 : 0;
    const largeVerticalBreak = prev !== undefined && vGap > Math.max(46, 3.0 * medH);

    if (largeVerticalBreak) {
      flushCurrent();
    }

    if (effectiveRowCellCount(row) >= 2) {
      // Check if preceding single-cell row was a spanning super-header right above this row.
      if (current.length === 0 && i > 0) {
        const prevRow = visualRows[i - 1];
        const prevGap = row.y0 - prevRow.y1;
        const alreadyUsed =
          candidateRegions.length > 0 && candidateRegions.at(-1)!.includes(prevRow);
        if (!alreadyUsed && prevRow.items.length === 1 && prevGap >= -4 && prevGap <= Math.max(24, 1.8 * medH)) {
          const single = prevRow.items[0];
          const covered = row.items.filter(
            (c) => c.box[0] >= single.box[0] - 18 && c.box[2] <= single.box[2] + 18,
          ).length;
          if (covered >= 2 && single.block.text.trim().split(/\s+/u).length <= 6) {
            current.push(prevRow);
          }
        }
      }
      current.push(row);
    } else if (current.length > 0) {
      // Single-cell row inside a table: accept if it is a wrapped continuation cell or
      // indented summary row closely following the previous row within established X span.
      const lastRow = current.at(-1)!;
      const gap = row.y0 - lastRow.y1;
      const single = row.items[0];
      const regionMinX = Math.min(...current.flatMap((r) => r.items.map((it) => it.box[0])));
      const regionMaxX = Math.max(...current.flatMap((r) => r.items.map((it) => it.box[2])));
      const isNarrowWithinTable =
        width(single.box) < (regionMaxX - regionMinX) * 0.72 &&
        single.box[0] >= regionMinX - 18 &&
        single.box[2] <= regionMaxX + 18;
      if (gap >= -4 && gap <= Math.max(22, 1.55 * medH) && isNarrowWithinTable) {
        current.push(row);
      } else {
        flushCurrent();
      }
    }
  }
  flushCurrent();

  const tables: RecoveredTable[] = [];
  let seq = 0;

  for (const regionRows of candidateRegions) {
    const regionRowSet = new Set(regionRows);
    const regionSpans = confirmedRowSpans
      .filter((s) => regionRowSet.has(s.startRow) && regionRowSet.has(s.endRow))
      .map((s) => ({
        item: s.item,
        startIdx: regionRows.indexOf(s.startRow),
        endIdx: regionRows.indexOf(s.endRow),
      }))
      .filter((s) => s.startIdx >= 0 && s.endIdx > s.startIdx);

    const cols = discoverColumns1D(
      regionRows,
      medH,
      regionSpans.map((s) => s.item),
    );
    if (cols.length < 2) continue;

    // Non-prose discriminator rejects 2-column / 3-column flowing narrative prose.
    if (isMultiColumnProse(regionRows, cols)) continue;

    const assignToCols = (item: VisualBlock): { colStart: number; colEnd: number } => {
      const overlappingCols: number[] = [];
      let bestCol = 0;
      let bestOverlap = -1;
      let bestCenterDist = Infinity;

      for (let c = 0; c < cols.length; c++) {
        const col = cols[c];
        const colW = Math.max(1, col.right - col.left);
        const inter = Math.max(0, Math.min(item.box[2], col.right) - Math.max(item.box[0], col.left));
        const frac = inter / colW;
        if (frac > 0.2 || inter >= 12) {
          overlappingCols.push(c);
        }
        if (inter > bestOverlap) {
          bestOverlap = inter;
          bestCol = c;
        }
        const dist = Math.abs((item.box[0] + item.box[2]) / 2 - col.center);
        if (bestOverlap <= 0 && dist < bestCenterDist) {
          bestCenterDist = dist;
          bestCol = c;
        }
      }

      const colStart = overlappingCols.length > 0 ? overlappingCols[0] : bestCol;
      const colEnd = overlappingCols.length > 0 ? overlappingCols[overlappingCols.length - 1] : bestCol;
      return { colStart, colEnd };
    };

    // Map visual rows onto logical column slots (detecting colSpan spans).
    const mappedRows: GridRowDraft[] = regionRows.map((vRow, rIdx) => {
      const rowCells: GridRowDraft['cells'] = [];

      // Assign each physical block to [colStart, colEnd].
      const assignments = vRow.items.map((item) => ({ item, ...assignToCols(item) }));

      // Prevent colSpan from invading a column already owned by a sibling block on the same row.
      for (let i = 0; i < assignments.length; i++) {
        const cur = assignments[i];
        if (cur.colEnd > cur.colStart) {
          for (let j = 0; j < assignments.length; j++) {
            if (i === j) continue;
            const sib = assignments[j];
            if (sib.colStart >= cur.colStart && sib.colStart <= cur.colEnd) {
              if (j > i) cur.colEnd = Math.max(cur.colStart, sib.colStart - 1);
              else cur.colStart = Math.min(cur.colEnd, sib.colEnd + 1);
            }
          }
        }
      }

      // Merge any two blocks mapped to the exact same (colStart, colEnd) slot left-to-right.
      for (const a of assignments) {
        const existing = rowCells.find((rc) => rc.colStart === a.colStart && rc.colEnd === a.colEnd);
        if (existing) {
          existing.text = `${existing.text} ${a.item.block.text.trim()}`.trim();
          existing.blockIds.push(a.item.blockId);
          existing.box = unionBox1000(existing.box, a.item.box);
          existing.confidence = Math.min(existing.confidence, a.item.confidence);
          existing.parsed = parseCellValue(existing.text);
        } else {
          rowCells.push({
            colStart: a.colStart,
            colEnd: a.colEnd,
            text: a.item.block.text.trim(),
            blockIds: [a.item.blockId],
            box: a.item.box,
            confidence: a.item.confidence,
            parsed: a.item.parsed,
          });
        }
      }

      rowCells.sort((a, b) => a.colStart - b.colStart);
      return {
        rowIndex: rIdx,
        page,
        y0: vRow.y0,
        y1: vRow.y1,
        cells: rowCells,
      };
    });

    // Place confirmed vertical rowSpan cells onto their starting row and track covered rows
    // so subsequent spanned rows are never falsely collapsed as wrapped continuations.
    const rowsCoveredByRowSpan = new Set<number>();
    const placedRowSpans: { cell: GridRowDraft['cells'][number]; endVisualIdx: number }[] = [];
    for (const span of regionSpans) {
      const { colStart, colEnd } = assignToCols(span.item);
      const cellDraft: GridRowDraft['cells'][number] = {
        colStart,
        colEnd,
        rowEnd: span.endIdx,
        text: span.item.block.text.trim(),
        blockIds: [span.item.blockId],
        box: span.item.box,
        confidence: span.item.confidence,
        parsed: span.item.parsed,
      };
      mappedRows[span.startIdx].cells.push(cellDraft);
      mappedRows[span.startIdx].cells.sort((a, b) => a.colStart - b.colStart);
      placedRowSpans.push({ cell: cellDraft, endVisualIdx: span.endIdx });
      for (let ri = span.startIdx + 1; ri <= span.endIdx; ri++) {
        rowsCoveredByRowSpan.add(ri);
      }
    }

    // Detect header rows BEFORE merging wrapped body rows so multi-row headers stay intact.
    const headerRowCount = detectHeaderRowCount(mappedRows, cols.length);

    // Compute mode populated column count across body rows.
    const bodyColCounts = mappedRows
      .slice(headerRowCount)
      .map((r) => r.cells.length)
      .filter((n) => n > 0);
    const modeColCount = bodyColCounts.length > 0 ? Math.max(...bodyColCounts) : cols.length;

    // Wrapped multi-line cell merging (Row Merge) on body rows.
    const mergedRows: GridRowDraft[] = mappedRows.slice(0, headerRowCount);
    const rowIndexMap = new Array<number>(mappedRows.length);
    for (let r = 0; r < headerRowCount; r++) rowIndexMap[r] = r;

    for (let r = headerRowCount; r < mappedRows.length; r++) {
      const row = mappedRows[r];
      const prev = mergedRows.at(-1);
      const summaryFlags = rowHasSummaryLabel(row.cells);

      const canMergeIntoPrev = (() => {
        if (!prev || mergedRows.length <= headerRowCount) return false;
        if (rowsCoveredByRowSpan.has(r)) return false;
        if (summaryFlags.isSummary || summaryFlags.isAdjustment) return false;
        if (row.cells.length >= modeColCount) return false;
        const vGap = row.y0 - prev.y1;
        if (vGap > Math.max(22, 1.5 * medH)) return false;

        const prevHasCol0 = prev.cells.some((c) => c.colStart === 0);
        const curHasCol0 = row.cells.some((c) => c.colStart === 0);
        const allAlignedUnderPrev = row.cells.every((c) =>
          prev.cells.some((pc) => pc.colStart === c.colStart && pc.colEnd === c.colEnd),
        );
        if (!allAlignedUnderPrev) return false;

        // Criterion A: primary key column (col 0) is empty on the continuation row.
        if (prevHasCol0 && !curHasCol0) {
          // Do not merge if all cells on this row are pure numbers/currency (e.g., an unlabeled total row).
          const allNumeric = row.cells.every((c) => isNumericComputableType(c.parsed.dataType));
          if (!allNumeric) return true;
        }

        // Criterion B: every populated cell is a lowercase/punctuation text continuation.
        const allTextContinuations = row.cells.every((c) => {
          const t = c.text.trim();
          return !isNumericComputableType(c.parsed.dataType) && /^[\p{Ll}(,;:–-]/u.test(t);
        });
        return allTextContinuations;
      })();

      if (canMergeIntoPrev && prev) {
        for (const cell of row.cells) {
          const target = prev.cells.find(
            (pc) => pc.colStart === cell.colStart && pc.colEnd === cell.colEnd,
          );
          if (target) {
            target.text = `${target.text}\n${cell.text}`;
            target.blockIds.push(...cell.blockIds);
            target.box = unionBox1000(target.box, cell.box);
            target.confidence = Math.min(target.confidence, cell.confidence);
            target.parsed = parseCellValue(target.text);
          }
        }
        prev.y1 = Math.max(prev.y1, row.y1);
        rowIndexMap[r] = mergedRows.length - 1;
      } else {
        mergedRows.push(row);
        rowIndexMap[r] = mergedRows.length - 1;
      }
    }

    for (const placed of placedRowSpans) {
      placed.cell.rowEnd = rowIndexMap[placed.endVisualIdx] ?? placed.cell.rowEnd;
    }

    if (mergedRows.length < minTableRows) continue;

    const colIntervals: TableColumnInterval[] = cols.map((c, idx) => ({
      colIndex: idx,
      left: Number((c.left / 1000).toFixed(4)),
      right: Number((c.right / 1000).toFixed(4)),
      center: Number((c.center / 1000).toFixed(4)),
    }));

    tables.push(
      finalizeTable(
        `${idPrefix}-p${page}-t${++seq}`,
        sourceId,
        'visual-split-merge',
        [page],
        cols.length,
        colIntervals,
        mergedRows,
        headerRowCount,
      ),
    );
  }

  return { tables, pageBottomY, pageTopY };
}

// ============================================================================
// Multi-Page Table Stitching
// ============================================================================

const DATA_TYPE_SLOTS: readonly CellDataType[] = [
  'text',
  'number',
  'currency',
  'percent',
  'quantity',
  'duration',
  'range',
  'date',
  'code',
];

function computeColumnTypeProfile(table: RecoveredTable, includeHeaders: boolean): number[] {
  const dim = DATA_TYPE_SLOTS.length;
  const vec = new Array<number>(table.colCount * dim).fill(0);
  for (const cell of table.cells) {
    if (!includeHeaders && cell.isHeader) continue;
    const slot = DATA_TYPE_SLOTS.indexOf(cell.dataType);
    if (slot === -1) continue;
    for (let c = cell.colStart; c <= cell.colEnd && c < table.colCount; c++) {
      vec[c * dim + slot] += 1;
    }
  }
  return vec;
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

function normalizedHeaderRowStrings(table: RecoveredTable, rowIndex: number): string[] {
  const rowCells = table.cells
    .filter((c) => c.rowStart === rowIndex)
    .sort((a, b) => a.colStart - b.colStart);
  const out = new Array<string>(table.colCount).fill('');
  for (const cell of rowCells) {
    const clean = cell.text.replace(/\s+/gu, ' ').trim().toLowerCase();
    for (let c = cell.colStart; c <= cell.colEnd && c < table.colCount; c++) {
      out[c] = clean;
    }
  }
  return out;
}

function headerMatchRatio(tableA: RecoveredTable, tableB: RecoveredTable): number {
  if (tableA.colCount !== tableB.colCount || tableA.headerRowCount === 0) return 0;
  const hA = tableA.headers.map((h) => h.toLowerCase().trim());
  const bRow0 = normalizedHeaderRowStrings(tableB, 0);
  const bHeaders =
    tableB.headerRowCount > 0
      ? tableB.headers.map((h) => h.toLowerCase().trim())
      : bRow0;

  let matches = 0;
  for (let c = 0; c < tableA.colCount; c++) {
    const aLeaf = hA[c].split('>').at(-1)!.trim();
    const bLeaf = bHeaders[c].split('>').at(-1)!.trim();
    if (hA[c] === bHeaders[c] || (aLeaf.length > 0 && aLeaf === bLeaf) || bRow0[c] === aLeaf) {
      matches++;
    }
  }
  return matches / tableA.colCount;
}

function maxColumnCenterDrift(tableA: RecoveredTable, tableB: RecoveredTable): number {
  if (tableA.columns.length !== tableB.columns.length || tableA.columns.length === 0) {
    // Native structured tables without column coordinates rely on colCount + header/type match.
    return tableA.origin === 'native-structured' && tableB.origin === 'native-structured' ? 0 : 1;
  }
  let maxDrift = 0;
  for (let c = 0; c < tableA.columns.length; c++) {
    const d = Math.abs(tableA.columns[c].center - tableB.columns[c].center);
    if (d > maxDrift) maxDrift = d;
  }
  return maxDrift;
}

function stitchTwoTables(
  tableA: RecoveredTable,
  tableB: RecoveredTable,
  dropRepeatedHeader: boolean,
): RecoveredTable {
  const rowsToDrop = dropRepeatedHeader
    ? Math.max(1, Math.min(tableB.headerRowCount || 1, tableA.headerRowCount || 1))
    : 0;

  const newCells: RecoveredCell[] = tableA.cells.map((c) => ({ ...c, blockIds: [...c.blockIds] }));
  const rowOffset = tableA.rowCount - rowsToDrop;

  for (const cell of tableB.cells) {
    if (cell.rowStart < rowsToDrop) continue;
    // All stitched rows from continuation table B become body rows (never headers).
    const parsed = parseCellValue(cell.text);
    newCells.push({
      ...cell,
      rowStart: cell.rowStart + rowOffset,
      rowEnd: cell.rowEnd + rowOffset,
      isHeader: false,
      dataType: parsed.dataType,
      ...(parsed.numericValue !== undefined && { numericValue: parsed.numericValue }),
      ...(parsed.unit !== undefined && { unit: parsed.unit }),
      ...(parsed.canonicalValue !== undefined && { canonicalValue: parsed.canonicalValue }),
      ...(parsed.canonicalUnit !== undefined && { canonicalUnit: parsed.canonicalUnit }),
      ...(parsed.dimension !== undefined && { dimension: parsed.dimension }),
      ...(parsed.rangeMin !== undefined && { rangeMin: parsed.rangeMin }),
      ...(parsed.rangeMax !== undefined && { rangeMax: parsed.rangeMax }),
      ...(parsed.currency !== undefined && { currency: parsed.currency }),
      blockIds: [...cell.blockIds],
    });
  }

  const maxRow = newCells.reduce((m, c) => Math.max(m, c.rowEnd), -1);
  const stitched: RecoveredTable = {
    ...tableA,
    pages: [...new Set([...tableA.pages, ...tableB.pages])].sort((a, b) => a - b),
    stitched: true,
    repeatedHeaderStripped: tableA.repeatedHeaderStripped || dropRepeatedHeader,
    rowCount: maxRow + 1,
    cells: newCells,
    validations: [],
    issues: [],
    confidence: Number(((tableA.confidence + tableB.confidence) / 2).toFixed(4)),
  };

  const checks = runAllTableValidations(stitched);
  stitched.validations = checks;
  stitched.issues = checks.filter((c): c is TableValidationIssue => c.status === 'failed');
  return stitched;
}

/**
 * Stitch multi-page tables across consecutive pages when column counts match,
 * column-center drift is `<= maxStitchCenterDrift` (`0.045`), and either headers
 * repeat (deduplicated) or body column type profiles match (`>= 0.72`).
 */
function stitchMultiPageTables(
  tablesByPage: ReadonlyMap<number, RecoveredTable[]>,
  headingsByPage: ReadonlyMap<number, { y0: number; y1: number }[]>,
  nonTableBlocksByPage: ReadonlyMap<number, { y0: number; y1: number }[]>,
  maxDrift: number,
  minTypeSim: number,
): RecoveredTable[] {
  const sortedPages = [...tablesByPage.keys()].sort((a, b) => a - b);
  const output: RecoveredTable[] = [];

  for (const page of sortedPages) {
    const pageTables = tablesByPage.get(page)!;
    for (let tIdx = 0; tIdx < pageTables.length; tIdx++) {
      const candidate = pageTables[tIdx];
      const prev = output.at(-1);

      const canAttemptStitch =
        tIdx === 0 &&
        prev !== undefined &&
        prev.pages[prev.pages.length - 1] === page - 1 &&
        prev.colCount === candidate.colCount;

      if (canAttemptStitch && prev) {
        // Check no major heading or narrative prose section intervened between the end of
        // `prev` on page-1 and start of `candidate` on page.
        const prevCellsOnLastPage = prev.cells.filter((c) => c.page === page - 1 && c.bbox);
        const prevBottom =
          prevCellsOnLastPage.length > 0
            ? Math.max(...prevCellsOnLastPage.map((c) => c.bbox![3]))
            : 1;
        const candCellsWithBox = candidate.cells.filter((c) => c.bbox);
        const candTop =
          candCellsWithBox.length > 0 ? Math.min(...candCellsWithBox.map((c) => c.bbox![1])) : 0;

        const headingAfterPrev = (headingsByPage.get(page - 1) ?? []).some(
          (h) => h.y0 > prevBottom * 1000 + 8,
        );
        const headingBeforeCand = (headingsByPage.get(page) ?? []).some(
          (h) => h.y1 < candTop * 1000 - 8,
        );
        const proseAfterPrev = (nonTableBlocksByPage.get(page - 1) ?? []).filter(
          (b) => b.y0 > prevBottom * 1000 + 12,
        ).length;
        const proseBeforeCand = (nonTableBlocksByPage.get(page) ?? []).filter(
          (b) => b.y1 < candTop * 1000 - 12,
        ).length;
        const blockedByIntervening =
          headingAfterPrev || headingBeforeCand || proseAfterPrev >= 2 || proseBeforeCand >= 2;

        const drift = maxColumnCenterDrift(prev, candidate);
        const hMatch = headerMatchRatio(prev, candidate);
        const typeSim = cosineSimilarity(
          computeColumnTypeProfile(prev, false),
          computeColumnTypeProfile(candidate, hMatch < 0.7),
        );

        const isRepeatedHeaderStitch = !blockedByIntervening && drift <= maxDrift && hMatch >= 0.7;
        const isHeaderlessStitch =
          !blockedByIntervening && drift <= maxDrift && hMatch < 0.7 && typeSim >= minTypeSim;

        if (isRepeatedHeaderStitch || isHeaderlessStitch) {
          output[output.length - 1] = stitchTwoTables(prev, candidate, isRepeatedHeaderStitch);
          continue;
        }
      }

      output.push(candidate);
    }
  }

  return output;
}

// ============================================================================
// Deterministic Table Arithmetic & Range Validation
// ============================================================================

function dedupeCitations(cells: readonly RecoveredCell[]): {
  blockIds: string[];
  citations: TableCellCitation[];
} {
  const seen = new Set<string>();
  const blockIds: string[] = [];
  const citations: TableCellCitation[] = [];

  for (const cell of cells) {
    const quote = cell.text.replace(/\s+/gu, ' ').trim();
    for (const bid of cell.blockIds) {
      if (seen.has(bid)) continue;
      seen.add(bid);
      blockIds.push(bid);
      citations.push({ page: cell.page, blockId: bid, quote });
    }
  }
  return { blockIds, citations };
}

function getRowCells(table: RecoveredTable, rowIndex: number): RecoveredCell[] {
  return table.cells
    .filter((c) => c.rowStart <= rowIndex && c.rowEnd >= rowIndex)
    .sort((a, b) => a.colStart - b.colStart);
}

function getCellAt(table: RecoveredTable, rowIndex: number, colIndex: number): RecoveredCell | undefined {
  return table.cells.find(
    (c) =>
      c.rowStart <= rowIndex &&
      c.rowEnd >= rowIndex &&
      c.colStart <= colIndex &&
      c.colEnd >= colIndex,
  );
}

function isDurationColumn(table: RecoveredTable, colIndex: number): boolean {
  const header = table.headers[colIndex] ?? '';
  const bodyCells = table.cells.filter(
    (c) => !c.isHeader && c.colStart === colIndex && c.colEnd === colIndex && c.dataType !== 'empty',
  );
  if (bodyCells.length === 0) return false;
  const durCount = bodyCells.filter((c) => c.dataType === 'duration' || c.dimension === 'time').length;
  return durCount >= Math.max(1, Math.ceil(bodyCells.length * 0.5)) || (DURATION_HEADER_RE.test(header) && durCount >= 1);
}

function isPercentColumn(table: RecoveredTable, colIndex: number): boolean {
  const bodyCells = table.cells.filter(
    (c) => !c.isHeader && c.colStart === colIndex && c.colEnd === colIndex && c.dataType !== 'empty',
  );
  if (bodyCells.length === 0) return false;
  const pctCount = bodyCells.filter((c) => c.dataType === 'percent').length;
  return pctCount >= Math.max(2, Math.ceil(bodyCells.length * 0.6));
}

function runAllTableValidations(table: RecoveredTable): TableValidationCheck[] {
  const checks: TableValidationCheck[] = [];
  if (table.rowCount === 0 || table.colCount === 0) return checks;

  // Identify summary rows (Subtotal vs Total/Grand Total) and tax/adjustment rows.
  const rowFlags: { isSummary: boolean; isSubtotal: boolean; isAdjustment: boolean }[] = [];
  for (let r = 0; r < table.rowCount; r++) {
    if (r < table.headerRowCount) {
      rowFlags.push({ isSummary: false, isSubtotal: false, isAdjustment: false });
    } else {
      rowFlags.push(rowHasSummaryLabel(getRowCells(table, r)));
    }
  }

  // 1. Column Sums, Percentage Sums, and Procedure Duration Rollups on Summary Rows.
  for (let c = 0; c < table.colCount; c++) {
    const isDurCol = isDurationColumn(table, c);
    const isPctCol = isPercentColumn(table, c);
    const colName = table.headers[c] || `Column ${c + 1}`;

    let lastSubtotalRow = table.headerRowCount - 1;
    const subtotalRowsSeen: number[] = [];

    for (let r = table.headerRowCount; r < table.rowCount; r++) {
      const flags = rowFlags[r];
      if (!flags.isSummary) continue;

      const totalCell = getCellAt(table, r, c);
      if (!totalCell || totalCell.numericValue === undefined) {
        if (flags.isSubtotal) {
          subtotalRowsSeen.push(r);
          lastSubtotalRow = r;
        }
        continue;
      }

      // Collect the exact summand cells without double-counting subtotals or rowSpans.
      const summandCells: RecoveredCell[] = [];
      const pushUniqueSummand = (sc: RecoveredCell | undefined) => {
        if (sc && sc.numericValue !== undefined && !summandCells.includes(sc)) {
          summandCells.push(sc);
        }
      };
      if (flags.isSubtotal) {
        for (let sr = lastSubtotalRow + 1; sr < r; sr++) {
          if (rowFlags[sr].isSummary) continue;
          const sc = getCellAt(table, sr, c);
          if (sc && isNumericComputableType(sc.dataType)) {
            pushUniqueSummand(sc);
          }
        }
        subtotalRowsSeen.push(r);
        lastSubtotalRow = r;
      } else {
        if (subtotalRowsSeen.length > 0) {
          // Sum prior subtotals + any trailing non-summary rows (e.g., Tax, Shipping, Discount) after the last subtotal.
          for (const subRow of subtotalRowsSeen) {
            pushUniqueSummand(getCellAt(table, subRow, c));
          }
          for (let sr = lastSubtotalRow + 1; sr < r; sr++) {
            if (rowFlags[sr].isSummary) continue;
            const sc = getCellAt(table, sr, c);
            if (sc && isNumericComputableType(sc.dataType)) {
              pushUniqueSummand(sc);
            }
          }
        } else {
          for (let sr = table.headerRowCount; sr < r; sr++) {
            if (rowFlags[sr].isSummary) continue;
            const sc = getCellAt(table, sr, c);
            if (sc && isNumericComputableType(sc.dataType)) {
              pushUniqueSummand(sc);
            }
          }
        }
      }

      if (summandCells.length < 2) continue;

      if (isDurCol) {
        const computedSec = summandCells.reduce(
          (sum, sc) => sum + (sc.canonicalValue ?? sc.numericValue ?? 0),
          0,
        );
        const statedSec = totalCell.canonicalValue ?? totalCell.numericValue;
        const delta = Number((computedSec - statedSec).toFixed(4));
        const tol = Math.max(1.0, 0.01 * Math.abs(statedSec));
        const passed = Math.abs(delta) <= tol;
        const { blockIds, citations } = dedupeCitations([...summandCells, totalCell]);
        checks.push({
          kind: 'duration-rollup',
          status: passed ? 'passed' : 'failed',
          severity: passed ? 'info' : 'error',
          rowIndex: r,
          colIndex: c,
          computedValue: Number(computedSec.toFixed(4)),
          statedValue: Number(statedSec.toFixed(4)),
          expected: Number(computedSec.toFixed(4)),
          observed: Number(statedSec.toFixed(4)),
          delta,
          unit: 's',
          message: passed
            ? `Column "${colName}" duration rollup matches (${computedSec.toFixed(1)} s).`
            : `Column "${colName}" duration rollup mismatch: computed ${computedSec.toFixed(1)} s vs stated ${statedSec.toFixed(1)} s (delta ${delta > 0 ? '+' : ''}${delta.toFixed(1)} s).`,
          blockIds,
          citations,
        });
      } else {
        const computed = summandCells.reduce((sum, sc) => sum + (sc.numericValue ?? 0), 0);
        const stated = totalCell.numericValue;
        const delta = Number((computed - stated).toFixed(4));
        const kind: TableValidationKind = isPctCol ? 'percent-sum' : 'column-sum';
        const tol = isPctCol ? 0.5 : Math.max(0.02, 0.005 * Math.abs(stated));
        const passed = Math.abs(delta) <= tol;
        const { blockIds, citations } = dedupeCitations([...summandCells, totalCell]);
        checks.push({
          kind,
          status: passed ? 'passed' : 'failed',
          severity: passed ? 'info' : 'error',
          rowIndex: r,
          colIndex: c,
          computedValue: Number(computed.toFixed(4)),
          statedValue: Number(stated.toFixed(4)),
          expected: Number(computed.toFixed(4)),
          observed: Number(stated.toFixed(4)),
          delta,
          unit: totalCell.unit,
          message: passed
            ? `Column "${colName}" ${kind} matches (${computed.toFixed(2)}).`
            : `Column "${colName}" ${kind} mismatch: computed ${computed.toFixed(2)} vs stated ${stated.toFixed(2)} (delta ${delta > 0 ? '+' : ''}${delta.toFixed(2)}).`,
          blockIds,
          citations,
        });
      }
    }
  }

  // 2. Horizontal Row Product Check: Qty * Unit Price = Amount.
  const qtyCols: number[] = [];
  const priceCols: number[] = [];
  const amountCols: number[] = [];
  for (let c = 0; c < table.colCount; c++) {
    const h = table.headers[c] ?? '';
    if (QTY_HEADER_RE.test(h)) qtyCols.push(c);
    if (UNIT_PRICE_HEADER_RE.test(h)) priceCols.push(c);
    if (AMOUNT_HEADER_RE.test(h) && !UNIT_PRICE_HEADER_RE.test(h)) amountCols.push(c);
  }
  // If a column matched "Total" and another matched "Price", pair the rightmost amount column.
  const qtyCol = qtyCols[0];
  const priceCol = priceCols.find((c) => c !== qtyCol);
  const amountCol =
    amountCols.find((c) => c !== qtyCol && c !== priceCol) ??
    (priceCols.length >= 2 ? priceCols[priceCols.length - 1] : undefined);

  if (qtyCol !== undefined && priceCol !== undefined && amountCol !== undefined && amountCol !== priceCol) {
    for (let r = table.headerRowCount; r < table.rowCount; r++) {
      if (rowFlags[r].isSummary || rowFlags[r].isAdjustment) continue;
      const qCell = getCellAt(table, r, qtyCol);
      const pCell = getCellAt(table, r, priceCol);
      const aCell = getCellAt(table, r, amountCol);
      if (
        !qCell ||
        !pCell ||
        !aCell ||
        qCell.numericValue === undefined ||
        pCell.numericValue === undefined ||
        aCell.numericValue === undefined
      ) {
        continue;
      }
      const computed = qCell.numericValue * pCell.numericValue;
      const stated = aCell.numericValue;
      const delta = Number((computed - stated).toFixed(4));
      const tol = Math.max(0.02, 0.005 * Math.max(Math.abs(computed), Math.abs(stated)));
      const passed = Math.abs(delta) <= tol;
      const { blockIds, citations } = dedupeCitations([qCell, pCell, aCell]);
      checks.push({
        kind: 'row-product',
        status: passed ? 'passed' : 'failed',
        severity: passed ? 'info' : 'error',
        rowIndex: r,
        colIndex: amountCol,
        computedValue: Number(computed.toFixed(4)),
        statedValue: Number(stated.toFixed(4)),
        expected: Number(computed.toFixed(4)),
        observed: Number(stated.toFixed(4)),
        delta,
        unit: aCell.unit ?? pCell.unit,
        message: passed
          ? `Row ${r + 1} product matches (${qCell.numericValue} × ${pCell.numericValue} = ${stated.toFixed(2)}).`
          : `Row ${r + 1} horizontal product mismatch: ${qCell.numericValue} × ${pCell.numericValue} = ${computed.toFixed(2)} vs stated ${stated.toFixed(2)} (delta ${delta > 0 ? '+' : ''}${delta.toFixed(2)}).`,
        blockIds,
        citations,
      });
    }
  }

  // 3. Range Inversions: Min <= Target <= Max (grouped by super-header prefix when present).
  const rangeGroups = new Map<string, { minCol?: number; targetCol?: number; maxCol?: number }>();
  for (let c = 0; c < table.colCount; c++) {
    const fullHeader = table.headers[c] ?? '';
    const parts = fullHeader.split('>').map((s) => s.trim());
    const prefix = parts.length > 1 ? parts.slice(0, -1).join(' > ') : '__root__';
    const leaf = parts[parts.length - 1];
    let group = rangeGroups.get(prefix);
    if (!group) {
      group = {};
      rangeGroups.set(prefix, group);
    }
    if (MIN_HEADER_RE.test(leaf) && group.minCol === undefined) group.minCol = c;
    else if (MAX_HEADER_RE.test(leaf) && group.maxCol === undefined) group.maxCol = c;
    else if (TARGET_HEADER_RE.test(leaf) && group.targetCol === undefined) group.targetCol = c;
  }

  const compareValue = (cell: RecoveredCell, sharedDim?: ParsedCellValue['dimension']): number =>
    sharedDim && cell.dimension === sharedDim && cell.canonicalValue !== undefined
      ? cell.canonicalValue
      : cell.numericValue!;

  for (const [prefix, group] of rangeGroups) {
    if (group.minCol === undefined && group.maxCol === undefined) continue;
    for (let r = table.headerRowCount; r < table.rowCount; r++) {
      if (rowFlags[r].isSummary) continue;
      const minCell = group.minCol !== undefined ? getCellAt(table, r, group.minCol) : undefined;
      const targetCell = group.targetCol !== undefined ? getCellAt(table, r, group.targetCol) : undefined;
      const maxCell = group.maxCol !== undefined ? getCellAt(table, r, group.maxCol) : undefined;

      const dims = [minCell?.dimension, targetCell?.dimension, maxCell?.dimension].filter(Boolean);
      const sharedDim = dims.length > 0 && dims.every((d) => d === dims[0]) ? dims[0] : undefined;

      const minVal = minCell?.numericValue !== undefined ? compareValue(minCell, sharedDim) : undefined;
      const targetVal =
        targetCell?.numericValue !== undefined ? compareValue(targetCell, sharedDim) : undefined;
      const maxVal = maxCell?.numericValue !== undefined ? compareValue(maxCell, sharedDim) : undefined;
      const groupLabel = prefix === '__root__' ? `Row ${r + 1}` : `${prefix} (Row ${r + 1})`;

      if (minVal !== undefined && maxVal !== undefined) {
        const passed = minVal <= maxVal + 1e-9;
        const { blockIds, citations } = dedupeCitations([minCell!, maxCell!]);
        checks.push({
          kind: 'min-max-range',
          status: passed ? 'passed' : 'failed',
          severity: passed ? 'info' : 'error',
          rowIndex: r,
          colIndex: group.minCol,
          computedValue: Number(maxVal.toFixed(4)),
          statedValue: Number(minVal.toFixed(4)),
          expected: Number(maxVal.toFixed(4)),
          observed: Number(minVal.toFixed(4)),
          delta: Number((minVal - maxVal).toFixed(4)),
          unit: sharedDim ? minCell?.canonicalUnit : minCell?.unit ?? maxCell?.unit,
          message: passed
            ? `${groupLabel} bounds valid (Min ${minVal} <= Max ${maxVal}).`
            : `${groupLabel} range inversion: Min (${minVal}) exceeds Max (${maxVal}).`,
          blockIds,
          citations,
        });
      }

      if (targetVal !== undefined && minVal !== undefined && targetVal < minVal - 1e-9) {
        const { blockIds, citations } = dedupeCitations([minCell!, targetCell!]);
        checks.push({
          kind: 'min-max-range',
          status: 'failed',
          severity: 'error',
          rowIndex: r,
          colIndex: group.targetCol,
          computedValue: Number(minVal.toFixed(4)),
          statedValue: Number(targetVal.toFixed(4)),
          expected: Number(minVal.toFixed(4)),
          observed: Number(targetVal.toFixed(4)),
          delta: Number((targetVal - minVal).toFixed(4)),
          unit: sharedDim ? targetCell?.canonicalUnit : targetCell?.unit,
          message: `${groupLabel} target (${targetVal}) is below Min (${minVal}).`,
          blockIds,
          citations,
        });
      }

      if (targetVal !== undefined && maxVal !== undefined && targetVal > maxVal + 1e-9) {
        const { blockIds, citations } = dedupeCitations([targetCell!, maxCell!]);
        checks.push({
          kind: 'min-max-range',
          status: 'failed',
          severity: 'error',
          rowIndex: r,
          colIndex: group.targetCol,
          computedValue: Number(maxVal.toFixed(4)),
          statedValue: Number(targetVal.toFixed(4)),
          expected: Number(maxVal.toFixed(4)),
          observed: Number(targetVal.toFixed(4)),
          delta: Number((targetVal - maxVal).toFixed(4)),
          unit: sharedDim ? targetCell?.canonicalUnit : targetCell?.unit,
          message: `${groupLabel} target (${targetVal}) exceeds Max (${maxVal}).`,
          blockIds,
          citations,
        });
      }
    }
  }

  // 4. Inline single-cell range inversions (e.g. "50 - 30 °C").
  for (const cell of table.cells) {
    if (cell.isHeader || cell.dataType !== 'range') continue;
    if (cell.rangeMin !== undefined && cell.rangeMax !== undefined && cell.rangeMin > cell.rangeMax + 1e-9) {
      const { blockIds, citations } = dedupeCitations([cell]);
      checks.push({
        kind: 'min-max-range',
        status: 'failed',
        severity: 'error',
        rowIndex: cell.rowStart,
        colIndex: cell.colStart,
        computedValue: cell.rangeMax,
        statedValue: cell.rangeMin,
        expected: cell.rangeMax,
        observed: cell.rangeMin,
        delta: Number((cell.rangeMin - cell.rangeMax).toFixed(4)),
        unit: cell.unit,
        message: `Inline range inversion in cell "${cell.text}": lower bound ${cell.rangeMin} exceeds upper bound ${cell.rangeMax}.`,
        blockIds,
        citations,
      });
    }
  }

  return checks;
}

/**
 * Run deterministic arithmetic, range, percentage, and duration validation checks on
 * a `RecoveredTable` and return all detected `TableValidationIssue[]` with computed vs
 * stated values, deltas, and cited physical `blockIds`.
 */
export function validateTableArithmetic(table: RecoveredTable): TableValidationIssue[] {
  return runAllTableValidations(table).filter(
    (check): check is TableValidationIssue => check.status === 'failed',
  );
}

// ============================================================================
// Public Entrypoint: `recoverTables`
// ============================================================================

function normalizeSourcesInput(
  input: RecoverTablesInput,
  defaultSourceId: string,
): { sourceId: string; blocks: readonly SpatialBlockLike[] }[] {
  if (input.length === 0) return [];
  const first = input[0];

  // Array of per-page arrays: `SpatialBlockLike[][]`.
  if (Array.isArray(first)) {
    const pages = input as readonly (readonly SpatialBlockLike[])[];
    const flattened: SpatialBlockLike[] = [];
    for (let p = 0; p < pages.length; p++) {
      for (const block of pages[p]) {
        flattened.push({ ...block, page: block.page ?? p + 1 });
      }
    }
    return [{ sourceId: defaultSourceId, blocks: flattened }];
  }

  // Array of source objects: `{ id?, sourceId?, blocks }[]`.
  if (typeof first === 'object' && first !== null && 'blocks' in first && Array.isArray((first as TableSourceLike).blocks)) {
    return (input as readonly TableSourceLike[]).map((src, idx) => ({
      sourceId: src.sourceId ?? src.id ?? `source-${idx + 1}`,
      blocks: src.blocks,
    }));
  }

  // Flat block array: `SpatialBlockLike[]`.
  return [{ sourceId: defaultSourceId, blocks: input as readonly SpatialBlockLike[] }];
}

/**
 * Recover structured tables (borderless, ruled, spanned, multi-line, multi-page, AND
 * native structured tab/pipe/markdown/Office table rows) across one or more pages or sources.
 */
export function recoverTables(
  pagesOrSources: RecoverTablesInput,
  options: TableRecoveryOptions = {},
): RecoveredTable[] {
  const defaultSourceId = options.sourceId ?? 'source-1';
  const maxDrift = options.maxStitchCenterDrift ?? 0.045;
  const minTypeSim = options.minStitchTypeSimilarity ?? 0.72;
  const ignoreRunning = options.ignoreRunningHeadersFooters ?? true;
  const minTableRows = options.minTableRows ?? 2;

  const sources = normalizeSourcesInput(pagesOrSources, defaultSourceId);
  const allTables: RecoveredTable[] = [];

  for (let sIdx = 0; sIdx < sources.length; sIdx++) {
    const { sourceId, blocks } = sources[sIdx];
    if (blocks.length === 0) continue;

    // Detect repeating running headers/footers across pages so they never split multi-page tables.
    const runningExcluded = new Set<string>();
    if (ignoreRunning) {
      const running = detectRunningHeadersFooters(blocks);
      for (const id of running.headerBlockIds) runningExcluded.add(id);
      for (const id of running.footerBlockIds) runningExcluded.add(id);
    }

    // Group blocks by page.
    const byPage = new Map<number, { block: SpatialBlockLike; index: number; blockId: string }[]>();
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const blockId = resolveBlockId(block, i);
      if (runningExcluded.has(blockId)) continue;
      const page = block.page ?? 1;
      let list = byPage.get(page);
      if (!list) {
        list = [];
        byPage.set(page, list);
      }
      list.push({ block, index: i, blockId });
    }

    const tablesByPage = new Map<number, RecoveredTable[]>();
    const headingsByPage = new Map<number, { y0: number; y1: number }[]>();
    const nonTableBlocksByPage = new Map<number, { y0: number; y1: number }[]>();
    const sortedPages = [...byPage.keys()].sort((a, b) => a - b);

    for (const page of sortedPages) {
      const entries = byPage.get(page)!;
      const pageTables: RecoveredTable[] = [];
      const pageHeadings: { y0: number; y1: number }[] = [];

      // 1. Extract contiguous runs of native structured table rows (cells / tab / pipe / markdown).
      const consumedNative = new Set<number>();
      let nativeSeq = 0;

      interface NativeRowEntry {
        cells: string[];
        block: SpatialBlockLike;
        blockId: string;
        box: Box1000;
        confidence: number;
      }

      let activeRun: NativeRowEntry[] = [];
      const flushNativeRun = () => {
        if (activeRun.length >= minTableRows) {
          const colCount = Math.max(...activeRun.map((r) => r.cells.length));
          if (colCount >= 2) {
            const drafts: GridRowDraft[] = activeRun.map((entry, rIdx) => ({
              rowIndex: rIdx,
              page,
              y0: entry.box[1],
              y1: entry.box[3],
              cells: entry.cells.map((txt, cIdx) => ({
                colStart: cIdx,
                colEnd: cIdx,
                text: txt,
                blockIds: [entry.blockId],
                box: entry.box,
                confidence: entry.confidence,
                parsed: parseCellValue(txt),
              })),
            }));
            const headerRowCount = detectHeaderRowCount(drafts, colCount);
            pageTables.push(
              finalizeTable(
                `${sourceId}-p${page}-nt${++nativeSeq}`,
                sourceId,
                'native-structured',
                [page],
                colCount,
                [],
                drafts,
                headerRowCount,
              ),
            );
          }
        }
        activeRun = [];
      };

      for (const entry of entries) {
        if (entry.block.kind === 'heading' && isValidBox(entry.block.bbox)) {
          const b = toBox1000(entry.block.bbox);
          pageHeadings.push({ y0: b[1], y1: b[3] });
        }
        const splitCells = splitNativeTableRow(entry.block);
        if (splitCells !== undefined) {
          consumedNative.add(entry.index);
          if (splitCells.length === 0) continue; // markdown separator row
          const box: Box1000 = isValidBox(entry.block.bbox) ? toBox1000(entry.block.bbox) : [0, 0, 0, 0];
          const conf =
            entry.block.method === 'ocr'
              ? clamp01(entry.block.confidence ?? 0.78)
              : clamp01(entry.block.confidence ?? 0.98);
          if (activeRun.length > 0 && Math.abs(activeRun[0].cells.length - splitCells.length) > 1) {
            flushNativeRun();
          }
          activeRun.push({
            cells: splitCells,
            block: entry.block,
            blockId: entry.blockId,
            box,
            confidence: conf,
          });
        } else {
          flushNativeRun();
        }
      }
      flushNativeRun();

      // 2. Recover positioned visual borderless/ruled tables from remaining blocks with bboxes.
      const visualBlocks: VisualBlock[] = [];
      for (const entry of entries) {
        if (consumedNative.has(entry.index)) continue;
        if (!isValidBox(entry.block.bbox)) continue;
        if (entry.block.kind === 'caption' || entry.block.kind === 'diagram') continue;
        const box = toBox1000(entry.block.bbox);
        const conf =
          entry.block.method === 'ocr'
            ? clamp01(entry.block.confidence ?? 0.78)
            : clamp01(entry.block.confidence ?? 0.95);
        visualBlocks.push({
          block: entry.block,
          index: entry.index,
          blockId: entry.blockId,
          page,
          box,
          parsed: parseCellValue(entry.block.text),
          confidence: conf,
        });
      }

      if (visualBlocks.length >= 4) {
        const { tables: visualTables } = recoverVisualTablesOnPage(
          visualBlocks,
          page,
          sourceId,
          minTableRows,
          sourceId,
        );
        pageTables.push(...visualTables);
      }

      // Sort tables on the page top-to-bottom by their first positioned cell.
      pageTables.sort((a, b) => {
        const ay = a.cells.find((c) => c.bbox)?.bbox?.[1] ?? 0;
        const by = b.cells.find((c) => c.bbox)?.bbox?.[1] ?? 0;
        return ay - by;
      });

      // Track positioned non-table blocks on this page so prose paragraphs separating two
      // distinct tables across a page break prevent spurious cross-page stitching.
      const tableBlockIds = new Set<string>();
      for (const tbl of pageTables) {
        for (const c of tbl.cells) {
          for (const bid of c.blockIds) tableBlockIds.add(bid);
        }
      }
      const pageNonTable: { y0: number; y1: number }[] = [];
      for (const entry of entries) {
        if (tableBlockIds.has(entry.blockId)) continue;
        if (!isValidBox(entry.block.bbox)) continue;
        const b = toBox1000(entry.block.bbox);
        pageNonTable.push({ y0: b[1], y1: b[3] });
      }

      if (pageTables.length > 0) tablesByPage.set(page, pageTables);
      if (pageHeadings.length > 0) headingsByPage.set(page, pageHeadings);
      if (pageNonTable.length > 0) nonTableBlocksByPage.set(page, pageNonTable);
    }

    // 3. Multi-page table stitching across consecutive pages of this source.
    const stitched = stitchMultiPageTables(
      tablesByPage,
      headingsByPage,
      nonTableBlocksByPage,
      maxDrift,
      minTypeSim,
    );
    allTables.push(...stitched);
  }

  return allTables;
}
