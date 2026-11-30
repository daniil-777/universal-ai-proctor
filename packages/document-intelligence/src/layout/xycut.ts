/**
 * Layer 1 — XY-Cut++ Recursive Reading Order Engine & Cross-Page Running Header/Footer Detection.
 *
 * Implements the 3-phase XY-Cut++ algorithm (Liu et al., 2025/2026) over integer
 * `[0, 1000]` `Box1000` coordinates to recover natural reading order on arbitrary
 * multi-column layouts:
 *   - 1, 2, 3, 4+ uniform or uneven columns
 *   - Nested sub-columns and full-height sidebars
 *   - Full-width banners / section headers spanning above, between, or inside columns
 *   - L-shaped text wraps around figures and callouts
 *   - Cross-page running headers and running footers (isolated from body layout)
 *   - Cueveris numbered-heading + side-by-side figure compatibility (region-scoped,
 *     so unrelated multi-column regions on the same page still get full XY-Cut++)
 *
 * Zero Node-only imports; pure ES2022 compatible with Web Workers and Node 24.
 */

import {
  area,
  clamp01,
  cy,
  height,
  isValidBox,
  medianHeight,
  medianWidth,
  overlapY,
  resolveBlockId,
  toBox1000,
  unionBox1000,
  width,
  type Box1000,
  type SpatialBlockLike,
} from './coords.ts';

/** Semantic classification of a geometric region produced by XY-Cut++. */
export type LayoutRegionKind =
  | 'running-header'
  | 'running-footer'
  | 'banner'
  | 'column'
  | 'band'
  | 'numbered-section'
  | 'leaf';

/** Structural layout region recorded during recursive XY-Cut++ partitioning. */
export interface LayoutRegion {
  /** Deterministic region identifier (e.g. `p1-r1`). */
  id: string;
  /** One-based page index. */
  page: number;
  /** Region role within the XY-Cut++ decomposition tree. */
  kind: LayoutRegionKind;
  /** Enclosing integer `[0, 1000]` bounding box of blocks in this region. */
  box: Box1000;
  /** Recursion depth at which this region was finalized (`0` at page root). */
  depth: number;
  /** Zero-based horizontal column index within the enclosing band (`0` for single-column). */
  columnIndex: number;
  /** Ordered block identifiers belonging to this region. */
  blockIds: string[];
}

/** Result of cross-page running header and footer template detection. */
export interface RunningHeaderFooterResult {
  /** Block IDs identified as repeating running headers across pages. */
  headerBlockIds: Set<string>;
  /** Block IDs identified as repeating running footers across pages. */
  footerBlockIds: Set<string>;
  /** Normalized repeating header templates detected across pages. */
  headerTemplates: string[];
  /** Normalized repeating footer templates detected across pages. */
  footerTemplates: string[];
  /** Number of distinct pages inspected. */
  pageCount: number;
}

/** Configuration options for cross-page running header/footer detection. */
export interface RunningHeaderFooterOptions {
  /** Maximum bottom coordinate `y1` in `[0, 1000]` for running header candidates. Default `105`. */
  topBandMax?: number;
  /** Minimum top coordinate `y0` in `[0, 1000]` for running footer candidates. Default `895`. */
  bottomBandMin?: number;
  /** Vertical tolerance in `[0, 1000]` for matching repeated bands across pages. Default `28`. */
  yTolerance?: number;
  /** Minimum fraction of pages on which a template must appear. Default `0.5`. */
  minPageFraction?: number;
  /** Minimum absolute number of pages required to trigger repetition. Default `2`. */
  minPages?: number;
}

/** Configuration options for `orderBlocksXyCutPlus`. */
export interface XyCutOptions {
  /** Maximum XY-Cut++ recursion depth. Default `12`. */
  maxDepth?: number;
  /** Minimum width in `[0, 1000]` for cross-layout spanning banner pre-masking. Default `550`. */
  bannerMinWidth?: number;
  /** Multiplier on `medianWidth` for cross-layout spanning banner pre-masking. Default `1.3`. */
  bannerWidthFactor?: number;
  /** Minimum horizontal valley gap in `[0, 1000]` for X-cuts. Default `16`. */
  minColumnGap?: number;
  /** Minimum vertical valley gap in `[0, 1000]` for Y-cuts. Default `10`. */
  minRowGap?: number;
  /** Density threshold above which dense multi-column splits prefer X-cuts. Default `0.42`. */
  densityThreshold?: number;
  /** Pre-supplied running header block IDs (e.g. from `detectRunningHeadersFooters`). */
  maskedHeaderIds?: ReadonlySet<string>;
  /** Pre-supplied running footer block IDs (e.g. from `detectRunningHeadersFooters`). */
  maskedFooterIds?: ReadonlySet<string>;
  /** Automatically run cross-page running header/footer detection when input spans >=2 pages. Default `true`. */
  detectCrossPageRunning?: boolean;
  /**
   * When `true`, running headers and footers are omitted from `ordered` (remaining
   * accessible via `maskedHeaders` / `maskedFooters`). Default `false` so `ordered`
   * preserves a lossless permutation with headers at page top and footers at page bottom.
   */
  excludeRunningFromOrdered?: boolean;
  /** Running header/footer detection options when auto-detection runs. */
  runningOptions?: RunningHeaderFooterOptions;
}

