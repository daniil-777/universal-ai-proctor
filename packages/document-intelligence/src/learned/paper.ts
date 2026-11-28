import { inkThreshold } from './pixels.ts';
import { levelPaper } from './paper-light.ts';
import {
  handwritingAssetDirectory,
  recognizeLines,
  segmentLines,
  type HandwritingAdapter,
} from './handwriting.ts';
import { detectTextRegions, rectifyRegion, type TextRegion } from './text-detector.ts';
import type { LocatedLine, PixelBox, Raster } from './pixels.ts';

const LIMIT = 72;
const area = (b: PixelBox) => b.width * b.height;
function intersection(a: PixelBox, b: PixelBox) {
  return (
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  );
}

/** An isolated line already has a crop. Printed pages with readable text stay
 * on the inexpensive reader. Colour variation and weak/columnar text are a
 * trigger for photographed paper when English recognition is selected. */
export function needsPaperDetection(image: Raster, lines: LocatedLine[], handwriting: boolean) {
  if (Math.min(image.width, image.height) < 100 || image.width / image.height > 2.2) return false;
  if (handwriting) return true;
  const numbers = lines.filter((l) => /\d[,.]\d{2,3}\b/u.test(l.text)).length;
  const strong = lines.filter((l) => l.confidence >= 0.75 && l.text.trim().length >= 3).length;
  if (!numbers && lines.length > 3 && strong > 0.7 * lines.length) return false;
  let coloured = 0,
    pale = 0,
    dark = 0,
    total = 0;
  const stride = Math.max(1, Math.ceil(Math.max(image.width, image.height) / 80));
  for (let y = 0; y < image.height; y += stride)
    for (let x = 0; x < image.width; x += stride) {
      const i = 4 * (y * image.width + x),
        r = image.data[i],
        g = image.data[i + 1],
        b = image.data[i + 2];
      const spread = Math.max(r, g, b) - Math.min(r, g, b),
        light = (r + 2 * g + b) / 4;
      if (spread > 12) coloured++;
      if (spread < 40 && light > 155) pale++;
      if (light < 110) dark++;
      total++;
    }
  return coloured > 0.08 * total && (lines.length >= 2 || (pale > 0.44 * total && dark > 0.012 * total));
}

/** A partial patch must not erase a longer line. Remove duplicate readings only
 * when a confident peer or a set of separate patches covers the original ink. */
