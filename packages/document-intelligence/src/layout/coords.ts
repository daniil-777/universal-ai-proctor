/**
 * Layer 1 — Normalized 2D Spatial Coordinates & LayoutLMv3-Inspired Block Features.
 *
 * Maps normalized `[0, 1]` page bounding boxes onto a deterministic `[0, 1000]`
 * integer grid (`Box1000`, following LayoutLMv3 / DocLayNet conventions) so all
 * downstream geometric operations (projection histograms, IoU, margin binning,
 * k-NN graph edge features, and table valley discovery) are invariant to page
 * pixel resolution and immune to floating-point rounding drift.
 *
 * Zero Node-only dependencies; pure ES2022 compatible with browser Web Workers
 * and Node 24 native TypeScript execution.
 */

/**
 * Quantized 2D bounding box `[x0, y0, x1, y1]` in LayoutLMv3 integer `[0, 1000]`
 * coordinate space, with origin `(0, 0)` at top-left and `(1000, 1000)` at bottom-right.
 * Invariants: `0 <= x0 <= x1 <= 1000` and `0 <= y0 <= y1 <= 1000`.
 */
export type Box1000 = readonly [x0: number, y0: number, x1: number, y1: number];

/** Normalized floating-point bounding box `[x0, y0, x1, y1]` in `[0, 1]`. */
export type BoxNormalized = [x0: number, y0: number, x1: number, y1: number];

/**
 * Minimal structural block contract accepted across Layer 1 modules.
 * Compatible with both `SourceBlock` (`src/formats/types.ts`) and
 * `DocumentBlock` / `WorkflowBlock` (`src/collection.ts`, `src/workflow/index.d.ts`).
 */
export interface SpatialBlockLike {
  id?: string;
  page?: number;
  text: string;
  kind?: string;
  method?: string;
  role?: string;
  stepNumber?: number;
  bbox?: readonly number[];
  confidence?: number;
  cells?: readonly string[];
  formField?: {
    label: string;
    value: string;
    origin?: 'pdf' | 'html';
    name?: string;
    labelSource?: 'caption' | 'accessibility' | 'machine-id';
  };
}

/** Canonical alias for `SpatialBlockLike` used across Layer 1 & pipeline modules. */
export type SpatialBlock = SpatialBlockLike;

/** Coarse vertical layout zone on a page. */
export type SpatialZone = 'top-banner' | 'header' | 'body' | 'footer';

/** Summary geometric metrics for a single `Box1000`. */
export interface BoxMetrics {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  area: number;
  aspectRatio: number;
}

/**
 * LayoutLMv3-inspired 24-dimensional spatial + typographic feature record
 * extracted for a single block within its page context.
 */