/** Full output of XY-Cut++ layout reading-order recovery. */
export interface XyCutResult<T extends SpatialBlockLike = SpatialBlockLike> {
  /** Blocks in recovered reading order (headers at top, XY-Cut++ body, footers at bottom unless excluded). */
  ordered: T[];
  /** Body blocks in recovered reading order with running headers and footers removed. */
  bodyOrdered: T[];
  /** Blocks classified and pre-masked as running headers. */
  maskedHeaders: T[];
  /** Blocks classified and pre-masked as running footers. */
  maskedFooters: T[];
  /** Maximum simultaneous column count detected across pages (`>= 1`). */
  columnCount: number;
  /** Normalized `[0, 1]` layout complexity score reflecting columns, depth, banners, and masks. */
  layoutComplexityScore: number;
  /** Leaf and structural layout regions produced during partitioning. */
  regions: LayoutRegion[];
}

interface PlacedItem<T extends SpatialBlockLike> {
  block: T;
  index: number;
  blockId: string;
  page: number;
  box: Box1000;
}

interface Valley {
  start: number;
  end: number;
  width: number;
  mid: number;
}

const NUMBERED_HEADING_RE = /^(?:step|stage|phase|schritt|étape|etape|paso|passo)\s+#?(\d+)\b/iu;

/**
 * Matches Cueveris's native numbered procedural heading guard (`src/formats/layout.ts`):
 * short numbered headings (`Step 1`, `Stage 2`, `Schritt 3`, ...) that can introduce a
 * section containing a side-by-side photo/figure and instructions.
 */
export function isNumberedHeadingBlock(block: SpatialBlockLike): boolean {
  return (
    block.method !== 'ocr' &&
    block.kind !== 'table' &&
    NUMBERED_HEADING_RE.test(block.text.trim())
  );
}

function parseHeadingNumber(text: string): number | undefined {
  const m = NUMBERED_HEADING_RE.exec(text.trim());
  return m ? Number(m[1]) : undefined;
}

/**
 * Normalize a top/bottom margin string into a page-invariant template so
 * `SOP-42 | Page 1 of 6` and `SOP-42 | Page 2 of 6` collapse to the same key.
 */
function normalizeRunningTemplate(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\b(?:page|p\.?|pg\.?|seite|s\.?|pagina|pag\.?)\s*\d+(?:\s*(?:of|\/|von|de|di|sur)\s*\d+)?\b/gu, 'page #')
    .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/gu, '#date#')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/gu, '#date#')
    .replace(/\d+/gu, '#')
    .replace(/\s+/gu, ' ')
    .trim();
}

function topDownCompare<T extends SpatialBlockLike>(a: PlacedItem<T>, b: PlacedItem<T>): number {
  const bh = Math.min(height(a.box), height(b.box));
  const sameLineTol = Math.max(4, Math.round(0.45 * bh));
  if (Math.abs(cy(a.box) - cy(b.box)) <= sameLineTol && overlapY(a.box, b.box) >= 0.35) {
    return a.box[0] - b.box[0] || a.box[1] - b.box[1] || a.index - b.index;
  }
  return a.box[1] - b.box[1] || a.box[0] - b.box[0] || a.index - b.index;
}

function boundingBoxOf<T extends SpatialBlockLike>(items: readonly PlacedItem<T>[]): Box1000 {
  if (items.length === 0) return [0, 0, 0, 0];
  let acc = items[0].box;
  for (let i = 1; i < items.length; i++) {
    acc = unionBox1000(acc, items[i].box);
  }
  return acc;
}

/**
 * Detect repeating running headers and running footers across a multi-page document.
 *
 * Accepts either an array of per-page block arrays (`pages: SpatialBlockLike[][]`) or
 * a flat block array (`SpatialBlockLike[]`) grouped by `block.page`.
 *
 * Algorithm:
 * 1. Inspect positioned blocks in the top band (`y1 <= topBandMax`) and bottom band
 *    (`y0 >= bottomBandMin`).
 * 2. Normalize digits/dates/page-numbers to `#` templates.
 * 3. Group candidates by `(band, normalizedTemplate)` and verify vertical consistency
 *    within `yTolerance` across `>= max(minPages, ceil(pageCount * minPageFraction))`
 *    distinct pages.
 */
