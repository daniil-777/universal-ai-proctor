import { ARROW_WEIGHTS, MIN_ARROW_SCORE } from './arrow-weights.ts';
import { endScore, enclosesInkLoop, type InkPatch } from './arrow-features.ts';
import { clampBox, inkThreshold, luma, validRaster, type PixelBox, type LocatedLine, type Raster } from './pixels.ts';

export interface Connection {
  from: number;
  to: number;
  confidence: number;
  box: PixelBox;
}
interface NodeBox {
  index: number;
  box: PixelBox;
}

/** Search only adjacent, aligned labels. Diagonal, bent, shared and bidirectional connectors require review. */
function adjacent(start: NodeBox, nodes: NodeBox[], vertical: boolean) {
  const { box } = start;
  const axis = vertical ? 'y' : 'x',
    cross = vertical ? 'x' : 'y';
  const size = vertical ? 'height' : 'width',
    breadth = vertical ? 'width' : 'height';
  const center = box[cross] + box[breadth] / 2,
    end = box[axis] + box[size];
  let nearest: NodeBox | undefined,
    gap = Infinity,
    ambiguous = false;
  for (const node of nodes) {
    if (node.index === start.index) continue;
    const other = node.box;
    const distance = other[axis] - end;
    const tolerance = vertical
      ? Math.max(8, Math.min(box.height, other.height) * 1.2)
      : Math.max(5, Math.min(box.height, other.height) * 0.65);
    if (distance < 0 || Math.abs(other[cross] + other[breadth] / 2 - center) > tolerance) continue;
    if (distance < gap - 3) {
      nearest = node;
      gap = distance;
      ambiguous = false;
    } else if (Math.abs(distance - gap) <= 3) ambiguous = true;
  }
  if (!ambiguous && nearest && gap >= 13 && gap <= 600) return nearest;
}

function connectorPatch(image: Raster, a: PixelBox, b: PixelBox, vertical: boolean, threshold: number) {
  const start = Math.ceil(vertical ? a.y + a.height : a.x + a.width);
  const end = Math.floor(vertical ? b.y : b.x);
  const center = vertical
    ? (a.x + a.width / 2 + b.x + b.width / 2) / 2
    : (a.y + a.height / 2 + b.y + b.height / 2) / 2;
  const half = Math.max(5, Math.min(34, Math.round(Math.min(a.height, b.height) * 0.9)));
  const crossStart = Math.max(0, Math.floor(center) - half);
  const crossEnd = Math.min(vertical ? image.width : image.height, Math.ceil(center) + half + 1);
  const width = end - start,
    height = crossEnd - crossStart;
  const ink = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < height; y++) {
      const first = start + x,
        second = crossStart + y;
      if (luma(image, vertical ? second : first, vertical ? first : second) <= threshold) {
        ink[y * width + x] = 1;
        count++;
      }
    }
    // A box border crossing the entire corridor can be detached from the connecting shaft.
    if (count >= height * 0.9) for (let y = 0; y < height; y++) ink[y * width + x] = 0;
  }
  // A single 8-connected elongated ink component must span a substantial part of the gap.
  const queue = new Int32Array(ink.length);
  const candidates: Array<{ patch: InkPatch; box: PixelBox }> = [];
  for (let seed = 0; seed < ink.length; seed++) {
    if (ink[seed] !== 1) continue;
    let length = 1,
      xmin = width,
      xmax = 0,
      ymin = height,
      ymax = 0;
    queue[0] = seed;
    ink[seed] = 2;
    for (let i = 0; i < length; i++) {
      const point = queue[i],
        y = Math.floor(point / width),
        x = point % width;
      xmin = Math.min(xmin, x);
      xmax = Math.max(xmax, x);
      ymin = Math.min(ymin, y);
      ymax = Math.max(ymax, y);
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
          const index = yy * width + xx;
          if (ink[index] === 1) {
            queue[length++] = index;
            ink[index] = 2;
          }
        }
      }
    }
    const w = xmax - xmin + 1,
      h = ymax - ymin + 1;
    if (
      w < Math.max(13, width * 0.38) ||
      h < 4 ||
      w < 2.15 * h ||
      h > 44 ||
      length / (w * h) > 0.7 ||
      xmin > width * 0.48 ||
      width - 1 - xmax > width * 0.48 ||
      Math.abs((ymin + ymax) / 2 - (height - 1) / 2) > 0.55 * half
    )
      continue;
    const shape = new Uint8Array(w * h);
    for (let i = 0; i < length; i++)
      shape[(Math.floor(queue[i] / width) - ymin) * w + (queue[i] % width) - xmin] = 1;
    const box = vertical
      ? { x: crossStart + ymin, y: start + xmin, width: h, height: w }
      : { x: start + xmin, y: crossStart + ymin, width: w, height: h };
    candidates.push({ patch: { width: w, height: h, ink: shape }, box });
  }
  if (candidates.length === 1) return candidates[0];
}

/** Return directed ink-supported candidates. Indices refer to the supplied OCR label array. */
export function detectDiagramConnections(
  image: Raster,
  lines: LocatedLine[],
  threshold?: number,
): Connection[] {
  // Bound the pair search and avoid interpreting dense page text as a diagram.
  if (lines.length < 2 || lines.length > 160 || !validRaster(image)) return [];
  const cutoff = threshold ?? inkThreshold(image);
  const nodes: NodeBox[] = [];
  lines.forEach((line, index) => {
    const box = clampBox(line.box, image);
    if (box && line.text.trim().length >= 2 && line.confidence >= 0.35) nodes.push({ index, box });
  });
  const result: Connection[] = [];
  for (const start of nodes)
    for (const vertical of [false, true]) {
      const end = adjacent(start, nodes, vertical);
      if (!end) continue;
      const candidate = connectorPatch(image, start.box, end.box, vertical, cutoff);
      if (!candidate) continue;
      const tail = endScore(candidate.patch, false, ARROW_WEIGHTS);
      const head = endScore(candidate.patch, true, ARROW_WEIGHTS);
      if (
        Math.max(head, tail) < MIN_ARROW_SCORE ||
        Math.min(head, tail) > 0.22 ||
        enclosesInkLoop(candidate.patch)
      )
        continue;
      result.push({
        from: head > tail ? start.index : end.index,
        to: head > tail ? end.index : start.index,
        confidence: Math.min(Math.max(head, tail), 1 - Math.min(head, tail)),
        box: candidate.box,
      });
    }
  return result;
}