export interface SpatialBlockFeatures {
  /** Stable block identifier (`block.id` or deterministic fallback `b<index+1>`). */
  blockId: string;
  /** Zero-based index into the original input block array. */
  index: number;
  /** One-based page index. */
  page: number;
  /** True when the source block carried a valid finite bounding box. */
  hasBox: boolean;
  /** Quantized `[0, 1000]` integer bounding box (`[0,0,0,0]` when `hasBox` is false). */
  box: Box1000;
  /** Normalized top-left / bottom-right / size / center coordinates in `[0, 1]`. */
  x0Norm: number;
  y0Norm: number;
  x1Norm: number;
  y1Norm: number;
  widthNorm: number;
  heightNorm: number;
  cxNorm: number;
  cyNorm: number;
  /** Block height relative to page median block height (`h / max(1, medianH)`). */
  relativeHeight: number;
  /** Block width relative to page median block width (`w / max(1, medianW)`). */
  relativeWidth: number;
  /** Aspect ratio `width / max(1, height)`. */
  aspectRatio: number;
  /** Normalized distance from the page's left content margin `[0, 1]`. */
  leftMarginDist: number;
  /** Normalized distance from the page's right content margin `[0, 1]`. */
  rightMarginDist: number;
  /** Discrete indentation bin in `[0, 7]` derived from `leftMarginDist`. */
  indentBin: number;
  /** True if block lies within the upper running-header / title band (`y1 <= 120`). */
  isTopZone: boolean;
  /** True if block lies within the lower running-footer band (`y0 >= 880`). */
  isBottomZone: boolean;
  /** True if block lies within the broader top metadata header band (`y1 <= 240`). */
  isHeaderBand: boolean;
  /** Coarse vertical page zone (`'top-banner' | 'header' | 'body' | 'footer'`). */
  zone: SpatialZone;
  /** True if block is horizontally centered within the page content frame. */
  isCentered: boolean;
  /** True if block aligns within tolerance (`<= 15`) of the page left margin. */
  isLeftMarginAligned: boolean;
  /** Alias for `isLeftMarginAligned`. */
  isAlignedLeft: boolean;
  /** Count of peer blocks on the same page sharing `x0` within `<= 14` units. */
  leftAlignedPeers: number;
  /** Count of peer blocks on the same page sharing `x1` within `<= 14` units. */
  rightAlignedPeers: number;
  /** Count of peer blocks on the same page sharing the same horizontal row band. */
  sameRowPeers: number;
  /** Lexical / typographic cues supporting graph edge classification. */
  wordCount: number;
  charLength: number;
  digitRatio: number;
  uppercaseRatio: number;
  endsWithColon: boolean;
  hasInlineSeparator: boolean;
  isNumericOrCode: boolean;
  ocrConfidence: number;
  /**
   * Fixed 24-element normalized feature vector (LayoutLMv3-inspired):
   * `[0..5]`  x0, y0, x1, y1, w, h (all `/1000`)
   * `[6..8]`  relativeHeight (clipped `/4`), relativeWidth (clipped `/4`), log1p(aspectRatio)/4
   * `[9..13]` leftMarginDist, rightMarginDist, indentBin/7, isTopZone, isBottomZone
   * `[14..17]` isCentered, isLeftMarginAligned, min(1, leftAlignedPeers/8), min(1, sameRowPeers/6)
   * `[18..23]` min(1, charLen/120), min(1, wordCount/20), digitRatio, uppercaseRatio, endsWithColon, ocrConfidence
   */
  vector: readonly number[];
}

/** Clamp a floating-point number to `[0, 1]`, mapping non-finite inputs to `0`. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** Clamp and round a numeric coordinate to an integer in `[0, 1000]`. */
export function clamp1000(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  if (rounded >= 1000) return 1000;
  return rounded;
}

/**
 * Type guard verifying that a candidate bounding box has 4 finite coordinates
 * with strictly positive width and height (`x1 > x0` and `y1 > y0`).
 */
export function isValidBox(
  box: readonly number[] | undefined | null,
): box is readonly [number, number, number, number] {
  if (!box || box.length !== 4) return false;
  const [x0, y0, x1, y1] = box;
  return (
    Number.isFinite(x0) &&
    Number.isFinite(y0) &&
    Number.isFinite(x1) &&
    Number.isFinite(y1) &&
    x1 > x0 &&
    y1 > y0
  );
}

/**
 * Quantize a normalized `[0, 1]` bounding box `[x0, y0, x1, y1]` onto the
 * integer `[0, 1000]` LayoutLMv3 grid.
 *
 * Coordinates are clamped to `[0, 1]` before scaling and normalized so
 * `x0 <= x1` and `y0 <= y1` always hold.
 */
export function toBox1000(box: readonly number[]): Box1000 {
  const rx0 = Math.round(clamp01(box[0] ?? 0) * 1000);
  const ry0 = Math.round(clamp01(box[1] ?? 0) * 1000);
  const rx1 = Math.round(clamp01(box[2] ?? 0) * 1000);
  const ry1 = Math.round(clamp01(box[3] ?? 0) * 1000);
  return [
    Math.min(rx0, rx1),
    Math.min(ry0, ry1),
    Math.max(rx0, rx1),
    Math.max(ry0, ry1),
  ];
}

/** Convert an integer `[0, 1000]` `Box1000` back into normalized `[0, 1]` coordinates. */
export function fromBox1000(b: Box1000): BoxNormalized {
  return [
    clamp1000(b[0]) / 1000,
    clamp1000(b[1]) / 1000,
    clamp1000(b[2]) / 1000,
    clamp1000(b[3]) / 1000,
  ];
}

/** Width of `b` in `[0, 1000]` units (`x1 - x0`, non-negative). */
export function width(b: Box1000): number {
  return Math.max(0, b[2] - b[0]);
}

/** Height of `b` in `[0, 1000]` units (`y1 - y0`, non-negative). */
export function height(b: Box1000): number {
  return Math.max(0, b[3] - b[1]);
}