export function detectRunningHeadersFooters(
  pages: readonly (readonly SpatialBlockLike[])[] | readonly SpatialBlockLike[],
  options: RunningHeaderFooterOptions = {},
): RunningHeaderFooterResult {
  const topBandMax = options.topBandMax ?? 105;
  const bottomBandMin = options.bottomBandMin ?? 895;
  const yTolerance = options.yTolerance ?? 28;
  const minPageFraction = options.minPageFraction ?? 0.5;
  const minPages = options.minPages ?? 2;

  // Normalize input into per-page entries with deterministic fallback blockIds.
  const pageGroups = new Map<number, { blockId: string; box: Box1000; text: string }[]>();
  const isNested = pages.length > 0 && Array.isArray(pages[0]);
  let globalIndex = 0;

  if (isNested) {
    const nested = pages as readonly (readonly SpatialBlockLike[])[];
    for (let pIdx = 0; pIdx < nested.length; pIdx++) {
      const pageBlocks = nested[pIdx];
      const fallbackPage = pIdx + 1;
      for (const block of pageBlocks) {
        const blockId = resolveBlockId(block, globalIndex++);
        const page = block.page ?? fallbackPage;
        if (!pageGroups.has(page)) pageGroups.set(page, []);
        if (isValidBox(block.bbox)) {
          pageGroups.get(page)!.push({ blockId, box: toBox1000(block.bbox), text: block.text });
        }
      }
    }
  } else {
    const flat = pages as readonly SpatialBlockLike[];
    for (const block of flat) {
      const blockId = resolveBlockId(block, globalIndex++);
      const page = block.page ?? 1;
      if (!pageGroups.has(page)) pageGroups.set(page, []);
      if (isValidBox(block.bbox)) {
        pageGroups.get(page)!.push({ blockId, box: toBox1000(block.bbox), text: block.text });
      }
    }
  }

  const pageCount = pageGroups.size;
  const headerBlockIds = new Set<string>();
  const footerBlockIds = new Set<string>();
  const headerTemplates: string[] = [];
  const footerTemplates: string[] = [];

  if (pageCount < minPages) {
    return { headerBlockIds, footerBlockIds, headerTemplates, footerTemplates, pageCount };
  }

  interface Candidate {
    page: number;
    blockId: string;
    box: Box1000;
    template: string;
  }

  const headerBuckets = new Map<string, Candidate[]>();
  const footerBuckets = new Map<string, Candidate[]>();

  for (const [page, items] of pageGroups) {
    for (const item of items) {
      const template = normalizeRunningTemplate(item.text);
      if (!template) continue;
      if (item.box[3] <= topBandMax) {
        let bucket = headerBuckets.get(template);
        if (!bucket) {
          bucket = [];
          headerBuckets.set(template, bucket);
        }
        bucket.push({ page, blockId: item.blockId, box: item.box, template });
      } else if (item.box[1] >= bottomBandMin) {
        let bucket = footerBuckets.get(template);
        if (!bucket) {
          bucket = [];
          footerBuckets.set(template, bucket);
        }
        bucket.push({ page, blockId: item.blockId, box: item.box, template });
      }
    }
  }

  const requiredPages = Math.max(minPages, Math.ceil(pageCount * minPageFraction));

  const collectMatches = (
    buckets: Map<string, Candidate[]>,
    targetIds: Set<string>,
    targetTemplates: string[],
  ) => {
    for (const [template, list] of buckets) {
      // Cluster candidates by consistent vertical coordinate (y0 within yTolerance).
      const sorted = [...list].sort((a, b) => a.box[1] - b.box[1]);
      let bestCluster: Candidate[] = [];
      for (let i = 0; i < sorted.length; i++) {
        const anchorY = sorted[i].box[1];
        const cluster = sorted.filter(
          (c) => Math.abs(c.box[1] - anchorY) <= yTolerance && Math.abs(c.box[3] - sorted[i].box[3]) <= yTolerance + 12,
        );
        const distinctPages = new Set(cluster.map((c) => c.page)).size;
        if (distinctPages >= requiredPages && cluster.length > bestCluster.length) {
          bestCluster = cluster;
        }
      }
      if (bestCluster.length > 0) {
        targetTemplates.push(template);
        for (const item of bestCluster) {
          targetIds.add(item.blockId);
        }
      }
    }
  };

  collectMatches(headerBuckets, headerBlockIds, headerTemplates);
  collectMatches(footerBuckets, footerBlockIds, footerTemplates);

  return { headerBlockIds, footerBlockIds, headerTemplates, footerTemplates, pageCount };
}

/**
 * Find all maximal zero-occupancy valleys along axis `'x'` or `'y'` within the
 * spanning interval `[minCoord, maxCoord]` of `items`.
 */
function findProjectionValleys<T extends SpatialBlockLike>(
  items: readonly PlacedItem<T>[],
  axis: 'x' | 'y',
  minGap: number,
): Valley[] {
  if (items.length < 2) return [];
  const startIdx = axis === 'x' ? 0 : 1;
  const endIdx = axis === 'x' ? 2 : 3;

  let minCoord = 1000;
  let maxCoord = 0;
  for (const item of items) {
    if (item.box[startIdx] < minCoord) minCoord = item.box[startIdx];
    if (item.box[endIdx] > maxCoord) maxCoord = item.box[endIdx];
  }
  const span = maxCoord - minCoord;
  if (span <= minGap) return [];

  const occ = new Uint16Array(span + 1);
  for (const item of items) {
    // Trim 1 unit on each side of wide spans along X to remain resilient to 1-2 unit OCR overshoot.
    const trim = axis === 'x' && item.box[endIdx] - item.box[startIdx] > 14 ? 1 : 0;
    const s = Math.max(0, item.box[startIdx] + trim - minCoord);
    const e = Math.min(span, item.box[endIdx] - trim - minCoord);
    for (let pos = s; pos < e; pos++) {
      occ[pos]++;
    }
  }

  const valleys: Valley[] = [];
  let inGap = false;
  let gapStart = 0;
  for (let pos = 0; pos < span; pos++) {
    if (occ[pos] === 0) {
      if (!inGap) {
        inGap = true;
        gapStart = pos;
      }
    } else if (inGap) {
      const gapWidth = pos - gapStart;
      if (gapStart > 0 && gapWidth >= minGap) {
        const absStart = minCoord + gapStart;
        const absEnd = minCoord + pos;
        valleys.push({
          start: absStart,
          end: absEnd,
          width: gapWidth,
          mid: Math.round((absStart + absEnd) / 2),
        });
      }
      inGap = false;
    }
  }
  return valleys;
}

