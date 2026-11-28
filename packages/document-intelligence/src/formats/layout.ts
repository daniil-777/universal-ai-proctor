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
const numberMarker=/^(?:step|stage|phase|schritt|étape|paso)\s+#?(\d+)\b/iu;
export function hasNumberedHeading(block:SourceBlock) {
  return block.method==='native' && block.kind!=='table' && numberMarker.test(block.text.trim());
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

/** Infer table rows only after a visible header, with aligned cells underneath it. */
function tableRows(lines: Placed[]) {
  const rows: Placed[][] = [];
  for (const line of [...lines].sort(topDown)) {
    const last = rows.at(-1),
      h = line.bbox[3] - line.bbox[1];
    if (last && Math.abs(midY(last[0].bbox) - midY(line.bbox)) < Math.max(0.002, h * 0.5)) last.push(line);
    else rows.push([line]);
  }
  const output: Placed[] = [];
  let columns: number[] = [],
    previousBottom = 0;
  const header =
    /^(?:stage|step|phase|action|task|instruction|procedure|verification|check|criterion|criteria|tools?|equipment|outcome|result|id|schritt|étape|vérification|passo)s?\b/iu;
  for (const row of rows) {
    row.sort((a, b) => a.bbox[0] - b.bbox[0]);
    const separate = row.every((cell,i)=>i===0 || cell.bbox[0]>=row[i-1].bbox[2]-.004);
    const numberedTitle = row.some(cell=>/^(?:step|stage|phase|schritt|étape)\s+\d/iu.test(cell.text.trim()));
    const isHeader = row.length >= 2 && separate && !numberedTitle && row.filter((x) => header.test(x.text.trim())).length >= 2;
    if (isHeader) columns = row.map((x) => x.bbox[0]);
    const aligned =
      columns.length === row.length && row.every((c, i) => Math.abs(c.bbox[0] - columns[i]) < 0.045);
    if (isHeader || (aligned && row[0].bbox[1] - previousBottom < 0.045)) {
      const cells = row.map((c) => c.text);
      output.push({
        ...row[0],
        kind: 'table',
        text: cells.join('\t'),
        cells,
        bbox: row.map((r) => r.bbox).reduce(union),
      });
    } else {
      columns = [];
      output.push(...row);
    }
    previousBottom = Math.max(...row.map((r) => r.bbox[3]));
  }
  return output;
}

/** Two-column XY cut with full-width headings as vertical separators. */
export function readingOrder(lines: Placed[]) {
  const sorted = [...lines].sort(topDown);
  if (sorted.length < 4) return sorted;
  const markers=sorted.filter(hasNumberedHeading);
  // Short numbered headings can start a full-width section, with a photo on
  // the left and instructions on the right. A whole-page column cut would put
  // the next heading (and the page footer) before the current instructions.
  if (markers.length && markers.every((m,i)=>i===0 || (
    m.bbox[1]>=markers[i-1].bbox[3] &&
    Number(numberMarker.exec(m.text.trim())![1])>Number(numberMarker.exec(markers[i-1].text.trim())![1])
  ))) return sorted;
  let best: { x: number; score: number } | undefined;
  for (let x = 0.28; x <= 0.72; x += 0.025) {
    const left = sorted.filter((l) => l.bbox[2] < x - 0.008),
      right = sorted.filter((l) => l.bbox[0] > x + 0.008);
    const crossing = sorted.length - left.length - right.length;
    if (Math.min(left.length, right.length) < 2 || crossing > sorted.length * 0.35) continue;
    if (Math.min(left.at(-1)!.bbox[3], right.at(-1)!.bbox[3]) <= Math.max(left[0].bbox[1], right[0].bbox[1]))
      continue;
    const score = Math.min(left.length, right.length) - crossing * 1.5 - Math.abs(x - 0.5);
    if (!best || score > best.score) best = { x, score };
  }
  if (!best) return sorted;
  const output: Placed[] = [],
    left: Placed[] = [],
    right: Placed[] = [];
  const flush = () => {
    output.push(...left, ...right);
    left.length = right.length = 0;
  };
  for (const line of sorted) {
    if (line.bbox[2] < best.x) left.push(line);
    else if (line.bbox[0] > best.x) right.push(line);
    else {
      flush();
      output.push(line);
    }
  }
  flush();
  return output;
}

export function nativeLines(items: TextItem[], view: View, page: number) {
  const lines: Placed[] = [];
  const painted = new Map<string,Box[]>();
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
    if (prior.some(b=>b.every((v,i)=>Math.abs(v-box[i])<.0015))) continue;
    prior.push(box);
    if (prior.length>8) prior.shift();
    painted.set(item.str,prior);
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