/** Horizontal midpoint `(x0 + x1) / 2` in `[0, 1000]` units. */
export function cx(b: Box1000): number {
  return (b[0] + b[2]) / 2;
}

/** Vertical midpoint `(y0 + y1) / 2` in `[0, 1000]` units. */
export function cy(b: Box1000): number {
  return (b[1] + b[3]) / 2;
}

/** Area `width(b) * height(b)` in square `[0, 1000]` units. */
export function area(b: Box1000): number {
  return width(b) * height(b);
}

/** Width-to-height aspect ratio `width(b) / max(1, height(b))`. */
export function aspectRatio(b: Box1000): number {
  return width(b) / Math.max(1, height(b));
}

/** Return all core geometric metrics (`width`, `height`, `cx`, `cy`, `area`, `aspectRatio`) for `b`. */
export function boxMetrics(b: Box1000): BoxMetrics {
  return {
    x0: b[0],
    y0: b[1],
    x1: b[2],
    y1: b[3],
    width: width(b),
    height: height(b),
    cx: cx(b),
    cy: cy(b),
    area: area(b),
    aspectRatio: aspectRatio(b),
  };
}

/**
 * 1D horizontal Intersection-over-Union along the X-axis:
 * `IoU_x(a, b) = max(0, min(a.x1, b.x1) - max(a.x0, b.x0)) / (max(a.x1, b.x1) - min(a.x0, b.x0))`.
 */
export function iouX(a: Box1000, b: Box1000): number {
  const inter = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  if (inter <= 0) return 0;
  const union = Math.max(a[2], b[2]) - Math.min(a[0], b[0]);
  return union > 0 ? inter / union : 0;
}

/**
 * 1D vertical Intersection-over-Union along the Y-axis:
 * `IoU_y(a, b) = max(0, min(a.y1, b.y1) - max(a.y0, b.y0)) / (max(a.y1, b.y1) - min(a.y0, b.y0))`.
 */
export function iouY(a: Box1000, b: Box1000): number {
  const inter = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  if (inter <= 0) return 0;
  const union = Math.max(a[3], b[3]) - Math.min(a[1], b[1]);
  return union > 0 ? inter / union : 0;
}

/**
 * 2D area Intersection-over-Union:
 * `IoU_2D(a, b) = area(a ∩ b) / (area(a) + area(b) - area(a ∩ b))`.
 */