/**
 * Evaluate vertical overlap ratio between the left and right subsets created by
 * splitting `items` at `cutX`. High vertical overlap confirms true parallel columns.
 */
function verticalOverlapAcrossCut<T extends SpatialBlockLike>(
  items: readonly PlacedItem<T>[],
  cutX: number,
): { left: PlacedItem<T>[]; right: PlacedItem<T>[]; overlapRatio: number } {
  const left: PlacedItem<T>[] = [];
  const right: PlacedItem<T>[] = [];
  for (const item of items) {
    if (item.box[2] <= cutX + 1) left.push(item);
    else if (item.box[0] >= cutX - 1) right.push(item);
    else if ((item.box[0] + item.box[2]) / 2 <= cutX) left.push(item);
    else right.push(item);
  }
  if (left.length === 0 || right.length === 0) {
    return { left, right, overlapRatio: 0 };
  }
  const leftBox = boundingBoxOf(left);
  const rightBox = boundingBoxOf(right);
  const interY = Math.max(0, Math.min(leftBox[3], rightBox[3]) - Math.max(leftBox[1], rightBox[1]));
  const minSpanY = Math.max(1, Math.min(height(leftBox), height(rightBox)));
  return { left, right, overlapRatio: interY / minSpanY };
}

/**
 * Determine whether `item` is a cross-layout spanning banner relative to the current
 * set of sibling blocks (threshold: `width >= max(bannerMinWidth, bannerWidthFactor * medianWidth)`).
 */
function isCrossLayoutBanner<T extends SpatialBlockLike>(
  item: PlacedItem<T>,
  regionMedW: number,
  regionBox: Box1000,
  bannerMinWidth: number,
  bannerWidthFactor: number,
): boolean {
  const w = width(item.box);
  const regionW = Math.max(1, width(regionBox));
  const threshold = Math.max(bannerMinWidth, bannerWidthFactor * regionMedW);
  if (w < threshold) return false;
  // Require the banner to span at least 60% of the region width so narrow fragments aren't masked.
  return w >= regionW * 0.6;
}

/**
 * Check whether an element has no other body block horizontally beside it in its
 * vertical band, making it a clean horizontal Y-band separator.
 */
function hasNoHorizontalNeighbors<T extends SpatialBlockLike>(
  target: PlacedItem<T>,
  peers: readonly PlacedItem<T>[],
  medH: number,
): boolean {
  const tol = Math.max(4, Math.round(0.25 * medH));
  for (const peer of peers) {
    if (peer.index === target.index) continue;
    const interY = Math.min(target.box[3], peer.box[3]) - Math.max(target.box[1], peer.box[1]);
    if (interY > tol) return false;
  }
  return true;
}

/**
 * Compute region content density `tau_d = sum(area(b_i)) / area(region)` used by
 * XY-Cut++'s adaptive axis selector.
 */
function computeRegionDensity<T extends SpatialBlockLike>(
  items: readonly PlacedItem<T>[],
  regionBox: Box1000,
): number {
  const regionArea = area(regionBox);
  if (regionArea <= 0) return 0;
  let sumArea = 0;
  for (const item of items) sumArea += area(item.box);
  return sumArea / regionArea;
}

/**
 * Reinsert pre-masked cross-layout elements into an already ordered body list at
 * exact vertical band boundaries (`first block with y0 >= elem.y1 - 0.5 * medH`).
 */
function reinsertMaskedElements<T extends SpatialBlockLike>(
  orderedBody: PlacedItem<T>[],
  masked: readonly PlacedItem<T>[],
  medH: number,
): PlacedItem<T>[] {
  if (masked.length === 0) return orderedBody;
  const result = [...orderedBody];
  const sortedMasked = [...masked].sort(topDownCompare);
  const tol = Math.round(0.5 * medH);

  for (const elem of sortedMasked) {
    let insertAt = result.length;
    for (let i = 0; i < result.length; i++) {
      if (result[i].box[1] >= elem.box[3] - tol) {
        insertAt = i;
        break;
      }
    }
    result.splice(insertAt, 0, elem);
  }
  return result;
}

interface PagePartitionStats {
  maxColumns: number;
  maxDepth: number;
  bannerCount: number;
  leafCount: number;
  regions: LayoutRegion[];
}

/**
 * Partition a single page's body blocks with XY-Cut++:
 * 1. Detect region-scoped sequential numbered headings (Cueveris side-by-side figure guard)
 *    so only the numbered-step span uses top-down band ordering while unrelated regions
 *    above/below still receive full multi-column XY-Cut++.
 * 2. Separate clean full-width cross-layout banners into vertical bands so banners
 *    between two multi-column sections never scramble top and bottom columns.
 * 3. Pre-mask remaining cross-layout spans (`width >= max(550, 1.3 * medW)`) that bridge
 *    column gutters, perform density-adaptive recursive X/Y cuts (`maxDepth = 12`), and
 *    reinsert masked banners at exact vertical band boundaries.
 */
