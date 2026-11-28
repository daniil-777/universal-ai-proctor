import { detectDiagramConnections } from './diagram.ts';
import {
  handwritingAssetDirectory,
  recognizeLines,
  segmentLines,
  type HandwritingAdapter,
} from './handwriting.ts';
import {
  clampBox,
  inkThreshold,
  validRaster,
  type LocatedLine,
  type PixelBox,
  type Raster,
} from './pixels.ts';

export type { PixelBox, Raster, LocatedLine } from './pixels.ts';
export type { HandwritingAdapter } from './handwriting.ts';
export { validateHandwritingAdapter } from './handwriting.ts';
export { detectDiagramConnections } from './diagram.ts';

interface ReadOptions {
  assetBase: string;
  handwriting?: boolean;
  handwritingAdapter?: HandwritingAdapter;
  signal?: AbortSignal;
  /** Bound second opinions on the few print boxes a page detector could not cover. */
  candidateLimit?: number;
  advancedLimit?: number;
}

interface Candidate {
  original: PixelBox;
  crop: PixelBox;
}

function handwritingCandidates(image: Raster, lines: LocatedLine[], threshold: number) {
  if (!lines.length) return segmentLines(image, threshold).map((box) => ({ original: box, crop: box }));
  const candidates: Candidate[] = [];
  for (const line of lines) {
    if (line.recognizer && line.recognizer !== 'tesseract') continue;
    if (lines.length > 1 && line.confidence >= 0.82 && line.text.trim()) continue;
    const crop = clampBox(line.box, image, Math.max(1, line.box.height * 0.12));
    if (crop) candidates.push({ original: line.box, crop });
  }
  return candidates;
}

/** Preserve the primary OCR box so callers can associate two readings of the same patch. */
function retain(reading: LocatedLine, merged: LocatedLine[], reads: LocatedLine[]) {
  const at = merged.findIndex((line) => line.box === reading.box);
  if (at >= 0) merged[at] = reading;
  else merged.push(reading);
  reads.push(reading);
}

/**
 * Read ink-supported connectors and uncertain English handwriting locally. The reader returns
 * alternative transcriptions for review and keeps all original OCR indices stable.
 */
export async function readVisualDetails(image: Raster, lines: LocatedLine[], options: ReadOptions) {
  options.signal?.throwIfAborted();
  if (!validRaster(image)) throw new Error('Expected RGBA pixels for visual document analysis.');
  const threshold = inkThreshold(image);
  const warnings: string[] = [];
  const reads: LocatedLine[] = [];
  const merged = [...lines];
  const candidates = options.handwriting ? handwritingCandidates(image, lines, threshold) : [];
  const limit = options.candidateLimit ?? 32;
  if (candidates.length > limit) warnings.push('Handwriting review reached the limit of ' + limit + ' additional lines on this page.');
  const selected = candidates.slice(0, limit);
  const scores = new Map<PixelBox, number>();
  if (selected.length) {
    const crops = selected.map((candidate) => candidate.crop);
    try {
      const results = await recognizeLines(
        image,
        crops,
        options.assetBase,
        options.signal,
        options.handwritingAdapter,
      );
      for (const result of results) {
        const box = selected[crops.indexOf(result.box)].original;
        const first = merged.find((line) => line.box === box);
        if (first?.text && first.text !== result.text && warnings.length < 8)
          warnings.push(
            'Readers disagree on a line. Compare “' +
              first.text.slice(0, 100) +
              '” and “' +
              result.text.slice(0, 100) +
              '” with the source.',
          );
        scores.set(box, result.confidence);
        retain({ ...result, box, recognizer: 'pp-ocrv5' }, merged, reads);
      }
    } catch {
      options.signal?.throwIfAborted();
      warnings.push('The English line recognizer could not run. Check the original line or enter its text.');
    }
  }
  // Bound the expensive autoregressive path. A plausible language prior cannot establish a stage.
  const uncertain = selected.filter((candidate) => (scores.get(candidate.original) ?? 0) < 0.89).slice(0, options.advancedLimit ?? 2);
  if (uncertain.length) {
    try {
      const { advancedLine } = await import('./trocr.ts');
      const directory = handwritingAssetDirectory(options.assetBase, new URL(globalThis.location.href));
      for (const { original, crop } of uncertain) {
        const alternative = await advancedLine(image, crop, directory, options.signal);
        if (!alternative) continue;
        const previous = merged.find((line) => line.box === original);
        if (previous?.text.trim()) {
          if (previous.text !== alternative.text)
            warnings.push(
              'Advanced handwriting suggests “' +
                alternative.text.slice(0, 160) +
                '” for “' +
                previous.text.slice(0, 160) +
                '”. Compare the line with the original.',
            );
        } else {
          retain(
            {
              ...alternative,
              confidence: Math.min(0.6, alternative.confidence),
              box: original,
              recognizer: 'trocr',
            },
            merged,
            reads,
          );
          warnings.push(
            'Review the advanced handwriting transcription “' +
              alternative.text.slice(0, 160) +
              '” against the original.',
          );
        }
      }
    } catch {
      options.signal?.throwIfAborted();
      warnings.push(
        'Advanced handwriting recognition could not run. Review the available reading against the source.',
      );
    }
  }
  return { connections: detectDiagramConnections(image, merged, threshold), reads, warnings };
}