export function iou2D(a: Box1000, b: Box1000): number {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  if (inter <= 0) return 0;
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

/** Horizontal overlap normalized by the narrower box: `interX / max(1, min(w_a, w_b))`. */
export function overlapX(a: Box1000, b: Box1000): number {
  const inter = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  if (inter <= 0) return 0;
  return inter / Math.max(1, Math.min(width(a), width(b)));
}

/** Vertical overlap normalized by the shorter box: `interY / max(1, min(h_a, h_b))`. */
export function overlapY(a: Box1000, b: Box1000): number {
  const inter = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  if (inter <= 0) return 0;
  return inter / Math.max(1, Math.min(height(a), height(b)));
}

/** Return the smallest enclosing `Box1000` containing both `a` and `b`. */
export function unionBox1000(a: Box1000, b: Box1000): Box1000 {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

/** Alias for `unionBox1000`. */
export const unionBox = unionBox1000;

/** Compute the exact median of a numeric array (`0` when empty). */
export function median(values: readonly number[]): number {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return 0;
  finite.sort((a, b) => a - b);
  const mid = finite.length >> 1;
  return finite.length % 2 === 1 ? finite[mid] : (finite[mid - 1] + finite[mid]) / 2;
}

/** Median height across a collection of `Box1000` boxes (`0` when empty). */
export function medianHeight(boxes: readonly Box1000[]): number {
  if (boxes.length === 0) return 0;
  return median(boxes.map(height));
}

/** Median width across a collection of `Box1000` boxes (`0` when empty). */
export function medianWidth(boxes: readonly Box1000[]): number {
  if (boxes.length === 0) return 0;
  return median(boxes.map(width));
}

/** Resolve a deterministic block identifier for provenance tracking. */
export function resolveBlockId(block: SpatialBlockLike, index: number): string {
  return block.id && block.id.length > 0 ? block.id : `b${index + 1}`;
}

const INLINE_SEPARATOR_RE = /^.{1,55}(?:\s*[:：=]\s*|\s*\.{3,}\s*)\S/u;
const NUMERIC_OR_CODE_RE =
  /^(?:[-−+]?\s*(?:\p{Sc}|usd|eur|gbp|chf|idr|rp\.?)?\s*\d[\d\s.,'’/:-]*(?:%|\s*(?:mm|cm|m|mg|g|kg|ml|l|s|sec|min|hr|h|°c|°f|bar|psi|kpa|v|a|hz|nm))?|[A-Z]{1,6}[-_/]\d[\w-]*|\d{2,}[-_/][A-Z0-9-]+)$/iu;

/**
 * Extract LayoutLMv3-inspired normalized 2D coordinates, relative dimensions,
 * page margin/indentation structure, peer alignment counts, and lexical cues
 * for every block in `blocks`.
 *
 * Statistics (`medianHeight`, `medianWidth`, left/right margins, peer alignments)
 * are computed independently per page so multi-page inputs never leak geometry
 * across pages.
 */
export function extractSpatialBlockFeatures(
  blocks: readonly SpatialBlockLike[],
): SpatialBlockFeatures[] {
  const entries = blocks.map((block, index) => {
    const valid = isValidBox(block.bbox);
    const box: Box1000 = isValidBox(block.bbox) ? toBox1000(block.bbox) : [0, 0, 0, 0];
    return {
      block,
      index,
      blockId: resolveBlockId(block, index),
      page: block.page ?? 1,
      hasBox: valid,
      box,
    };
  });

  // Group positioned blocks by page to compute per-page geometric baselines.
  const byPage = new Map<number, typeof entries>();
  for (const entry of entries) {
    let list = byPage.get(entry.page);
    if (!list) {
      list = [];
      byPage.set(entry.page, list);
    }
    if (entry.hasBox) list.push(entry);
  }

  interface PageFrame {
    medH: number;
    medW: number;
    minX: number;
    maxX: number;
    contentW: number;
    centerX: number;
    items: typeof entries;
  }

  const pageFrames = new Map<number, PageFrame>();
  for (const [page, items] of byPage) {
    const boxes = items.map((e) => e.box);
    const medH = Math.max(1, medianHeight(boxes));
    const medW = Math.max(1, medianWidth(boxes));
    let minX = 1000;
    let maxX = 0;
    for (const b of boxes) {
      if (b[0] < minX) minX = b[0];
      if (b[2] > maxX) maxX = b[2];
    }
    if (boxes.length === 0) {
      minX = 0;
      maxX = 1000;
    }
    const contentW = Math.max(1, maxX - minX);
    pageFrames.set(page, {
      medH,
      medW,
      minX,
      maxX,
      contentW,
      centerX: (minX + maxX) / 2,
      items,
    });
  }

  return entries.map((entry) => {
    const frame = pageFrames.get(entry.page);
    const medH = frame?.medH ?? 16;
    const medW = frame?.medW ?? 200;
    const minX = frame?.minX ?? 0;
    const maxX = frame?.maxX ?? 1000;
    const contentW = frame?.contentW ?? 1000;
    const pageCenterX = frame?.centerX ?? 500;

    const b = entry.box;
    const bw = width(b);
    const bh = height(b);
    const bcx = cx(b);
    const bcy = cy(b);

    const x0Norm = b[0] / 1000;
    const y0Norm = b[1] / 1000;
    const x1Norm = b[2] / 1000;
    const y1Norm = b[3] / 1000;
    const widthNorm = bw / 1000;
    const heightNorm = bh / 1000;
    const cxNorm = bcx / 1000;
    const cyNorm = bcy / 1000;

    const relativeHeight = entry.hasBox ? bh / medH : 1;
    const relativeWidth = entry.hasBox ? bw / medW : 1;
    const ar = entry.hasBox ? aspectRatio(b) : 1;

    const leftMarginDist = entry.hasBox ? clamp01((b[0] - minX) / contentW) : 0;
    const rightMarginDist = entry.hasBox ? clamp01((maxX - b[2]) / contentW) : 0;
    const indentBin = Math.min(7, Math.floor(leftMarginDist * 16));

    const isTopZone = entry.hasBox && b[3] <= 120;
    const isBottomZone = entry.hasBox && b[1] >= 880;
    const isHeaderBand = entry.hasBox && b[3] <= 240;
    const pageMarginLeft = b[0];
    const pageMarginRight = 1000 - b[2];
    const isPageCentered =
      Math.abs(bcx - 500) <= 35 &&
      pageMarginLeft >= 60 &&
      pageMarginRight >= 60 &&
      Math.abs(pageMarginLeft - pageMarginRight) <= 60;
    const isContentCentered =
      Math.abs(bcx - pageCenterX) <= 35 &&
      (bw >= 500 || (leftMarginDist >= 0.08 && rightMarginDist >= 0.08));
    const isCentered = entry.hasBox && (isPageCentered || isContentCentered);
    const isLeftMarginAligned = entry.hasBox && b[0] - minX <= 15;
    const zone: 'top-banner' | 'header' | 'body' | 'footer' = isBottomZone
      ? 'footer'
      : isTopZone
        ? bw >= 500
          ? 'top-banner'
          : 'header'
        : 'body';

    let leftAlignedPeers = 0;
    let rightAlignedPeers = 0;
    let sameRowPeers = 0;
    if (entry.hasBox && frame) {
      for (const peer of frame.items) {
        if (peer.index === entry.index) continue;
        const pb = peer.box;
        if (Math.abs(pb[0] - b[0]) <= 14) leftAlignedPeers++;
        if (Math.abs(pb[2] - b[2]) <= 14) rightAlignedPeers++;
        const rowTol = Math.max(6, 0.55 * Math.min(bh, height(pb)));
        if (Math.abs(cy(pb) - bcy) <= rowTol && overlapY(b, pb) >= 0.35) {
          sameRowPeers++;
        }
      }
    }

    const trimmed = entry.block.text.trim();
    const charLength = trimmed.length;
    const words = trimmed ? trimmed.split(/\s+/u) : [];
    const wordCount = words.length;

    let digitCount = 0;
    let letterCount = 0;
    let upperCount = 0;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch >= '0' && ch <= '9') digitCount++;
      else if (/\p{L}/u.test(ch)) {
        letterCount++;
        if (ch === ch.toUpperCase() && ch !== ch.toLowerCase()) upperCount++;
      }
    }

    const digitRatio = charLength > 0 ? digitCount / charLength : 0;
    const uppercaseRatio = letterCount > 0 ? upperCount / letterCount : 0;
    const endsWithColon = /[:：]\s*$/u.test(trimmed);
    const hasInlineSeparator = INLINE_SEPARATOR_RE.test(trimmed);
    const isNumericOrCode = trimmed.length > 0 && NUMERIC_OR_CODE_RE.test(trimmed);
    const ocrConfidence =
      entry.block.method === 'ocr'
        ? clamp01(entry.block.confidence ?? 0.75)
        : clamp01(entry.block.confidence ?? 1.0);

    const vector: readonly number[] = [
      x0Norm,
      y0Norm,
      x1Norm,
      y1Norm,
      widthNorm,
      heightNorm,
      Math.min(1, relativeHeight / 4),
      Math.min(1, relativeWidth / 4),
      Math.min(1, Math.log1p(ar) / 4),
      leftMarginDist,
      rightMarginDist,
      indentBin / 7,
      isTopZone ? 1 : 0,
      isBottomZone ? 1 : 0,
      isCentered ? 1 : 0,
      isLeftMarginAligned ? 1 : 0,
      Math.min(1, leftAlignedPeers / 8),
      Math.min(1, sameRowPeers / 6),
      Math.min(1, charLength / 120),
      Math.min(1, wordCount / 20),
      digitRatio,
      uppercaseRatio,
      endsWithColon ? 1 : 0,
      ocrConfidence,
    ];

    return {
      blockId: entry.blockId,
      index: entry.index,
      page: entry.page,
      hasBox: entry.hasBox,
      box: b,
      x0Norm,
      y0Norm,
      x1Norm,
      y1Norm,
      widthNorm,
      heightNorm,
      cxNorm,
      cyNorm,
      relativeHeight,
      relativeWidth,
      aspectRatio: ar,
      leftMarginDist,
      rightMarginDist,
      indentBin,
      isTopZone,
      isBottomZone,
      isHeaderBand,
      zone,
      isCentered,
      isLeftMarginAligned,
      isAlignedLeft: isLeftMarginAligned,
      leftAlignedPeers,
      rightAlignedPeers,
      sameRowPeers,
      wordCount,
      charLength,
      digitRatio,
      uppercaseRatio,
      endsWithColon,
      hasInlineSeparator,
      isNumericOrCode,
      ocrConfidence,
      vector,
    };
  });
}