function orderSinglePageBody<T extends SpatialBlockLike>(
  bodyItems: readonly PlacedItem<T>[],
  page: number,
  options: Required<
    Pick<
      XyCutOptions,
      'maxDepth' | 'bannerMinWidth' | 'bannerWidthFactor' | 'minColumnGap' | 'minRowGap' | 'densityThreshold'
    >
  >,
): { ordered: PlacedItem<T>[]; stats: PagePartitionStats } {
  const stats: PagePartitionStats = {
    maxColumns: bodyItems.length > 0 ? 1 : 0,
    maxDepth: 0,
    bannerCount: 0,
    leafCount: 0,
    regions: [],
  };

  if (bodyItems.length === 0) return { ordered: [], stats };

  let regionSeq = 0;
  const nextRegionId = () => `p${page}-r${++regionSeq}`;

  const allBoxes = bodyItems.map((i) => i.box);
  const pageMedH = Math.max(8, medianHeight(allBoxes));
  const pageMedW = Math.max(20, medianWidth(allBoxes));

  const recurse = (
    items: readonly PlacedItem<T>[],
    depth: number,
    colOffset: number,
    allowPreMask: boolean,
  ): { ordered: PlacedItem<T>[]; columns: number } => {
    if (items.length === 0) return { ordered: [], columns: 0 };
    if (depth > stats.maxDepth) stats.maxDepth = depth;

    if (items.length === 1 || depth >= options.maxDepth) {
      const sorted = [...items].sort(topDownCompare);
      stats.leafCount++;
      stats.regions.push({
        id: nextRegionId(),
        page,
        kind: 'leaf',
        box: boundingBoxOf(sorted),
        depth,
        columnIndex: colOffset,
        blockIds: sorted.map((s) => s.blockId),
      });
      return { ordered: sorted, columns: 1 };
    }

    const regionBox = boundingBoxOf(items);
    const localMedH = Math.max(8, medianHeight(items.map((i) => i.box)));
    const localMedW = Math.max(20, medianWidth(items.map((i) => i.box)));
    const effectiveMedW = depth === 0 ? pageMedW : localMedW;
    const minXGap = Math.max(options.minColumnGap, Math.min(34, Math.round(0.95 * localMedH)));
    const minYGap = Math.max(options.minRowGap, Math.round(0.75 * localMedH));

    // Phase 0: Check for clean full-width cross-layout banners with no horizontal peers.
    // Treating them as explicit Y-band separators guarantees that a full-width banner in
    // the middle of a 2-column page cleanly finishes all columns above before starting below.
    if (allowPreMask) {
      const cleanBanners = items
        .filter(
          (item) =>
            isCrossLayoutBanner(
              item,
              effectiveMedW,
              regionBox,
              options.bannerMinWidth,
              options.bannerWidthFactor,
            ) && hasNoHorizontalNeighbors(item, items, localMedH),
        )
        .sort(topDownCompare);

      if (cleanBanners.length > 0 && cleanBanners.length < items.length) {
        const bannerSet = new Set(cleanBanners.map((b) => b.index));
        const bands: PlacedItem<T>[][] = Array.from({ length: cleanBanners.length + 1 }, () => []);
        for (const it of items) {
          if (bannerSet.has(it.index)) continue;
          const midY = cy(it.box);
          let bandIdx = cleanBanners.length;
          for (let b = 0; b < cleanBanners.length; b++) {
            if (midY < cy(cleanBanners[b].box)) {
              bandIdx = b;
              break;
            }
          }
          bands[bandIdx].push(it);
        }

        const output: PlacedItem<T>[] = [];
        let maxBandCols = 1;

        for (let b = 0; b < cleanBanners.length; b++) {
          const bandAbove = bands[b];
          if (bandAbove.length > 0) {
            const sub = recurse(bandAbove, depth + 1, colOffset, true);
            output.push(...sub.ordered);
            if (sub.columns > maxBandCols) maxBandCols = sub.columns;
          }
          const banner = cleanBanners[b];
          stats.bannerCount++;
          stats.regions.push({
            id: nextRegionId(),
            page,
            kind: 'banner',
            box: banner.box,
            depth,
            columnIndex: colOffset,
            blockIds: [banner.blockId],
          });
          output.push(banner);
        }

        const bandBelow = bands[cleanBanners.length];
        if (bandBelow.length > 0) {
          const sub = recurse(bandBelow, depth + 1, colOffset, true);
          output.push(...sub.ordered);
          if (sub.columns > maxBandCols) maxBandCols = sub.columns;
        }
        return { ordered: output, columns: maxBandCols };
      }
    }

    // Phase 1: Evaluate clean projection valleys along X and Y.
    const xValleys = findProjectionValleys(items, 'x', minXGap);
    const yValleys = findProjectionValleys(items, 'y', minYGap);

    // Filter X-valleys to genuine parallel column splits (vertical overlap >= 0.15).
    const validXCuts = xValleys
      .map((v) => ({ valley: v, ...verticalOverlapAcrossCut(items, v.mid) }))
      .filter((c) => {
        if (c.left.length === 0 || c.right.length === 0) return false;
        // Require vertical overlap between left and right sides so diagonally
        // staggered blocks don't trigger a spurious column split.
        if (c.overlapRatio < 0.15) return false;
        // At least one side should have >=2 blocks OR both sides have substantial height/width (figure + text).
        return c.left.length >= 2 || c.right.length >= 2 || c.overlapRatio >= 0.4;
      });

    const density = computeRegionDensity(items, regionBox);
    const bestYValley =
      yValleys.length > 0
        ? yValleys.reduce((best, cur) => (cur.width > best.width ? cur : best))
        : undefined;

    // Decide axis per XY-Cut++ adaptive rule:
    // - If clean X-cuts span the full region height, prefer X-cut UNLESS a very wide
    //   horizontal section gap (>= max(48, 2.8 * localMedH)) separates top and bottom
    //   bands with different column structures (e.g., 2-col above 3-col).
    const shouldPreferYOverX = (() => {
      if (validXCuts.length === 0) return bestYValley !== undefined;
      if (!bestYValley) return false;
      const majorSectionGap = Math.max(48, Math.round(2.8 * localMedH));
      if (bestYValley.width < majorSectionGap) return false;
      if (density > options.densityThreshold) return false;
      const top = items.filter((it) => cy(it.box) < bestYValley.mid);
      const bot = items.filter((it) => cy(it.box) >= bestYValley.mid);
      if (top.length < 2 || bot.length < 2) return false;
      const topX = findProjectionValleys(top, 'x', minXGap).length;
      const botX = findProjectionValleys(bot, 'x', minXGap).length;
      // Split horizontally first when the two vertical sections have different column structure.
      return topX !== botX;
    })();

    if (validXCuts.length > 0 && !shouldPreferYOverX) {
      // Split across ALL valid X-valleys simultaneously (handles 2, 3, 4+ columns symmetrically
      // without skewing recursion depth on 4-column layouts).
      const cuts = validXCuts.map((c) => c.valley.mid).sort((a, b) => a - b);
      const buckets: PlacedItem<T>[][] = Array.from({ length: cuts.length + 1 }, () => []);
      for (const item of items) {
        const midX = (item.box[0] + item.box[2]) / 2;
        let bucketIdx = cuts.length;
        for (let i = 0; i < cuts.length; i++) {
          if (midX < cuts[i]) {
            bucketIdx = i;
            break;
          }
        }
        buckets[bucketIdx].push(item);
      }

      const nonEmpty = buckets.filter((b) => b.length > 0);
      if (nonEmpty.length >= 2) {
        const output: PlacedItem<T>[] = [];
        let totalCols = 0;
        for (let i = 0; i < nonEmpty.length; i++) {
          const sub = recurse(nonEmpty[i], depth + 1, colOffset + totalCols, true);
          output.push(...sub.ordered);
          totalCols += Math.max(1, sub.columns);
        }
        if (totalCols > stats.maxColumns) stats.maxColumns = totalCols;
        return { ordered: output, columns: totalCols };
      }
    }

    if (bestYValley) {
      const top = items.filter((it) => cy(it.box) < bestYValley.mid);
      const bot = items.filter((it) => cy(it.box) >= bestYValley.mid);
      if (top.length > 0 && bot.length > 0) {
        const topRes = recurse(top, depth + 1, colOffset, true);
        const botRes = recurse(bot, depth + 1, colOffset, true);
        const cols = Math.max(topRes.columns, botRes.columns);
        if (cols > stats.maxColumns) stats.maxColumns = cols;
        return { ordered: [...topRes.ordered, ...botRes.ordered], columns: cols };
      }
    }

    // Phase 2: Pre-mask overlapping cross-layout banners that bridge gutters (L-shape /
    // overlapping wide header fallback when no clean Y-valley separated them).
    if (allowPreMask) {
      const overlappingBanners = items.filter((item) =>
        isCrossLayoutBanner(
          item,
          effectiveMedW,
          regionBox,
          options.bannerMinWidth,
          options.bannerWidthFactor,
        ),
      );
      if (overlappingBanners.length > 0 && overlappingBanners.length < items.length) {
        const maskSet = new Set(overlappingBanners.map((b) => b.index));
        const remaining = items.filter((it) => !maskSet.has(it.index));
        const sub = recurse(remaining, depth + 1, colOffset, false);
        for (const banner of overlappingBanners) {
          stats.bannerCount++;
          stats.regions.push({
            id: nextRegionId(),
            page,
            kind: 'banner',
            box: banner.box,
            depth,
            columnIndex: colOffset,
            blockIds: [banner.blockId],
          });
        }
        const merged = reinsertMaskedElements(sub.ordered, overlappingBanners, localMedH);
        if (sub.columns > stats.maxColumns) stats.maxColumns = sub.columns;
        return { ordered: merged, columns: sub.columns };
      }
    }

    // Leaf cluster: sort top-down with same-line left-to-right tie breaking.
    const sorted = [...items].sort(topDownCompare);
    stats.leafCount++;
    stats.regions.push({
      id: nextRegionId(),
      page,
      kind: 'leaf',
      box: regionBox,
      depth,
      columnIndex: colOffset,
      blockIds: sorted.map((s) => s.blockId),
    });
    return { ordered: sorted, columns: 1 };
  };

  // Region-scoped Cueveris numbered-heading + side-by-side figure safety guard:
  // Detect monotonically increasing numbered headings (`Step 1`, `Step 2`, ...) stacked
  // vertically down the page. Partition ONLY the vertical span of those numbered steps
  // into top-down step bands, while running full XY-Cut++ on any unrelated region above
  // the first heading or below a wide section gap after the final step.
  const sortedBody = [...bodyItems].sort(topDownCompare);
  const numberedMarkers = sortedBody.filter((item) => isNumberedHeadingBlock(item.block));
  const isMonotonicVerticalSequence =
    numberedMarkers.length >= 2 &&
    numberedMarkers.every((marker, i) => {
      if (i === 0) return true;
      const prev = numberedMarkers[i - 1];
      const curNum = parseHeadingNumber(marker.block.text) ?? -1;
      const prevNum = parseHeadingNumber(prev.block.text) ?? -1;
      return marker.box[1] >= prev.box[1] && marker.box[1] >= prev.box[3] - 4 && curNum > prevNum;
    });

  // Also preserve single-step page with side-by-side figure when a single numbered heading
  // sits above a two-sided figure/caption + instruction block band.
  const hasSingleStepWithSideFigure =
    numberedMarkers.length === 1 &&
    sortedBody.some((it) => it.block.kind === 'caption' || it.block.kind === 'diagram') &&
    numberedMarkers[0].box[2] < 550;

  if (isMonotonicVerticalSequence || hasSingleStepWithSideFigure) {
    const firstStepY = numberedMarkers[0].box[1];
    const tol = Math.max(4, Math.round(0.35 * pageMedH));
    const markerIndexSet = new Set(numberedMarkers.map((m) => m.index));

    // Unrelated region strictly above the first numbered heading runs full XY-Cut++.
    const aboveSteps = sortedBody.filter(
      (it) => !markerIndexSet.has(it.index) && it.box[3] <= firstStepY + tol,
    );
    const inOrBelowSteps = sortedBody.filter(
      (it) => markerIndexSet.has(it.index) || it.box[3] > firstStepY + tol,
    );

    // Check if there is a trailing unrelated multi-column section separated by a large gap
    // well below the last numbered step (e.g., an appendix/2-column notes footer section).
    const lastMarker = numberedMarkers[numberedMarkers.length - 1];
    const belowLast = inOrBelowSteps
      .filter((it) => it.box[1] >= lastMarker.box[1])
      .sort(topDownCompare);
    let splitAfterY = Infinity;
    const largeGap = Math.max(70, Math.round(4.5 * pageMedH));
    for (let i = 1; i < belowLast.length; i++) {
      const gap = belowLast[i].box[1] - belowLast[i - 1].box[3];
      if (gap >= largeGap) {
        const trailing = belowLast.slice(i);
        if (trailing.length >= 4 && findProjectionValleys(trailing, 'x', Math.max(16, Math.round(pageMedH))).length > 0) {
          splitAfterY = belowLast[i].box[1] - 2;
          break;
        }
      }
    }

    const stepRegionItems = inOrBelowSteps.filter((it) => it.box[1] < splitAfterY);
    const belowSteps = inOrBelowSteps.filter((it) => it.box[1] >= splitAfterY);

    const output: PlacedItem<T>[] = [];
    if (aboveSteps.length > 0) {
      const aboveRes = recurse(aboveSteps, 0, 0, true);
      output.push(...aboveRes.ordered);
      if (aboveRes.columns > stats.maxColumns) stats.maxColumns = aboveRes.columns;
    }

    // Order each numbered-step band sequentially so Step k + its side-by-side figure and
    // instructions always complete before Step k+1 begins.
    for (let m = 0; m < numberedMarkers.length; m++) {
      const startY = m === 0 ? -1 : numberedMarkers[m].box[1] - tol;
      const endY = m + 1 < numberedMarkers.length ? numberedMarkers[m + 1].box[1] - tol : splitAfterY;
      const band = stepRegionItems
        .filter((it) => (m === 0 ? it.box[1] < endY : it.box[1] >= startY && it.box[1] < endY))
        .sort(topDownCompare);
      if (band.length > 0) {
        stats.leafCount++;
        stats.regions.push({
          id: nextRegionId(),
          page,
          kind: 'numbered-section',
          box: boundingBoxOf(band),
          depth: 0,
          columnIndex: 0,
          blockIds: band.map((b) => b.blockId),
        });
        output.push(...band);
      }
    }

    if (belowSteps.length > 0) {
      const belowRes = recurse(belowSteps, 0, 0, true);
      output.push(...belowRes.ordered);
      if (belowRes.columns > stats.maxColumns) stats.maxColumns = belowRes.columns;
    }

    return { ordered: output, stats };
  }

  const res = recurse(bodyItems, 0, 0, true);
  if (res.columns > stats.maxColumns) stats.maxColumns = res.columns;
  return { ordered: res.ordered, stats };
}

