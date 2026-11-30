/**
 * Native PDF / Positioned Block Layout Engine.
 *
 * Bridges low-level PDF.js text-item assembly (`nativeLines`) with Layer 1's
 * multi-column XY-Cut++ reading-order engine (`orderBlocksXyCutPlus`) and
 * general-domain Split-and-Merge table recovery (`recoverTables`):
 *
 * 1. `readingOrder()` delegates multi-column ordering to `orderBlocksXyCutPlus`
 *    (handling 2, 3, and 4+ column pages, spanning banners, L-shaped figure wraps,
 *    and optional cross-page running header/footer exclusion) while preserving
 *    Cueveris's single-step side-by-side figure-text guard and small-page fast path.
 * 2. `tableRows()` runs a two-stage table extraction cascade:
 *      - Stage 1 (high-precision fast path): procedural header-gated row alignment
 *        for standard SOP / workflow tables.
 *      - Stage 2 (Layer 1 Split-and-Merge fallback): runs `recoverTables` on
 *        remaining non-table positioned blocks to capture borderless, nested
 *        `colSpan`/`rowSpan`, wrapped multi-line, and non-procedural spec/financial
 *        tables while refusing 2-column prose, numbered steps, and colon-delimited
 *        key-value forms.
 *
 * Pure ES2022 with zero Node-only imports (safe in Web Workers and Node 24).
 */

import {
  orderBlocksXyCutPlus,
  recoverTables,
  type RecoveredTable,
  type XyCutOptions,
} from '../layout/index.ts';
import { classifyText, type Box, type SourceBlock } from './types.ts';

type Placed = SourceBlock & { bbox: Box };
type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
  dir?: string;
};
type View = { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] };

const midY = (b: Box) => (b[1] + b[3]) / 2;
function union(a: Box, b: Box): Box {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}
const topDown = (a: Placed, b: Placed) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0];
const numberMarker = /^(?:step|stage|phase|schritt|étape|paso)\s+#?(\d+)\b/iu;

/**
 * Returns `true` when `block` is a native, non-table numbered procedural heading
 * (e.g. `Step 1`, `Stage 2`, `Schritt 3`) that may anchor a side-by-side figure section.
 */
export function hasNumberedHeading(block: SourceBlock) {
  return block.method === 'native' && block.kind !== 'table' && numberMarker.test(block.text.trim());
}

