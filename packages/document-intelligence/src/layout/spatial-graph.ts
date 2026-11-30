/**
 * Layer 1 — Spatial k-NN Edge-Featured Graph & Distant Header-to-Line-Item Binding.
 *
 * Models every positioned document block as a LayoutLMv3-inspired node in `[0, 1000]`
 * space and constructs:
 *   1. Quadrant-balanced directional k-NN edges (`k = 8`: up to 2 nearest neighbors per
 *      direction Right / Below / Left / Above with nearest backfill).
 *   2. Global top-band metadata header-anchor edges connecting document/page headers
 *      (`Batch`, `Lot`, `Model`, `Device`, `Protocol`, `Patient`, `Station`, `Revision`,
 *      `Order`, `Invoice`, `Date`, `ID`) to downstream section and line-item anchors.
 *
 * Each directed edge carries a 15-dimensional relative geometry vector:
 *   `[dx, dy, gapX, gapY, euclideanDist, cosTheta, sinTheta, iouX, iouY,
 *     logWidthRatio, logHeightRatio, alignLeft, alignRight, alignMidY, interveningNorm]`
 *
 * A lightweight 1-hop edge-featured message-passing pass incorporates sibling-column
 * structural consistency and competitive nomination suppression, followed by
 * neighborhood softmax attention to classify edges into:
 *   `KEY_VALUE | HEADER_TO_LINE_ITEM | CAPTION_TO_FIGURE | CONTINUATION | NONE`.
 *
 * Zero Node-only imports; pure ES2022 compatible with Web Workers and Node 24.
 */

import { classifyFieldLabel, type FieldKind } from '../fields/labels.ts';
import {
  clamp01,
  cx,
  cy,
  extractSpatialBlockFeatures,
  height,
  iouX,
  iouY,
  overlapX,
  overlapY,
  width,
  type Box1000,
  type SpatialBlockFeatures,
  type SpatialBlockLike,
} from './coords.ts';

/** Directed semantic relationship between two spatial blocks. */
export type SpatialEdgeRelation =
  | 'KEY_VALUE'
  | 'HEADER_TO_LINE_ITEM'
  | 'CAPTION_TO_FIGURE'
  | 'CONTINUATION'
  | 'NONE';

/** Exact 15-dimensional relative geometry edge vector. */
export type EdgeFeatureVector15 = readonly [
  dx: number,
  dy: number,
  gapX: number,
  gapY: number,
  euclideanDist: number,
  cosTheta: number,
  sinTheta: number,
  iouX: number,
  iouY: number,
  logWidthRatio: number,
  logHeightRatio: number,
  alignLeft: number,
  alignRight: number,
  alignMidY: number,
  interveningNorm: number,
];

/** Named view of the 15-dimensional edge geometry features. */
export interface SpatialEdgeGeometry {
  dx: number;
  dy: number;
  gapX: number;
  gapY: number;
  euclideanDist: number;
  cosTheta: number;
  sinTheta: number;
  iouX: number;
  iouY: number;
  logWidthRatio: number;
  logHeightRatio: number;
  alignLeft: boolean;
  alignRight: boolean;
  alignMidY: boolean;
  interveningBlockCount: number;
  interveningNorm: number;
}

/** Graph node wrapping a block's LayoutLMv3 spatial features and semantic cues. */
export interface SpatialGraphNode {
  blockId: string;
  index: number;
  page: number;
  text: string;
  kind: string;
  box: Box1000;
  features: SpatialBlockFeatures;
  fieldKind?: FieldKind;
  isLabelCandidate: boolean;
  isMetadataHeader: boolean;
  metadataHeaderKey?: string;
  inlineMetadataValue?: string;
  isLineItemAnchor: boolean;
  isCaptionCandidate: boolean;
  isFigureOrTable: boolean;
}

/** Directed edge in the spatial k-NN + header-anchor graph. */
export interface SpatialGraphEdge {
  sourceId: string;
  targetId: string;
  sourceIndex: number;
  targetIndex: number;
  page: number;
  targetPage: number;
  edgeKind: 'knn' | 'header-anchor';
  quadrant: 'right' | 'below' | 'left' | 'above' | 'header';
  geometry: SpatialEdgeGeometry;
  /** 15-dimensional relative geometry feature vector. */
  edgeVector: EdgeFeatureVector15;
  /** Raw relation logits after 1-hop structural message passing. */
  logits: Record<SpatialEdgeRelation, number>;
  /** Winning semantic relation class. */
  relation: SpatialEdgeRelation;
  /** Calibrated edge confidence in `[0, 1]`. */
  confidence: number;
  /** Neighborhood softmax attention weight in `(0, 1]`. */
  attentionScore: number;
  /** Auditable reason codes explaining why this edge received its classification. */
  reasonCodes: string[];
}

/** Complete spatial k-NN + global header-anchor graph over a set of blocks. */
export interface SpatialGraph {
  nodes: SpatialGraphNode[];
  edges: SpatialGraphEdge[];
  nodeById: ReadonlyMap<string, SpatialGraphNode>;
  outgoingById: ReadonlyMap<string, SpatialGraphEdge[]>;
  incomingById: ReadonlyMap<string, SpatialGraphEdge[]>;
  k: number;
}

/** Structured key-value or distant header-to-line-item link extracted from the spatial graph. */
export interface SpatialKeyValueLink {
  labelBlockId: string;
  valueBlockId: string;
  labelText: string;
  valueText: string;
  relation: Exclude<SpatialEdgeRelation, 'NONE'>;
  layout: 'aligned' | 'stacked' | 'distant-header' | 'adjacent';
  page: number;
  targetPage: number;
  fieldKind?: FieldKind | string;
  confidence: number;
  attentionScore: number;
  reasonCodes: string[];
}