/**
 * Order document blocks into natural reading order using XY-Cut++.
 *
 * Supports single-page and multi-page inputs. When blocks span `>= 2` pages and
 * `detectCrossPageRunning` is not disabled, repeating running headers and footers
 * are automatically pre-masked before running recursive XY-Cut++ per page.
 *
 * Blocks lacking valid bounding boxes are preserved deterministically at the end
 * of their page so zero source evidence is ever dropped.
 */
export function orderBlocksXyCutPlus<T extends SpatialBlockLike>(
  blocks: readonly T[],
  options: XyCutOptions = {},
): XyCutResult<T> {
  if (blocks.length === 0) {
    return {
      ordered: [],
      bodyOrdered: [],
      maskedHeaders: [],
      maskedFooters: [],
      columnCount: 0,
      layoutComplexityScore: 0,
      regions: [],
    };
  }

  const maxDepth = options.maxDepth ?? 12;
  const bannerMinWidth = options.bannerMinWidth ?? 550;
  const bannerWidthFactor = options.bannerWidthFactor ?? 1.3;
  const minColumnGap = options.minColumnGap ?? 16;
  const minRowGap = options.minRowGap ?? 10;
  const densityThreshold = options.densityThreshold ?? 0.42;
  const excludeRunningFromOrdered = options.excludeRunningFromOrdered ?? false;

  // Group blocks by page while preserving original indices and deterministic IDs.
  const pageMap = new Map<number, { placed: PlacedItem<T>[]; unplaced: T[] }>();
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const page = block.page ?? 1;
    let bucket = pageMap.get(page);
    if (!bucket) {
      bucket = { placed: [], unplaced: [] };
      pageMap.set(page, bucket);
    }
    if (isValidBox(block.bbox)) {
      bucket.placed.push({
        block,
        index: i,
        blockId: resolveBlockId(block, i),
        page,
        box: toBox1000(block.bbox),
      });
    } else {
      bucket.unplaced.push(block);
    }
  }

  const headerIds = new Set<string>(options.maskedHeaderIds ?? []);
  const footerIds = new Set<string>(options.maskedFooterIds ?? []);

  if (options.detectCrossPageRunning !== false && pageMap.size >= 2) {
    const detected = detectRunningHeadersFooters(blocks, options.runningOptions);
    for (const id of detected.headerBlockIds) headerIds.add(id);
    for (const id of detected.footerBlockIds) footerIds.add(id);
  }

  const ordered: T[] = [];
  const bodyOrdered: T[] = [];
  const maskedHeaders: T[] = [];
  const maskedFooters: T[] = [];
  const regions: LayoutRegion[] = [];

  let maxColumnCount = 1;
  let maxDepthReached = 0;
  let totalBanners = 0;
  let totalLeaves = 0;

  const sortedPages = [...pageMap.keys()].sort((a, b) => a - b);
  for (const page of sortedPages) {
    const { placed, unplaced } = pageMap.get(page)!;
    const pageHeaders: PlacedItem<T>[] = [];
    const pageFooters: PlacedItem<T>[] = [];
    const pageBody: PlacedItem<T>[] = [];

    for (const item of placed) {
      if (headerIds.has(item.blockId)) pageHeaders.push(item);
      else if (footerIds.has(item.blockId)) pageFooters.push(item);
      else pageBody.push(item);
    }

    pageHeaders.sort(topDownCompare);
    pageFooters.sort(topDownCompare);

    if (pageHeaders.length > 0) {
      regions.push({
        id: `p${page}-header`,
        page,
        kind: 'running-header',
        box: boundingBoxOf(pageHeaders),
        depth: 0,
        columnIndex: 0,
        blockIds: pageHeaders.map((h) => h.blockId),
      });
    }

    const { ordered: orderedPageBody, stats } = orderSinglePageBody(pageBody, page, {
      maxDepth,
      bannerMinWidth,
      bannerWidthFactor,
      minColumnGap,
      minRowGap,
      densityThreshold,
    });

    regions.push(...stats.regions);

    if (pageFooters.length > 0) {
      regions.push({
        id: `p${page}-footer`,
        page,
        kind: 'running-footer',
        box: boundingBoxOf(pageFooters),
        depth: 0,
        columnIndex: 0,
        blockIds: pageFooters.map((f) => f.blockId),
      });
    }

    if (stats.maxColumns > maxColumnCount) maxColumnCount = stats.maxColumns;
    if (stats.maxDepth > maxDepthReached) maxDepthReached = stats.maxDepth;
    totalBanners += stats.bannerCount;
    totalLeaves += stats.leafCount;

    const headerBlocks = pageHeaders.map((h) => h.block);
    const bodyBlocks = [...orderedPageBody.map((b) => b.block), ...unplaced];
    const footerBlocks = pageFooters.map((f) => f.block);

    maskedHeaders.push(...headerBlocks);
    maskedFooters.push(...footerBlocks);
    bodyOrdered.push(...bodyBlocks);

    if (excludeRunningFromOrdered) {
      ordered.push(...bodyBlocks);
    } else {
      ordered.push(...headerBlocks, ...bodyBlocks, ...footerBlocks);
    }
  }

  const pageCount = Math.max(1, sortedPages.length);
  const avgLeaves = totalLeaves / pageCount;
  const hasRunningMasks = maskedHeaders.length > 0 || maskedFooters.length > 0;
  const layoutComplexityScore = Number(
    clamp01(
      0.30 * Math.min(1, (maxColumnCount - 1) / 3) +
        0.25 * Math.min(1, maxDepthReached / 6) +
        0.20 * Math.min(1, totalBanners / (2 * pageCount)) +
        0.10 * (hasRunningMasks ? 1 : 0) +
        0.15 * Math.min(1, Math.max(0, avgLeaves - 1) / 6),
    ).toFixed(4),
  );

  return {
    ordered,
    bodyOrdered,
    maskedHeaders,
    maskedFooters,
    columnCount: maxColumnCount,
    layoutComplexityScore,
    regions,
  };
}