export function fusePaperLines(original: LocatedLine[], proposals: LocatedLine[]) {
  if (!proposals.length) return original;
  const kept = original.filter((line) => {
    let peak = 0;
    const intervals: { left: number; right: number; height: number }[] = [];
    for (const patch of proposals) {
      const overlap = intersection(line.box, patch.box);
      if (overlap < 0.5 * Math.min(area(line.box), area(patch.box))) continue;
      const left = Math.max(line.box.x, patch.box.x),
        right = Math.min(line.box.x + line.box.width, patch.box.x + patch.box.width);
      intervals.push({ left, right, height: overlap / (right - left) });
      peak = Math.max(peak, patch.confidence);
    }
    // Counting overlapping patches twice could erase a sentence when only its
    // first word was detected. Count each horizontal interval at most once.
    let covered = 0,
      end = -Infinity;
    for (const span of intervals.sort((a, b) => a.left - b.left || b.height - a.height)) {
      covered += Math.max(0, span.right - Math.max(end, span.left)) * span.height;
      end = Math.max(end, span.right);
    }
    return (
      covered < 0.52 * area(line.box) || peak < Math.min(0.86, Math.max(0.67, line.confidence - 0.1))
    );
  });
  const add = proposals.filter(
    (patch) =>
      !kept.some(
        (line) => intersection(line.box, patch.box) > 0.6 * Math.min(area(line.box), area(patch.box)),
      ),
  );
  return [...kept, ...add].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

/** Short glyphs have an unstable principal axis. On an otherwise upright sheet
 * their vertical strokes should stay vertical when sent to the line reader. */
export function orientShortRegions(regions: TextRegion[]): TextRegion[] {
  const lines = regions.filter((r) => r.width > 3 * r.height && Math.abs(r.angle) < Math.PI / 4);
  if (lines.length < 3) return regions;
  const roll = lines.map((r) => r.angle).sort((a, b) => a - b)[Math.floor(lines.length / 2)];
  return regions.map((r) => {
    const diff = r.angle - roll;
    if (r.width > 2.8 * r.height || Math.abs(diff) < 0.48) return r;
    const c = Math.abs(Math.cos(diff)),
      s = Math.abs(Math.sin(diff));
    return { ...r, angle: roll, width: c * r.width + s * r.height, height: s * r.width + c * r.height };
  });
}
export async function readPaperRegions(
  image: Raster,
  assetBase: string,
  handwriting: boolean,
  warn: (message: string) => void,
  signal?: AbortSignal,
  adapter?: HandwritingAdapter,
) {
  const directory = handwritingAssetDirectory(assetBase, new URL(globalThis.location.href));
  const regions = orientShortRegions(await detectTextRegions(image, directory, signal));
  // Prefer stronger kernels if the page exceeds the device budget, then restore
  // page order for recognition and source review.
  const selected = [...regions]
    .sort((a, b) => b.score - a.score)
    .slice(0, LIMIT)
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  if (selected.length < regions.length)
    warn('Text detection reached its limit of 72 regions. Review the remaining page.');
  const reads: LocatedLine[] = [];
  const uncertain = [];
  let retries = 0;
  for (const region of selected) {
    signal?.throwIfAborted();
    const crop = rectifyRegion(image, region);
    const bounds = { x: 0, y: 0, width: crop.width, height: crop.height };
    let [line] = await recognizeLines(crop, [bounds], assetBase, signal, adapter);
    if ((!line || line.confidence < 0.84) && retries < 16) {
      retries++;
      const [second] = await recognizeLines(levelPaper(crop), [bounds], assetBase, signal, adapter);
      if (second && (!line || second.confidence > line.confidence + 0.02)) {
        // Competing numeric readings are source-review material on a printed form.
        if (
          line &&
          /\d/u.test(line.text) &&
          line.text.replace(/\D/gu, '') !== second.text.replace(/\D/gu, '')
        ) {
          line = { ...line, confidence: Math.min(0.79, line.confidence) };
        } else line = second;
      }
    }
    if (line)
      reads.push({
        text: line.text,
        confidence: line.confidence,
        box: region.box,
        recognizer: 'pp-ocrv5',
      });
    else if (handwriting && region.width / region.height > 1.7) uncertain.push(region);
  }
  if (uncertain.length) {
    try {
      const { advancedLine } = await import('./trocr.ts');
      for (const region of uncertain.slice(0, 2)) {
        const crop = rectifyRegion(image, region);
        const alt = await advancedLine(
          crop,
          { x: 0, y: 0, width: crop.width, height: crop.height },
          directory,
          signal,
        );
        if (alt)
          reads.push({
            text: alt.text,
            confidence: Math.min(0.6, alt.confidence),
            box: region.box,
            recognizer: 'trocr',
          });
      }
    } catch {
      signal?.throwIfAborted();
      warn(
        'The optional handwriting decoder is unavailable. Review the detected lines against the paper.',
      );
    }
  }
  return reads;
}

/** Cursive ascenders and short words can fall outside a print detector's box.
 * For an explicitly supplied single-line image, compare the original full strip
 * with its illumination-corrected copy. Agreement is required for digit changes.
 */
export async function readCroppedLine(
  image: Raster,
  lines: LocatedLine[],
  assetBase: string,
  signal?: AbortSignal,
  adapter?: HandwritingAdapter,
) {
  const aspect = image.width / image.height;
  if (aspect < 2.2 || aspect > 30 || image.height < 16 || lines.length > 4) return;
  if (!lines.length && segmentLines(image, inkThreshold(image)).length !== 1) return;
  if (lines.length) {
    const centers = lines.map((l) => (l.box.y + l.box.height / 2) / image.height);
    if (
      Math.max(...centers) - Math.min(...centers) > 0.33 ||
      !lines.some((l) => l.box.height > 0.3 * image.height)
    )
      return;
  }
  const bounds = { x: 0, y: 0, width: image.width, height: image.height };
  const [raw] = await recognizeLines(image, [bounds], assetBase, signal, adapter);
  const [leveled] = await recognizeLines(levelPaper(image), [bounds], assetBase, signal, adapter);
  const best = raw && (!leveled || raw.confidence >= leveled.confidence) ? raw : leveled;
  if (!best || best.confidence < 0.76) return;
  const current = [...lines]
    .sort((a, b) => a.box.x - b.box.x)
    .map((l) => l.text)
    .join(' ');
  if (current === best.text) return;
  const weight = lines.reduce((n, l) => n + l.text.length, 0);
  const quality = weight ? lines.reduce((n, l) => n + l.confidence * l.text.length, 0) / weight : 0;
  const digits = (s: string) => s.replace(/\D/g, '');
  if (current && digits(current) !== digits(best.text) && raw?.text !== leveled?.text) return;
  // Two agreeing whole-strip readings can restore a lost space or word between
  // fragments. A single overconfident short guess cannot erase a long sentence.
  const corroborated = lines.length > 1 && raw?.text === leveled?.text;
  if (best.text.length < 0.75 * current.length || (!corroborated && best.confidence < quality)) return;
  return { text: best.text, confidence: best.confidence, box: bounds, recognizer: 'pp-ocrv5' as const };
}