/** Configuration options for `buildSpatialGraph` and `extractSpatialKeyValueLinks`. */
export interface SpatialGraphOptions {
  /** Number of quadrant-balanced k-NN neighbors per node. Default `8`. */
  k?: number;
  /** Bottom `y1` threshold in `[0, 1000]` defining the top metadata header band. Default `260`. */
  headerBandMaxY?: number;
  /** Maximum downstream line-item anchors connected per metadata header. Default `24`. */
  maxHeaderTargets?: number;
  /** Propagate top-band metadata headers across continuation pages until superseded. Default `true`. */
  propagateHeadersAcrossPages?: boolean;
  /** Softmax temperature for neighborhood attention normalization. Default `1.0`. */
  attentionTemperature?: number;
  /** Minimum confidence threshold for emitting extracted KV/header links. Default `0.45`. */
  minLinkConfidence?: number;
}

const METADATA_HEADER_KEYWORDS = [
  'batch',
  'lot',
  'model',
  'device',
  'protocol',
  'patient',
  'station',
  'revision',
  'rev',
  'order',
  'invoice',
  'date',
  'id',
  'serial',
  'sop',
  'specimen',
  'workstation',
  'document',
  'doc',
  'ref',
  'reference',
  'charge',
  'chargennummer',
  'protokoll',
  'auftrag',
  'rechnung',
  'datum',
  'numéro',
  'numero',
] as const;

const METADATA_HEADER_RE = new RegExp(
  `^(?:[\\p{L}\\d\\s./#-]{0,20}\\b)?(${METADATA_HEADER_KEYWORDS.join('|')})(?:\\s*(?:no\\.?|num(?:ber)?|id|code|#|name|ref))?\\s*(?:[:：=]|$)`,
  'iu',
);

const INLINE_KV_RE = /^([^:：=]{2,48}?)\s*[:：=]\s*(.+)$/u;
const INLINE_HASH_HEADER_RE = new RegExp(
  `^(${METADATA_HEADER_KEYWORDS.join('|')})(?:\\s*(?:no\\.?|num(?:ber)?|id|code))?\\s*(?:#\\s*([A-Z0-9][\\w./-]*)|([A-Z]{0,4}\\d[\\w./-]*))$`,
  'iu',
);
const CAPTION_RE = /^(?:fig(?:ure)?\.?|abb\.?|illustration|diagram|table|tableau|chart|photo|exhibit)\s*\d*\s*[:.\s–-]/iu;
const STEP_OR_ITEM_RE = /^(?:(?:step|stage|phase|schritt|étape|etape|paso|item|line|pos\.?)\s*#?\d+\b|\d+(?:\.\d+)*[.)]\s+|[-*•☐✓]\s+|[A-Z]{2,6}[-_]\d{2,}\b)/iu;

function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

function stripTrailingColon(text: string): string {
  return text.trim().replace(/[:：=]\s*$/u, '').trim();
}

function looksLikePrintedLabel(text: string, feat: SpatialBlockFeatures): {
  isLabel: boolean;
  fieldKind?: FieldKind;
  hasInline: boolean;
} {
  const trimmed = text.trim();
  if (!trimmed) return { isLabel: false, hasInline: false };

  const inlineMatch = INLINE_KV_RE.exec(trimmed);
  if (inlineMatch) {
    const keyPart = inlineMatch[1].trim();
    const fk = classifyFieldLabel(keyPart)?.kind;
    return { isLabel: false, fieldKind: fk, hasInline: true };
  }

  const clean = stripTrailingColon(trimmed);
  const fk = classifyFieldLabel(clean)?.kind;
  if (fk) return { isLabel: true, fieldKind: fk, hasInline: false };

  if (feat.endsWithColon && feat.wordCount >= 1 && feat.wordCount <= 6 && clean.length <= 48) {
    return { isLabel: true, hasInline: false };
  }

  if (
    METADATA_HEADER_RE.test(clean) &&
    feat.wordCount <= 4 &&
    clean.length <= 36 &&
    !feat.isNumericOrCode
  ) {
    return { isLabel: true, hasInline: false };
  }

  return { isLabel: false, hasInline: false };
}

function parseMetadataHeaderInfo(
  text: string,
  feat: SpatialBlockFeatures,
  headerBandMaxY: number,
  blockKind?: string,
): { isHeader: boolean; key?: string; inlineValue?: string } {
  if (!feat.hasBox || feat.box[3] > headerBandMaxY) return { isHeader: false };
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 90) return { isHeader: false };

  const inlineMatch = INLINE_KV_RE.exec(trimmed);
  if (inlineMatch) {
    const key = inlineMatch[1].trim();
    const val = inlineMatch[2].trim();
    if (val.length > 0 && (METADATA_HEADER_RE.test(key) || classifyFieldLabel(key) !== undefined)) {
      return { isHeader: true, key, inlineValue: val };
    }
  }

  // Inline hash/code headers without colon (e.g. "Batch #402", "SOP-12", "Rev 2.1", "Lot #99A").
  const hashMatch = INLINE_HASH_HEADER_RE.exec(trimmed);
  if (hashMatch) {
    const key = hashMatch[1].trim();
    const val = (hashMatch[2] ? `#${hashMatch[2]}` : hashMatch[3] ?? '').trim();
    if (val.length > 0) {
      return { isHeader: true, key, inlineValue: val };
    }
  }

  // Bare headings without a colon/value (e.g. "Sterilization Protocol") are section titles, not metadata keys.
  if (blockKind === 'heading' && !feat.endsWithColon) return { isHeader: false };

  const clean = stripTrailingColon(trimmed);
  if (
    clean.length >= 2 &&
    clean.length <= 40 &&
    feat.wordCount <= 4 &&
    !feat.isNumericOrCode &&
    (METADATA_HEADER_RE.test(clean) ||
      ['identifier', 'date', 'operator'].includes(classifyFieldLabel(clean)?.kind ?? ''))
  ) {
    return { isHeader: true, key: clean };
  }

  return { isHeader: false };
}