function itemBox(item: TextItem, view: View): Box {
  const [a, b, , , x, y] = item.transform;
  const magnitude = Math.hypot(a, b) || 1,
    dx = a / magnitude,
    dy = b / magnitude,
    height = item.height || magnitude;
  const points = [0, item.width].flatMap((w) =>
    [-0.16 * height, 0.84 * height].map((h) =>
      view.convertToViewportPoint(x + dx * w - dy * h, y + dy * w + dx * h),
    ),
  );
  const xs = points.map((p) => Math.max(0, Math.min(1, p[0] / view.width)));
  const ys = points.map((p) => Math.max(0, Math.min(1, p[1] / view.height)));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const STRUCTURED_DATA_TYPES = new Set([
  'number',
  'currency',
  'percent',
  'quantity',
  'duration',
  'range',
  'date',
  'code',
]);

/**
 * Guard ensuring Layer 1 fallback table recovery only promotes genuinely tabular
 * borderless/nested regions (refusing colon-delimited key-value forms, numbered
 * procedural step sequences, and ambiguous 2-row plain-text column fragments).
 */
function shouldAcceptFallbackTable(table: RecoveredTable, byId: ReadonlyMap<string, Placed>): boolean {
  if (table.origin !== 'visual-split-merge') return false;
  if (table.colCount < 2 || table.rowCount < 2) return false;

  // Never swallow form widgets, numbered headings, captions, or diagrams into a synthetic table.
  const consumedIds = new Set<string>();
  for (const cell of table.cells) {
    for (const bid of cell.blockIds) {
      consumedIds.add(bid);
      const src = byId.get(bid);
      if (!src) return false;
      if (src.formField || src.kind === 'caption' || src.kind === 'diagram') return false;
      if (hasNumberedHeading(src)) return false;
    }
  }
  if (consumedIds.size < 4) return false;

  // Reject 2-column colon-terminated key-value forms (those belong to `src/fields/`).
  if (table.colCount === 2) {
    const col0Cells = table.cells.filter((c) => c.colStart === 0 && c.text.trim().length > 0);
    const colonCount = col0Cells.filter((c) => /[:：=]\s*$/u.test(c.text.trim())).length;
    if (col0Cells.length > 0 && colonCount / col0Cells.length >= 0.5) return false;
  }

  const bodyCells = table.cells.filter((c) => !c.isHeader);
  const structuredBodyCount = bodyCells.filter((c) => STRUCTURED_DATA_TYPES.has(c.dataType)).length;

  // 3+ column recovered tables are high-precision (multi-column prose already filtered by `recoverTables`).
  if (table.colCount >= 3) {
    return table.rowCount >= 3 || (table.headerRowCount >= 1 && structuredBodyCount >= 1);
  }

  // 2-column fallback tables require an explicit header plus structured values or >=3 data rows.
  return table.headerRowCount >= 1 && (structuredBodyCount >= 2 || table.rowCount >= 4);
}

/**
 * Materialize a recovered logical `RecoveredTable` (handling `colSpan`, `rowSpan`,
 * multi-row hierarchical headers `Super > Sub`, and multi-line wrapped cells) into
 * Cueveris `kind: 'table'` `Placed` rows with exact union bounding boxes.
 */
function materializeRecoveredTable(
  table: RecoveredTable,
  byId: ReadonlyMap<string, Placed>,
): Placed[] {
  const rows: Placed[] = [];
  const firstSrc = table.cells
    .flatMap((c) => c.blockIds)
    .map((id) => byId.get(id))
    .find((b): b is Placed => b !== undefined);
  if (!firstSrc) return rows;

  const unionBoxes = (blockIds: readonly string[]): Box | undefined => {
    let acc: Box | undefined;
    for (const id of blockIds) {
      const b = byId.get(id)?.bbox;
      if (b) acc = acc ? union(acc, b) : [...b];
    }
    return acc;
  };

  // Emit one flattened canonical header row (e.g. "Tolerance > Min") when headers exist so
  // downstream workflow and field table readers receive a uniform column schema.
  if (table.headerRowCount > 0) {
    const headerBlockIds = table.cells.filter((c) => c.isHeader).flatMap((c) => c.blockIds);
    const headerBox = unionBoxes(headerBlockIds);
    if (headerBox) {
      const cells = [...table.headers];
      rows.push({
        page: firstSrc.page,
        method: firstSrc.method,
        kind: 'table',
        text: cells.join('\t'),
        cells,
        bbox: headerBox,
      });
    }
  }

  // Emit each materialized body row with spanned values projected into their columns.
  for (let r = table.headerRowCount; r < table.rowCount; r++) {
    const rowCells = new Array<string>(table.colCount).fill('');
    const rowBlockIds: string[] = [];
    const activeCells = table.cells
      .filter((c) => c.rowStart <= r && c.rowEnd >= r)
      .sort((a, b) => a.colStart - b.colStart);

    if (activeCells.length === 0) continue;

    for (const cell of activeCells) {
      const cleanText = cell.text.replace(/\s*\n\s*/gu, ' ').trim();
      for (let c = cell.colStart; c <= cell.colEnd && c < table.colCount; c++) {
        rowCells[c] = rowCells[c] ? `${rowCells[c]} ${cleanText}` : cleanText;
      }
      // Cite physical blocks anchored on this row (falling back to span blocks if needed).
      if (cell.rowStart === r || rowBlockIds.length === 0) {
        rowBlockIds.push(...cell.blockIds);
      }
    }

    const rowBox = unionBoxes(rowBlockIds);
    if (!rowBox) continue;
    const anchor = rowBlockIds.map((id) => byId.get(id)).find((b): b is Placed => b !== undefined) ?? firstSrc;
    rows.push({
      page: anchor.page,
      method: anchor.method,
      kind: 'table',
      text: rowCells.join('\t'),
      cells: rowCells,
      bbox: rowBox,
    });
  }

  return rows;
}

/**
 * Two-stage positioned table row recovery:
 * 1. Fast header-gated procedural table detection (preserves exact SOP/workflow fixtures).
 * 2. Layer 1 Split-and-Merge fallback (`recoverTables`) on remaining non-table blocks to
 *    recover borderless, non-procedural, spanned (`colSpan`/`rowSpan`), and wrapped tables.
 */
export function tableRows(lines: Placed[]): Placed[] {
  const rows: Placed[][] = [];
  for (const line of [...lines].sort(topDown)) {
    const last = rows.at(-1),
      h = line.bbox[3] - line.bbox[1];
    if (last && Math.abs(midY(last[0].bbox) - midY(line.bbox)) < Math.max(0.002, h * 0.5)) last.push(line);
    else rows.push([line]);
  }
  const stage1Output: Placed[] = [];
  const untouched: Placed[] = [];
  let columns: number[] = [],
    previousBottom = 0;
  const header =
    /^(?:stage|step|phase|action|task|instruction|procedure|verification|check|criterion|criteria|tools?|equipment|outcome|result|id|schritt|étape|vérification|passo)s?\b/iu;
  for (const row of rows) {
    row.sort((a, b) => a.bbox[0] - b.bbox[0]);
    const separate = row.every((cell, i) => i === 0 || cell.bbox[0] >= row[i - 1].bbox[2] - 0.004);
    const numberedTitle = row.some((cell) => /^(?:step|stage|phase|schritt|étape)\s+\d/iu.test(cell.text.trim()));
    const isHeader =
      row.length >= 2 && separate && !numberedTitle && row.filter((x) => header.test(x.text.trim())).length >= 2;
    if (isHeader) columns = row.map((x) => x.bbox[0]);
    const aligned =
      columns.length === row.length && row.every((c, i) => Math.abs(c.bbox[0] - columns[i]) < 0.045);
    if (isHeader || (aligned && row[0].bbox[1] - previousBottom < 0.045)) {
      const cells = row.map((c) => c.text);
      stage1Output.push({
        ...row[0],
        kind: 'table',
        text: cells.join('\t'),
        cells,
        bbox: row.map((r) => r.bbox).reduce(union),
      });
    } else {
      columns = [];
      stage1Output.push(...row);
      untouched.push(...row);
    }
    previousBottom = Math.max(...row.map((r) => r.bbox[3]));
  }

  // Stage 2: General-domain Layer 1 Split-and-Merge fallback on non-table positioned blocks.
  if (untouched.length < 4) return stage1Output;

  const byId = new Map<string, Placed>();
  const indexed = untouched.map((block, idx) => {
    const id = `lr-${idx + 1}`;
    byId.set(id, block);
    return { ...block, id };
  });

  const recovered = recoverTables(indexed, { ignoreRunningHeadersFooters: false }).filter((tbl) =>
    shouldAcceptFallbackTable(tbl, byId),
  );
  if (recovered.length === 0) return stage1Output;

  const consumedBlocks = new Set<Placed>();
  const fallbackRows: Placed[] = [];
  for (const tbl of recovered) {
    const materialized = materializeRecoveredTable(tbl, byId);
    if (materialized.length === 0) continue;
    for (const cell of tbl.cells) {
      for (const bid of cell.blockIds) {
        const src = byId.get(bid);
        if (src) consumedBlocks.add(src);
      }
    }
    fallbackRows.push(...materialized);
  }
  if (fallbackRows.length === 0) return stage1Output;

  const merged = stage1Output.filter((b) => !consumedBlocks.has(b));
  merged.push(...fallbackRows);
  return merged.sort(topDown);
}

/**
 * Multi-column XY-Cut++ reading order with full-width spanning banner pre-masking,
 * 2/3/4+ column support, optional cross-page running header/footer exclusion, and
 * Cueveris numbered-heading + side-by-side figure compatibility.
 */
export function readingOrder(lines: Placed[], options?: XyCutOptions): Placed[] {
  const sorted = [...lines].sort(topDown);
  const distinctPages = new Set(lines.map((l) => l.page)).size;
  if (sorted.length < 4 && distinctPages < 2) return sorted;

  // Preserve Cueveris's single-step PDF+OCR mixed page guard where a lone numbered heading
  // sits beside OCR `figure-text` blocks and instructions.
  const markers = sorted.filter(hasNumberedHeading);
  if (
    distinctPages < 2 &&
    markers.length === 1 &&
    sorted.some((b) => b.role === 'figure-text')
  ) {
    return sorted;
  }

  // Delegate full 2D spatial partitioning to Layer 1 XY-Cut++ engine.
  const result = orderBlocksXyCutPlus(sorted, options);
  return result.ordered;
}

/**
 * Assemble PDF.js `TextItem` glyph runs into deduplicated positioned lines, recover
 * structured and borderless tables (`tableRows`), and sort into natural XY-Cut++
 * reading order (`readingOrder`).
 */
export function nativeLines(items: TextItem[], view: View, page: number) {
  const lines: Placed[] = [];
  const painted = new Map<string, Box[]>();
  let active: Placed | undefined;
  const flush = () => {
    if (active?.text.trim()) {
      active.text = active.text.trim();
      active.kind = classifyText(active.text);
      lines.push(active);
    }
    active = undefined;
  };
  for (const item of items) {
    if (!item.str.trim()) {
      if (item.str && active) active.text += ' ';
      if (item.hasEOL) flush();
      continue;
    }
    const box = itemBox(item, view),
      h = Math.max(0.003, box[3] - box[1]);
    // PDF producers often paint identical glyph runs twice to simulate bold.
    // Deduplicate before assembly: overprinted headings would otherwise look
    // like two "Step" columns and the workflow parser would consume them as a table.
    const prior = painted.get(item.str) ?? [];
    if (prior.some((b) => b.every((v, i) => Math.abs(v - box[i]) < 0.0015))) continue;
    prior.push(box);
    if (prior.length > 8) prior.shift();
    painted.set(item.str, prior);
    const gap = active ? (item.dir === 'rtl' ? active.bbox[0] - box[2] : box[0] - active.bbox[2]) : 0;
    if (
      active &&
      (Math.abs(midY(active.bbox) - midY(box)) > h * 0.55 || gap > Math.min(0.038, h * 2.2) || gap < -0.04)
    )
      flush();
    if (!active) active = { page, text: item.str, method: 'native', kind: 'text', bbox: box };
    else {
      if (gap > h * 0.15 && !/\s$/.test(active.text)) active.text += ' ';
      active.text += item.str;
      active.bbox = union(active.bbox, box);
    }
    if (item.hasEOL) flush();
  }
  flush();
  return readingOrder(tableRows(lines));
}