/**
 * Count how many third-party blocks physically intrude into the directional corridor
 * between `src` and `dst`. Critical for blocking cross-column false links.
 */
function countInterveningBlocks(
  src: SpatialGraphNode,
  dst: SpatialGraphNode,
  pageNodes: readonly SpatialGraphNode[],
): number {
  const a = src.box;
  const b = dst.box;
  const alignedRow = overlapY(a, b) >= 0.35;
  const alignedCol = overlapX(a, b) >= 0.35;

  let corrX0: number;
  let corrX1: number;
  let corrY0: number;
  let corrY1: number;

  if (alignedRow && Math.abs(cx(b) - cx(a)) > Math.abs(cy(b) - cy(a))) {
    // Horizontal corridor strictly between the facing vertical edges of src and dst.
    corrX0 = Math.min(a[2], b[2]) + 1;
    corrX1 = Math.max(a[0], b[0]) - 1;
    corrY0 = Math.min(a[1], b[1]);
    corrY1 = Math.max(a[3], b[3]);
    if (corrX1 <= corrX0) return 0;
  } else if (alignedCol) {
    // Vertical corridor strictly between the facing horizontal edges of src and dst.
    corrX0 = Math.min(a[0], b[0]);
    corrX1 = Math.max(a[2], b[2]);
    corrY0 = Math.min(a[3], b[3]) + 1;
    corrY1 = Math.max(a[1], b[1]) - 1;
    if (corrY1 <= corrY0) return 0;
  } else {
    // Diagonal corridor between centers.
    const xMin = Math.min(cx(a), cx(b));
    const xMax = Math.max(cx(a), cx(b));
    const yMin = Math.min(cy(a), cy(b));
    const yMax = Math.max(cy(a), cy(b));
    corrX0 = xMin + 4;
    corrX1 = xMax - 4;
    corrY0 = yMin + 4;
    corrY1 = yMax - 4;
    if (corrX1 <= corrX0 || corrY1 <= corrY0) return 0;
  }

  let count = 0;
  for (const other of pageNodes) {
    if (other.index === src.index || other.index === dst.index) continue;
    const ob = other.box;
    const ix = Math.max(0, Math.min(ob[2], corrX1) - Math.max(ob[0], corrX0));
    const iy = Math.max(0, Math.min(ob[3], corrY1) - Math.max(ob[1], corrY0));
    if (ix > 2 && iy > 2) {
      const otherArea = Math.max(1, width(ob) * height(ob));
      if ((ix * iy) / otherArea >= 0.2 || (alignedRow && iy >= Math.min(height(a), height(b)) * 0.4)) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Compute the 15-dimensional relative geometry edge vector between `src` and `dst`.
 */
function computeEdgeGeometry(
  src: SpatialGraphNode,
  dst: SpatialGraphNode,
  pageNodes: readonly SpatialGraphNode[],
): { geometry: SpatialEdgeGeometry; vector: EdgeFeatureVector15 } {
  const a = src.box;
  const b = dst.box;
  const acx = cx(a);
  const acy = cy(a);
  const bcx = cx(b);
  const bcy = cy(b);

  const rawDx = bcx - acx;
  const rawDy = bcy - acy;
  const rawDist = Math.hypot(rawDx, rawDy);

  const dx = rawDx / 1000;
  const dy = rawDy / 1000;
  const gapX = (bcx >= acx ? b[0] - a[2] : a[0] - b[2]) / 1000;
  const gapY = (bcy >= acy ? b[1] - a[3] : a[1] - b[3]) / 1000;
  const euclideanDist = clamp01(rawDist / (1000 * Math.SQRT2));
  const cosTheta = rawDist > 1e-6 ? rawDx / rawDist : 1;
  const sinTheta = rawDist > 1e-6 ? rawDy / rawDist : 0;

  const ix = iouX(a, b);
  const iy = iouY(a, b);
  const logWidthRatio = Math.log((width(b) + 1) / (width(a) + 1));
  const logHeightRatio = Math.log((height(b) + 1) / (height(a) + 1));

  const alignLeft = Math.abs(a[0] - b[0]) <= 16;
  const alignRight = Math.abs(a[2] - b[2]) <= 16;
  const midYTol = Math.max(8, 0.5 * Math.min(height(a), height(b)));
  const alignMidY = Math.abs(acy - bcy) <= midYTol && overlapY(a, b) >= 0.35;

  const interveningBlockCount =
    src.page === dst.page ? countInterveningBlocks(src, dst, pageNodes) : 0;
  const interveningNorm = Math.min(1, interveningBlockCount / 5);

  const geometry: SpatialEdgeGeometry = {
    dx,
    dy,
    gapX,
    gapY,
    euclideanDist,
    cosTheta,
    sinTheta,
    iouX: ix,
    iouY: iy,
    logWidthRatio,
    logHeightRatio,
    alignLeft,
    alignRight,
    alignMidY,
    interveningBlockCount,
    interveningNorm,
  };

  const vector: EdgeFeatureVector15 = [
    dx,
    dy,
    gapX,
    gapY,
    euclideanDist,
    cosTheta,
    sinTheta,
    ix,
    iy,
    logWidthRatio,
    logHeightRatio,
    alignLeft ? 1 : 0,
    alignRight ? 1 : 0,
    alignMidY ? 1 : 0,
    interveningNorm,
  ];

  return { geometry, vector };
}

function edgeDistanceMetric(a: Box1000, b: Box1000): number {
  const gx = Math.max(0, Math.max(a[0] - b[2], b[0] - a[2]));
  const gy = Math.max(0, Math.max(a[1] - b[3], b[1] - a[3]));
  return Math.hypot(gx, gy) + 0.12 * Math.hypot(cx(b) - cx(a), cy(b) - cy(a));
}

function classifyQuadrant(src: Box1000, dst: Box1000): 'right' | 'below' | 'left' | 'above' {
  const dx = cx(dst) - cx(src);
  const dy = cy(dst) - cy(src);
  if (overlapY(src, dst) >= 0.35 && Math.abs(dx) >= 4) {
    return dx >= 0 ? 'right' : 'left';
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left';
  }
  return dy >= 0 ? 'below' : 'above';
}

/**
 * Score base edge relation logits from `[node_i, node_j, edge_ij]` before 1-hop
 * structural consistency message passing.
 */
function scoreBaseEdgeLogits(
  src: SpatialGraphNode,
  dst: SpatialGraphNode,
  geom: SpatialEdgeGeometry,
  edgeKind: 'knn' | 'header-anchor',
): { logits: Record<SpatialEdgeRelation, number>; reasons: string[] } {
  const reasons: string[] = [];
  const logits: Record<SpatialEdgeRelation, number> = {
    KEY_VALUE: -3.5,
    HEADER_TO_LINE_ITEM: -4.0,
    CAPTION_TO_FIGURE: -4.0,
    CONTINUATION: -3.5,
    NONE: 0.4,
  };

  // 1. KEY_VALUE relation: printed label -> right-aligned or stacked-below value.
  if (
    src.page === dst.page &&
    src.isLabelCandidate &&
    !dst.isLabelCandidate &&
    !dst.isMetadataHeader &&
    !dst.features.endsWithColon &&
    !dst.isCaptionCandidate &&
    geom.interveningBlockCount === 0
  ) {
    const srcH = Math.max(10, height(src.box));
    const dstH = Math.max(10, height(dst.box));

    // Aligned right on same horizontal band (includes distant right-aligned values when corridor is clear).
    if (
      geom.dx > 0 &&
      (geom.alignMidY || overlapY(src.box, dst.box) >= 0.42) &&
      geom.gapX >= -0.008 &&
      geom.gapX <= 0.78
    ) {
      let kv = 1.65;
      if (src.features.endsWithColon) {
        kv += 0.9;
        reasons.push('label_ends_with_colon');
      }
      if (src.fieldKind) {
        kv += 0.75;
        reasons.push(`field_kind_${src.fieldKind}`);
      }
      if (dst.features.isNumericOrCode) {
        kv += 0.45;
        reasons.push('value_numeric_or_code');
      }
      kv -= Math.max(0, geom.gapX) * 1.5;
      kv -= Math.abs(geom.dy) * 4.0;
      if (Math.abs(geom.logHeightRatio) <= 0.45) kv += 0.25;
      reasons.push('aligned_right_clear_corridor');
      logits.KEY_VALUE = kv;
    } else if (
      // Stacked directly beneath label in a boxed/column form.
      geom.dy > 0 &&
      geom.gapY >= -0.004 &&
      geom.gapY <= Math.min(0.065, Math.max(0.025, (srcH * 2.4) / 1000)) &&
      (geom.alignLeft || overlapX(src.box, dst.box) >= 0.3 || Math.abs(cx(src.box) - cx(dst.box)) <= Math.max(width(src.box), width(dst.box)) * 0.6) &&
      dstH <= srcH * 2.8
    ) {
      let kv = 1.25;
      if (src.features.endsWithColon) {
        kv += 0.75;
        reasons.push('label_ends_with_colon');
      }
      if (src.fieldKind) {
        kv += 0.7;
        reasons.push(`field_kind_${src.fieldKind}`);
      }
      if (geom.alignLeft) {
        kv += 0.45;
        reasons.push('stacked_left_aligned');
      }
      if (dst.features.isNumericOrCode) {
        kv += 0.4;
        reasons.push('value_numeric_or_code');
      }
      kv -= Math.max(0, geom.gapY) * 14.0;
      reasons.push('stacked_below_clear_corridor');
      logits.KEY_VALUE = kv;
    }
  } else if (src.isLabelCandidate && geom.interveningBlockCount > 0) {
    logits.KEY_VALUE = -4.5 - geom.interveningBlockCount;
    reasons.push('blocked_by_intervening_blocks');
  }

  // 2. HEADER_TO_LINE_ITEM relation: top-band metadata header -> downstream section / line-item anchor.
  if (
    src.isMetadataHeader &&
    dst.isLineItemAnchor &&
    (dst.page > src.page || (dst.page === src.page && dst.box[1] > src.box[3] + 15))
  ) {
    let hScore = 1.65;
    if (src.inlineMetadataValue) {
      hScore += 0.75;
      reasons.push('inline_metadata_header');
    } else {
      reasons.push('top_band_metadata_header');
    }
    if (dst.kind === 'table' || dst.kind === 'list' || STEP_OR_ITEM_RE.test(dst.text.trim())) {
      hScore += 0.55;
      reasons.push('structured_line_item_anchor');
    } else if (dst.kind === 'heading') {
      hScore += 0.35;
      reasons.push('section_heading_anchor');
    }
    if (dst.page > src.page) {
      hScore -= 0.15;
      reasons.push('cross_page_header_propagation');
    }
    if (edgeKind === 'header-anchor') {
      hScore += 0.25;
    }
    logits.HEADER_TO_LINE_ITEM = hScore;
  }

  // 3. CAPTION_TO_FIGURE relation: caption -> adjacent figure/diagram/table.
  if (
    src.page === dst.page &&
    src.isCaptionCandidate &&
    dst.isFigureOrTable &&
    geom.interveningBlockCount === 0
  ) {
    const closeVert = overlapX(src.box, dst.box) >= 0.25 && Math.abs(geom.gapY) <= 0.12;
    const closeHoriz = overlapY(src.box, dst.box) >= 0.25 && Math.abs(geom.gapX) <= 0.12;
    if (closeVert || closeHoriz) {
      let cScore = 2.1 - 4.0 * Math.min(Math.abs(geom.gapX), Math.abs(geom.gapY));
      if (src.kind === 'caption') cScore += 0.5;
      reasons.push('caption_adjacent_to_figure_or_table');
      logits.CAPTION_TO_FIGURE = cScore;
    }
  }

  // 4. CONTINUATION relation: stacked same-column prose/value continuation directly below.
  if (
    src.page === dst.page &&
    !src.isLabelCandidate &&
    !dst.isLabelCandidate &&
    !src.isCaptionCandidate &&
    !dst.isCaptionCandidate &&
    !src.isMetadataHeader &&
    geom.dy > 0 &&
    geom.interveningBlockCount === 0 &&
    (geom.alignLeft || overlapX(src.box, dst.box) >= 0.55) &&
    geom.gapY >= -0.004 &&
    geom.gapY <= Math.min(0.045, Math.max(0.018, (height(src.box) * 1.7) / 1000)) &&
    Math.abs(geom.logHeightRatio) <= 0.35
  ) {
    const srcTrim = src.text.trim();
    const dstTrim = dst.text.trim();
    const endsSentence = /[.!?]\s*$/u.test(srcTrim);
    const startsLower = /^\p{Ll}/u.test(dstTrim);
    const isNewItem = STEP_OR_ITEM_RE.test(dstTrim);
    if (!isNewItem) {
      let cont = 1.05 - Math.max(0, geom.gapY) * 16.0;
      if (geom.alignLeft) cont += 0.45;
      if (!endsSentence) cont += 0.4;
      if (startsLower) {
        cont += 0.65;
        reasons.push('lowercase_continuation');
      }
      reasons.push('same_column_stacked_continuation');
      logits.CONTINUATION = cont;
    }
  }

  return { logits, reasons };
}

/**
 * Construct a quadrant-balanced k-NN edge-featured spatial graph (`k = 8`) augmented
 * with global top-band metadata header-anchor edges.
 */
export function buildSpatialGraph(
  blocks: readonly SpatialBlockLike[],
  options: SpatialGraphOptions = {},
): SpatialGraph {
  const k = Math.max(1, options.k ?? 8);
  const headerBandMaxY = options.headerBandMaxY ?? 260;
  const maxHeaderTargets = options.maxHeaderTargets ?? 24;
  const propagateHeadersAcrossPages = options.propagateHeadersAcrossPages ?? true;
  const temperature = Math.max(0.1, options.attentionTemperature ?? 1.0);

  const feats = extractSpatialBlockFeatures(blocks);
  const nodes: SpatialGraphNode[] = [];
  const nodeById = new Map<string, SpatialGraphNode>();
  const nodesByPage = new Map<number, SpatialGraphNode[]>();

  // Build spatial nodes for all positioned blocks.
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const feat = feats[i];
    if (!feat.hasBox) continue;

    const labelInfo = looksLikePrintedLabel(block.text, feat);
    const headerInfo = parseMetadataHeaderInfo(block.text, feat, headerBandMaxY, block.kind);
    const trimmed = block.text.trim();
    const isCaptionCandidate = block.kind === 'caption' || CAPTION_RE.test(trimmed);
    const isFigureOrTable =
      block.kind === 'diagram' ||
      block.kind === 'table' ||
      block.role === 'figure-text' ||
      /\b(?:figure|diagram|chart|image|photo)\b/iu.test(trimmed);

    const isLineItemAnchor =
      !headerInfo.isHeader &&
      !isCaptionCandidate &&
      feat.box[1] > Math.min(headerBandMaxY - 40, 200) &&
      (block.kind === 'table' ||
        block.kind === 'list' ||
        block.kind === 'heading' ||
        block.stepNumber !== undefined ||
        block.role === 'procedure-step' ||
        block.role === 'activity' ||
        STEP_OR_ITEM_RE.test(trimmed) ||
        (feat.sameRowPeers >= 1 && feat.isLeftMarginAligned) ||
        (block.cells !== undefined && block.cells.length >= 2));

    const isLabelCandidate =
      block.kind === 'heading' && !feat.endsWithColon && block.role !== 'field-label'
        ? false
        : labelInfo.isLabel || block.role === 'field-label';

    const node: SpatialGraphNode = {
      blockId: feat.blockId,
      index: feat.index,
      page: feat.page,
      text: block.text,
      kind: block.kind ?? 'text',
      box: feat.box,
      features: feat,
      fieldKind: labelInfo.fieldKind,
      isLabelCandidate,
      isMetadataHeader: headerInfo.isHeader,
      metadataHeaderKey: headerInfo.key,
      inlineMetadataValue: headerInfo.inlineValue,
      isLineItemAnchor,
      isCaptionCandidate,
      isFigureOrTable,
    };

    nodes.push(node);
    nodeById.set(node.blockId, node);
    let pageList = nodesByPage.get(node.page);
    if (!pageList) {
      pageList = [];
      nodesByPage.set(node.page, pageList);
    }
    pageList.push(node);
  }

  // Fallback anchor promotion: if a page has metadata headers in the top band and body
  // blocks below, but none carried explicit list/table/heading metadata, promote leftmost
  // body blocks below the header band as line-item anchors.
  for (const [, pageNodes] of nodesByPage) {
    const hasHeaders = pageNodes.some((n) => n.isMetadataHeader);
    const hasAnchors = pageNodes.some((n) => n.isLineItemAnchor);
    if (hasHeaders && !hasAnchors) {
      const bodyBelow = pageNodes
        .filter((n) => !n.isMetadataHeader && n.box[1] > headerBandMaxY && !n.isCaptionCandidate)
        .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
      // Promote first node on each distinct visual row band below the header.
      let lastRowY = -100;
      for (const item of bodyBelow) {
        if (Math.abs(cy(item.box) - lastRowY) > Math.max(10, height(item.box) * 0.6)) {
          item.isLineItemAnchor = true;
          lastRowY = cy(item.box);
        }
      }
    }
  }

  interface RawEdge {
    src: SpatialGraphNode;
    dst: SpatialGraphNode;
    edgeKind: 'knn' | 'header-anchor';
    quadrant: 'right' | 'below' | 'left' | 'above' | 'header';
    geometry: SpatialEdgeGeometry;
    edgeVector: EdgeFeatureVector15;
    logits: Record<SpatialEdgeRelation, number>;
    reasons: string[];
  }

  const rawEdges: RawEdge[] = [];
  const seenPair = new Set<string>();
  const addEdge = (
    src: SpatialGraphNode,
    dst: SpatialGraphNode,
    edgeKind: 'knn' | 'header-anchor',
    quadrant: 'right' | 'below' | 'left' | 'above' | 'header',
    pageNodes: readonly SpatialGraphNode[],
  ) => {
    const pairKey = `${src.blockId}->${dst.blockId}`;
    if (seenPair.has(pairKey)) return;
    seenPair.add(pairKey);
    const { geometry, vector } = computeEdgeGeometry(src, dst, pageNodes);
    const { logits, reasons } = scoreBaseEdgeLogits(src, dst, geometry, edgeKind);
    rawEdges.push({
      src,
      dst,
      edgeKind,
      quadrant,
      geometry,
      edgeVector: vector,
      logits,
      reasons,
    });
  };

  // Step 1: Quadrant-balanced k-NN edges per page (`k = 8`, 2 per quadrant + nearest backfill).
  const perQuadrant = Math.max(1, Math.ceil(k / 4));
  for (const [, pageNodes] of nodesByPage) {
    if (pageNodes.length < 2) continue;
    for (const src of pageNodes) {
      const buckets: Record<'right' | 'below' | 'left' | 'above', { dst: SpatialGraphNode; dist: number }[]> = {
        right: [],
        below: [],
        left: [],
        above: [],
      };
      for (const dst of pageNodes) {
        if (dst.index === src.index) continue;
        const q = classifyQuadrant(src.box, dst.box);
        buckets[q].push({ dst, dist: edgeDistanceMetric(src.box, dst.box) });
      }
      const selected = new Set<number>();
      const chosen: { dst: SpatialGraphNode; q: 'right' | 'below' | 'left' | 'above' }[] = [];
      for (const q of ['right', 'below', 'left', 'above'] as const) {
        buckets[q].sort((a, b) => a.dist - b.dist);
        for (const cand of buckets[q].slice(0, perQuadrant)) {
          if (chosen.length >= k) break;
          selected.add(cand.dst.index);
          chosen.push({ dst: cand.dst, q });
        }
      }
      // Backfill remaining slots up to `k` from globally nearest unused peers on the page.
      if (chosen.length < k) {
        const remaining = (['right', 'below', 'left', 'above'] as const)
          .flatMap((q) => buckets[q].map((entry) => ({ ...entry, q })))
          .filter((entry) => !selected.has(entry.dst.index))
          .sort((a, b) => a.dist - b.dist);
        for (const entry of remaining) {
          if (chosen.length >= k) break;
          selected.add(entry.dst.index);
          chosen.push({ dst: entry.dst, q: entry.q });
        }
      }
      for (const entry of chosen) {
        addEdge(src, entry.dst, 'knn', entry.q, pageNodes);
      }
    }
  }

  // Step 2: Global header-anchor edges from top-band metadata headers to line-item anchors.
  const sortedPages = [...nodesByPage.keys()].sort((a, b) => a - b);
  const activeHeadersByKey = new Map<string, SpatialGraphNode>();

  for (const page of sortedPages) {
    const pageNodes = nodesByPage.get(page)!;
    const pageHeaders = pageNodes.filter((n) => n.isMetadataHeader);
    for (const h of pageHeaders) {
      const normKey = (h.metadataHeaderKey ?? h.text).toLowerCase().trim();
      activeHeadersByKey.set(normKey, h);
    }

    const anchors = pageNodes
      .filter((n) => n.isLineItemAnchor)
      .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);

    const applicableHeaders = propagateHeadersAcrossPages
      ? [...activeHeadersByKey.values()]
      : pageHeaders;

    for (const header of applicableHeaders) {
      let linked = 0;
      for (const anchor of anchors) {
        if (linked >= maxHeaderTargets) break;
        if (anchor.index === header.index) continue;
        if (anchor.page === header.page && anchor.box[1] <= header.box[3] + 15) continue;
        addEdge(header, anchor, 'header-anchor', 'header', pageNodes);
        linked++;
      }
    }
  }

  // Step 3: 1-hop structural consistency message passing (Edge-Featured GAT refinement).
  // (a) Column-sibling support: if a label directly above/below `src` at matching `x0`
  //     also has a positive KEY_VALUE edge to a target aligned with `dst.x0` or `dst.x1`,
  //     boost this KEY_VALUE edge.
  const positiveKvEdges = rawEdges.filter((e) => e.logits.KEY_VALUE > 0.5);
  for (const edge of positiveKvEdges) {
    let siblingSupport = 0;
    for (const other of positiveKvEdges) {
      if (other === edge || other.src.page !== edge.src.page) continue;
      if (other.src.index === edge.src.index || other.dst.index === edge.dst.index) continue;
      const sameLabelCol = Math.abs(other.src.box[0] - edge.src.box[0]) <= 18;
      const sameValAlign =
        Math.abs(other.dst.box[0] - edge.dst.box[0]) <= 22 ||
        Math.abs(other.dst.box[2] - edge.dst.box[2]) <= 22;
      if (sameLabelCol && sameValAlign) {
        siblingSupport++;
      }
    }
    if (siblingSupport > 0) {
      edge.logits.KEY_VALUE += Math.min(0.75, 0.35 * siblingSupport);
      edge.reasons.push('column_sibling_support');
    }
  }

  // (b) Competitive target suppression for KEY_VALUE: when multiple labels nominate the
  //     same value block, suppress weaker / distant contenders relative to the strongest.
  const kvByTarget = new Map<string, RawEdge[]>();
  for (const edge of rawEdges) {
    if (edge.logits.KEY_VALUE > 0) {
      let list = kvByTarget.get(edge.dst.blockId);
      if (!list) {
        list = [];
        kvByTarget.set(edge.dst.blockId, list);
      }
      list.push(edge);
    }
  }
  for (const contenders of kvByTarget.values()) {
    if (contenders.length < 2) continue;
    contenders.sort((a, b) => b.logits.KEY_VALUE - a.logits.KEY_VALUE);
    const bestScore = contenders[0].logits.KEY_VALUE;
    for (let i = 1; i < contenders.length; i++) {
      const gap = bestScore - contenders[i].logits.KEY_VALUE;
      contenders[i].logits.KEY_VALUE -= 0.8 + Math.min(1.5, gap);
      contenders[i].reasons.push('suppressed_by_closer_label');
    }
  }

  // Step 4: Final relation argmax + calibrated confidence + neighborhood softmax attention.
  const relations: readonly SpatialEdgeRelation[] = [
    'KEY_VALUE',
    'HEADER_TO_LINE_ITEM',
    'CAPTION_TO_FIGURE',
    'CONTINUATION',
    'NONE',
  ];

  const preliminary = rawEdges.map((raw) => {
    let bestRel: SpatialEdgeRelation = 'NONE';
    let bestLogit = raw.logits.NONE;
    let secondLogit = -Infinity;
    for (const rel of relations) {
      const val = raw.logits[rel];
      if (val > bestLogit) {
        secondLogit = bestLogit;
        bestLogit = val;
        bestRel = rel;
      } else if (val > secondLogit && rel !== bestRel) {
        secondLogit = val;
      }
    }
    // Softmax probability of the winning relation across the 5 relation classes.
    const maxL = bestLogit;
    let sumExp = 0;
    for (const rel of relations) sumExp += Math.exp((raw.logits[rel] - maxL) / temperature);
    const relProb = 1 / sumExp;
    const confidence =
      bestRel === 'NONE'
        ? relProb
        : clamp01(0.55 * relProb + 0.45 * sigmoid(bestLogit - Math.max(0, secondLogit) + 0.35));
    return { raw, relation: bestRel, bestLogit, confidence };
  });

  // Compute neighborhood softmax attention:
  // - For non-header edges: normalize across outgoing edges of `src`.
  // - For HEADER_TO_LINE_ITEM edges: normalize across competing header edges targeting `dst`
  //   with the same header key so a single page header binding 5 line items retains high attention.
  const outgoingGroups = new Map<string, typeof preliminary>();
  const headerTargetGroups = new Map<string, typeof preliminary>();
  for (const item of preliminary) {
    const outKey = item.raw.src.blockId;
    let outList = outgoingGroups.get(outKey);
    if (!outList) {
      outList = [];
      outgoingGroups.set(outKey, outList);
    }
    outList.push(item);

    if (item.relation === 'HEADER_TO_LINE_ITEM') {
      const hKey = `${item.raw.dst.blockId}::${(item.raw.src.metadataHeaderKey ?? '').toLowerCase()}`;
      let hList = headerTargetGroups.get(hKey);
      if (!hList) {
        hList = [];
        headerTargetGroups.set(hKey, hList);
      }
      hList.push(item);
    }
  }

  const attentionMap = new Map<RawEdge, number>();
  for (const group of outgoingGroups.values()) {
    const scores = group.map((g) =>
      g.relation === 'NONE' ? g.raw.logits.NONE - 1.0 : g.bestLogit,
    );
    const maxS = Math.max(...scores);
    const exps = scores.map((s) => Math.exp((s - maxS) / temperature));
    const denom = exps.reduce((a, b) => a + b, 0) || 1;
    for (let i = 0; i < group.length; i++) {
      attentionMap.set(group[i].raw, exps[i] / denom);
    }
  }
  for (const group of headerTargetGroups.values()) {
    const scores = group.map((g) => g.bestLogit);
    const maxS = Math.max(...scores);
    const exps = scores.map((s) => Math.exp((s - maxS) / temperature));
    const denom = exps.reduce((a, b) => a + b, 0) || 1;
    for (let i = 0; i < group.length; i++) {
      attentionMap.set(group[i].raw, exps[i] / denom);
    }
  }

  const edges: SpatialGraphEdge[] = [];
  const outgoingById = new Map<string, SpatialGraphEdge[]>();
  const incomingById = new Map<string, SpatialGraphEdge[]>();

  for (const item of preliminary) {
    const edge: SpatialGraphEdge = {
      sourceId: item.raw.src.blockId,
      targetId: item.raw.dst.blockId,
      sourceIndex: item.raw.src.index,
      targetIndex: item.raw.dst.index,
      page: item.raw.src.page,
      targetPage: item.raw.dst.page,
      edgeKind: item.raw.edgeKind,
      quadrant: item.raw.quadrant,
      geometry: item.raw.geometry,
      edgeVector: item.raw.edgeVector,
      logits: item.raw.logits,
      relation: item.relation,
      confidence: Number(item.confidence.toFixed(4)),
      attentionScore: Number((attentionMap.get(item.raw) ?? 0).toFixed(4)),
      reasonCodes: item.raw.reasons,
    };
    edges.push(edge);

    let outList = outgoingById.get(edge.sourceId);
    if (!outList) {
      outList = [];
      outgoingById.set(edge.sourceId, outList);
    }
    outList.push(edge);

    let inList = incomingById.get(edge.targetId);
    if (!inList) {
      inList = [];
      incomingById.set(edge.targetId, inList);
    }
    inList.push(edge);
  }

  return {
    nodes,
    edges,
    nodeById,
    outgoingById,
    incomingById,
    k,
  };
}

/**
 * Extract structured `KEY_VALUE` and `HEADER_TO_LINE_ITEM` (plus caption/continuation)
 * links with full provenance (`labelBlockId`, `valueBlockId`, `relation`, `confidence`,
 * `attentionScore`, `reasonCodes`) from the spatial k-NN graph.
 *
 * Resolves competing nominations deterministically so each label maps to at most one
 * primary value and each value is never hijacked across a column boundary.
 */
export function extractSpatialKeyValueLinks(
  blocks: readonly SpatialBlockLike[],
  options: SpatialGraphOptions = {},
): SpatialKeyValueLink[] {
  const minConf = options.minLinkConfidence ?? 0.45;
  const graph = buildSpatialGraph(blocks, options);

  // 1. Resolve KEY_VALUE edges: pick best value per label, then best label per value.
  const bestKvByLabel = new Map<string, SpatialGraphEdge>();
  for (const edge of graph.edges) {
    if (edge.relation !== 'KEY_VALUE' || edge.confidence < minConf) continue;
    const prev = bestKvByLabel.get(edge.sourceId);
    if (!prev || edge.logits.KEY_VALUE > prev.logits.KEY_VALUE) {
      bestKvByLabel.set(edge.sourceId, edge);
    }
  }

  const bestKvByValue = new Map<string, SpatialGraphEdge>();
  for (const edge of bestKvByLabel.values()) {
    const prev = bestKvByValue.get(edge.targetId);
    if (!prev) {
      bestKvByValue.set(edge.targetId, edge);
      continue;
    }
    // Aligned same-row evidence takes precedence over tentative stacked evidence.
    const curAligned = edge.geometry.alignMidY ? 1 : 0;
    const prevAligned = prev.geometry.alignMidY ? 1 : 0;
    if (
      curAligned > prevAligned ||
      (curAligned === prevAligned && edge.logits.KEY_VALUE > prev.logits.KEY_VALUE)
    ) {
      bestKvByValue.set(edge.targetId, edge);
    }
  }

  const resolvedHeaderValues = new Map<string, string>();
  const links: SpatialKeyValueLink[] = [];

  for (const edge of bestKvByValue.values()) {
    const src = graph.nodeById.get(edge.sourceId)!;
    const dst = graph.nodeById.get(edge.targetId)!;
    if (src.isMetadataHeader) {
      resolvedHeaderValues.set(src.blockId, dst.text.trim());
    }
    links.push({
      labelBlockId: src.blockId,
      valueBlockId: dst.blockId,
      labelText: stripTrailingColon(src.text),
      valueText: dst.text.trim(),
      relation: 'KEY_VALUE',
      layout: edge.geometry.alignMidY ? 'aligned' : 'stacked',
      page: edge.page,
      targetPage: edge.targetPage,
      fieldKind: src.fieldKind,
      confidence: edge.confidence,
      attentionScore: edge.attentionScore,
      reasonCodes: [...edge.reasonCodes],
    });
  }

  // 2. Emit HEADER_TO_LINE_ITEM links for every metadata header that has an inline value
  //    or a resolved KV partner value (so empty decorative headers don't spam links).
  for (const edge of graph.edges) {
    if (edge.relation !== 'HEADER_TO_LINE_ITEM' || edge.confidence < minConf) continue;
    const src = graph.nodeById.get(edge.sourceId)!;
    const dst = graph.nodeById.get(edge.targetId)!;
    const resolvedVal = src.inlineMetadataValue ?? resolvedHeaderValues.get(src.blockId);
    if (!resolvedVal) continue;
    const labelText = `${src.metadataHeaderKey ?? stripTrailingColon(src.text)}: ${resolvedVal}`;
    links.push({
      labelBlockId: src.blockId,
      valueBlockId: dst.blockId,
      labelText,
      valueText: dst.text.trim(),
      relation: 'HEADER_TO_LINE_ITEM',
      layout: 'distant-header',
      page: edge.page,
      targetPage: edge.targetPage,
      fieldKind: src.fieldKind ?? 'identifier',
      confidence: edge.confidence,
      attentionScore: edge.attentionScore,
      reasonCodes: [...edge.reasonCodes],
    });
  }

  // Deterministic ordering by relation priority, page, and source/target order.
  const relOrder: Record<SpatialKeyValueLink['relation'], number> = {
    KEY_VALUE: 0,
    HEADER_TO_LINE_ITEM: 1,
    CAPTION_TO_FIGURE: 2,
    CONTINUATION: 3,
  };
  links.sort(
    (a, b) =>
      relOrder[a.relation] - relOrder[b.relation] ||
      a.page - b.page ||
      a.labelBlockId.localeCompare(b.labelBlockId) ||
      a.valueBlockId.localeCompare(b.valueBlockId),
  );

  return links;
}
