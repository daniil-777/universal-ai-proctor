/**
 * Layer 1 — 4-Tier Document Ingestion Cascade Router & Reference-Free Page Quality / CER Estimator.
 *
 * Implements the reference-free Document Image Quality Assessment (DIQA) and 4-tier
 * cost-aware ingestion cascade specified in Blueprint Section 3.1:
 *   - `tier-0-native-structured`: Explicit semantic formats (DITA, BPMN, draw.io,
 *     Mermaid, CSV/TSV, XLSX/ODS, filled PDF AcroForm / HTML form controls).
 *   - `tier-1-native-spatial`: Positioned native PDF / Office text runs routed to
 *     XY-Cut++, Split-and-Merge Table Recovery, and Spatial Graph linking.
 *   - `tier-2-ocr-visual`: Raster/scanned pages, embedded figures, or PDFs with
 *     unmapped/PUA glyph ratio `>= 0.15` routed to Tesseract + PP-OCRv5.
 *   - `tier-3-fallback-escalation`: Triggered when predicted CER `> 0.18`, OCR p10
 *     confidence `< 0.55`, or severe blur/skew indicates TrOCR / SmolVLM / HITL review.
 *
 * Computes a 10-feature reference-free quality vector (text/geometry always available
 * in Node & Browser + optional pure-ES2022 raster blur/contrast/skew/ink helper).
 *
 * Zero Node-only imports; pure ES2022 compatible with Web Workers and Node 24.
 */

import {
  clamp01,
  iou2D,
  isValidBox,
  toBox1000,
  type Box1000,
  type SpatialBlockLike,
} from '../layout/coords.ts';

/** Four-tier cost-aware ingestion cascade tiers. */
export type CascadeTier =
  | 'tier-0-native-structured'
  | 'tier-1-native-spatial'
  | 'tier-2-ocr-visual'
  | 'tier-3-fallback-escalation';

/** Page quality classification band derived from estimated Character Error Rate (CER). */
export type PageQualityGrade = 'high' | 'medium' | 'degraded';

/** Minimal raster image buffer accepted by `estimateRasterQuality` (matches browser `ImageData`). */
export interface RasterImageLike {
  width: number;
  height: number;
  /** Either RGBA (`width * height * 4`) or single-channel grayscale (`width * height`). */
  data: Uint8ClampedArray | Uint8Array;
}

/** Reference-free raster quality measurements extracted from page luminance statistics. */
export interface RasterQualityMetrics {
  /** Normalized Laplacian sharpness score in `[0, 1]` (`0` = severely blurred, `1` = crisp). */
  blurScore: number;
  /** Raw variance of the 4-neighbor discrete Laplacian operator over luminance. */
  laplacianVariance: number;
  /** 95th–5th percentile luminance dynamic range divided by 255 in `[0, 1]`. */
  contrastScore: number;
  /** Estimated page skew angle in degrees within `[-12, +12]`. */
  skewDegrees: number;
  /** Fraction of foreground dark ink pixels in `[0, 1]`. */
  inkDensity: number;
}

/** 10-feature reference-free page quality telemetry vector. */
export interface PageQualityMetrics {
  blockCount: number;
  /** Feature 1: Fraction of blocks extracted natively (`method !== 'ocr'`). */
  nativeRatio: number;
  /** Feature 2: Mean recognizer confidence across page blocks (`1.0` for clean native). */
  ocrConfMean: number;
  /** Feature 3: 10th-percentile block confidence (sensitive to localized degradation). */
  ocrConfP10: number;
  /** Feature 4: Standard deviation of block confidences on the page. */
  ocrConfStd: number;
  /** Feature 5: Fraction of >=3-char alphabetic tokens failing multilingual trigram/shape plausibility. */
  oovGibberishRatio: number;
  /** Feature 6: Ratio of replacement/PUA/control/artifact glyphs (`\uFFFD`, `\uE000-\uF8FF`). */
  unmappedGlyphRatio: number;
  /** Feature 7: Ratio of isolated 1–2 char non-stopword/non-unit token fragments. */
  fragmentationRatio: number;
  /** Feature 8: Ratio of non-duplicate positioned box pairs with mutual `IoU_2D > 0.35`. */
  boxOverlapAnomaly: number;
  /** Feature 9: Raster blur penalty in `[0, 1]` (`0` when raster is sharp or absent). */
  blurPenalty: number;
  /** Feature 10: Combined contrast, ink-density, and skew penalty in `[0, 1]`. */
  contrastSkewPenalty: number;
  /** Optional raw raster measurements when `raster` image data was provided. */
  blurScore?: number;
  contrastScore?: number;
  skewDegrees?: number;
  inkDensity?: number;
}

/** Reference-free quality & cascade routing report for one document page. */
export interface PageQualityReport {
  sourceId: string;
  page: number;
  tier: CascadeTier;
  quality: PageQualityGrade;
  /** Predicted Character Error Rate in `[0, 1]`. */
  estimatedCer: number;
  metrics: PageQualityMetrics;
  /** Normalized 10-element feature vector ordered identically to `PageQualityMetrics` features 1..10. */
  featureVector: readonly [
    nativeRatio: number,
    ocrConfMean: number,
    ocrConfP10: number,
    ocrConfStd: number,
    oovGibberishRatio: number,
    unmappedGlyphRatio: number,
    fragmentationRatio: number,
    boxOverlapAnomaly: number,
    blurPenalty: number,
    contrastSkewPenalty: number,
  ];
  escalationRecommended: boolean;
  reasons: string[];
}

/** Options controlling reference-free page quality evaluation and tier routing. */
export interface PageQualityOptions {
  sourceId?: string;
  page?: number;
  /** Optional source format hint (e.g. `'dita'`, `'bpmn'`, `'csv'`, `'xlsx'`, `'pdf'`, `'image'`). */
  sourceFormat?: string;
  /** Optional raster image data for pixel-level blur, contrast, skew, and ink density metrics. */
  raster?: RasterImageLike;
  /** CER ceiling for `quality: 'high'`. Default `0.06`. */
  highQualityMaxCer?: number;
  /** CER ceiling for `quality: 'medium'` (above escalates to Tier 3). Default `0.18`. */
  mediumQualityMaxCer?: number;
}

/** Aggregate cascade report across all pages of a document or bundle. */
export interface DocumentCascadeReport {
  sourceId: string;
  pages: PageQualityReport[];
  dominantTier: CascadeTier;
  overallQuality: PageQualityGrade;
  meanEstimatedCer: number;
  maxEstimatedCer: number;
  escalatedPages: number[];
}

const STRUCTURED_FORMATS = new Set([
  'dita',
  'bpmn',
  'drawio',
  'mermaid',
  'csv',
  'tsv',
  'xlsx',
  'ods',
  'json',
  'xml',
  'html-form',
]);

// Common 1–2 char multilingual words, prepositions, articles, pronouns, and SI units that
// must NOT be counted as OCR fragmentation noise.
const VALID_SHORT_TOKENS = new Set([
  'a', 'i', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it', 'me',
  'my', 'no', 'of', 'ok', 'on', 'or', 'so', 'to', 'up', 'us', 'vs', 'we', 'am', 'pm', 'id',
  // German / French / Italian / Spanish short function words
  'ab', 'am', 'an', 'da', 'de', 'di', 'du', 'el', 'en', 'er', 'es', 'et', 'il', 'im', 'in',
  'je', 'la', 'le', 'lo', 'ne', 'ob', 'ou', 'se', 'si', 'su', 'tu', 'um', 'un', 'zu', 'al',
  'y', 'o', 'e', 'u', 'à', 'è', 'é',
  // Units & symbols
  's', 'm', 'g', 'l', 'v', 'c', 'f', 'k', 'w', 'n', 'h', 'p', 'x', 'r',
  'mm', 'cm', 'km', 'um', 'nm', 'mg', 'kg', 'ug', 'ml', 'ul', 'hz', 'pa', 'hr', 'ph',
  'dc', 'ac', 'uv', 'rf', 'no', 'nr', 'st', 'nd', 'rd', 'th', 'dr', 'mr', 'ms',
]);

// Impossible/extremely rare bigrams across EN/DE/FR/IT/ES Latin scripts indicating OCR garbling.
const IMPLAUSIBLE_BIGRAM_RE =
  /(?:qx|xq|qj|jq|vx|xv|zx|xz|qz|zq|wq|qw|jx|xj|bx|xb|fq|qf|gq|qg|kq|qk|pq|qp|vq|qv|wx|xw|zj|jz|zf|fz|bk|kb|cx|xc|dx|xd|fx|xf|gx|xg|hx|xh|kx|xk|mx|xm|px|xp|tx|xt|vw|wv)/iu;

const VOWEL_RE = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ]/iu;
const CONSONANT_RUN_RE = /[bcdfghjklmnpqrstvwxz]{6,}/iu;
const TRIPLE_CHAR_RE = /(.)\1\1/iu;
const UNMAPPED_GLYPH_RE = /[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000b\u000e-\u001f□■▯]/gu;

function sigmoid(z: number): number {
  if (z >= 20) return 1;
  if (z <= -20) return 0;
  return 1 / (1 + Math.exp(-z));
}

function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 1;
  if (sorted.length === 1) return sorted[0];
  const idx = clamp01(p) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Determine whether an alphabetic token (`length >= 3`) looks like OCR gibberish across
 * EN/DE/FR/IT/ES while avoiding false positives on legitimate ALL-CAPS acronyms/codes.
 */
function isImplausibleAlphabeticToken(token: string): boolean {
  if (token.length < 3) return false;
  // Exempt short all-uppercase acronyms/standards (e.g., ISO, SOP, ECG, PVC, ICU, RPM, PDF, SKU).
  if (token.length <= 6 && /^[A-Z]+$/u.test(token)) return false;

  const lower = token.toLowerCase();
  if (TRIPLE_CHAR_RE.test(lower)) return true;
  if (!VOWEL_RE.test(lower)) return true;
  if (CONSONANT_RUN_RE.test(lower)) return true;
  if (IMPLAUSIBLE_BIGRAM_RE.test(lower)) return true;

  // Mixed internal capitalization noise (e.g. `tEsTiNg`, `cAliBrAte`, excluding normal camelCase length <= 1 transition).
  let caseSwitches = 0;
  for (let i = 2; i < token.length; i++) {
    const prevUpper = token[i - 1] !== token[i - 1].toLowerCase();
    const curUpper = token[i] !== token[i].toLowerCase();
    if (prevUpper !== curUpper) caseSwitches++;
  }
  if (caseSwitches >= 2) return true;

  // Very low vowel ratio on long words (>= 8 chars with <= 1 vowel).
  if (lower.length >= 8) {
    const vowels = (lower.match(/[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ]/gu) ?? []).length;
    if (vowels / lower.length < 0.14) return true;
  }

  return false;
}

/**
 * Pure-ES2022 reference-free raster quality estimator computing:
 *   - `blurScore` (normalized 4-neighbor Laplacian variance)
 *   - `contrastScore` (95th–5th percentile luminance dynamic range / 255)
 *   - `skewDegrees` (coarse-to-fine horizontal projection variance across `[-12°, +12°]`)
 *   - `inkDensity` (dark foreground fraction)
 *
 * Operates in `O(W * H / stride^2)` with automatic downsampling to `<= 320px` max side
 * so execution stays under ~2 ms in Web Workers and Node 24.
 */
export function estimateRasterQuality(image: RasterImageLike): RasterQualityMetrics {
  const { width, height, data } = image;
  if (width < 3 || height < 3 || data.length === 0) {
    return {
      blurScore: 0,
      laplacianVariance: 0,
      contrastScore: 0,
      skewDegrees: 0,
      inkDensity: 0,
    };
  }

  const isGrayscale = data.length === width * height;
  const channels = isGrayscale ? 1 : 4;
  const maxDim = Math.max(width, height);
  const stride = Math.max(1, Math.floor(maxDim / 320));
  const sw = Math.max(3, Math.floor(width / stride));
  const sh = Math.max(3, Math.floor(height / stride));

  const lum = new Float32Array(sw * sh);
  const hist = new Uint32Array(256);

  for (let sy = 0; sy < sh; sy++) {
    const py = Math.min(height - 1, sy * stride);
    for (let sx = 0; sx < sw; sx++) {
      const px = Math.min(width - 1, sx * stride);
      const base = (py * width + px) * channels;
      const gray =
        channels === 1
          ? data[base]
          : 0.299 * data[base] + 0.587 * data[base + 1] + 0.114 * data[base + 2];
      lum[sy * sw + sx] = gray;
      hist[Math.max(0, Math.min(255, Math.round(gray)))]++;
    }
  }

  // Exact 5th and 95th percentile luminance from 256-bin histogram.
  const totalPixels = sw * sh;
  const target05 = totalPixels * 0.05;
  const target95 = totalPixels * 0.95;
  let cum = 0;
  let p05 = 0;
  let p95 = 255;
  let got05 = false;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (!got05 && cum >= target05) {
      p05 = v;
      got05 = true;
    }
    if (cum >= target95) {
      p95 = v;
      break;
    }
  }
  const contrastScore = clamp01((p95 - p05) / 255);

  // Foreground dark ink threshold and density.
  const fgThresh = contrastScore >= 0.15 ? Math.min(200, p05 + (p95 - p05) * 0.45) : 128;
  let darkCount = 0;
  const fgX: number[] = [];
  const fgY: number[] = [];

  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      if (lum[sy * sw + sx] < fgThresh) {
        darkCount++;
        fgX.push(sx);
        fgY.push(sy);
      }
    }
  }
  const inkDensity = darkCount / Math.max(1, totalPixels);

  // Discrete 4-neighbor Laplacian variance for sharpness / blur assessment.
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let sy = 1; sy < sh - 1; sy++) {
    const rowOff = sy * sw;
    for (let sx = 1; sx < sw - 1; sx++) {
      const idx = rowOff + sx;
      const lap =
        lum[idx - 1] + lum[idx + 1] + lum[idx - sw] + lum[idx + sw] - 4 * lum[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const laplacianVariance = Math.max(0, lapCount > 0 ? lapSqSum / lapCount - lapMean * lapMean : 0);
  const blurScore = clamp01(1 - Math.exp(-laplacianVariance / 450));

  // Coarse-to-fine horizontal projection profile variance for skew angle in [-12°, +12°].
  let skewDegrees = 0;
  if (fgX.length >= 20 && inkDensity >= 0.004 && inkDensity <= 0.65) {
    // Subsample foreground points deterministically so skew scoring stays <1 ms.
    const step = Math.max(1, Math.floor(fgX.length / 2200));
    const sampleX: number[] = [];
    const sampleY: number[] = [];
    const halfW = sw / 2;
    const halfH = sh / 2;
    for (let i = 0; i < fgX.length; i += step) {
      sampleX.push(fgX[i] - halfW);
      sampleY.push(fgY[i] - halfH);
    }

    const binCount = sh + Math.ceil(sw * 0.25) + 4;
    const binOffset = Math.floor(binCount / 2);
    const proj = new Uint32Array(binCount);

    const scoreAngle = (deg: number): number => {
      proj.fill(0);
      const rad = (deg * Math.PI) / 180;
      const sinA = Math.sin(rad);
      const cosA = Math.cos(rad);
      for (let i = 0; i < sampleX.length; i++) {
        // Rotate by -deg so a page tilted at +deg aligns horizontally.
        const ry = Math.round(sampleY[i] * cosA - sampleX[i] * sinA) + binOffset;
        if (ry >= 0 && ry < binCount) proj[ry]++;
      }
      let sumSq = 0;
      for (let b = 0; b < binCount; b++) {
        const c = proj[b];
        if (c > 0) sumSq += c * c;
      }
      return sumSq;
    };

    let bestAngle = 0;
    let bestScore = -1;
    for (let deg = -12; deg <= 12; deg += 1.5) {
      const s = scoreAngle(deg);
      if (s > bestScore) {
        bestScore = s;
        bestAngle = deg;
      }
    }
    // Fine refinement around coarse winner (±1.5° at 0.3° step).
    const lo = Math.max(-12, bestAngle - 1.5);
    const hi = Math.min(12, bestAngle + 1.5);
    for (let deg = lo; deg <= hi + 1e-6; deg += 0.3) {
      const s = scoreAngle(deg);
      if (s > bestScore) {
        bestScore = s;
        bestAngle = deg;
      }
    }
    skewDegrees = Number(bestAngle.toFixed(2));
  }

  return {
    blurScore: Number(blurScore.toFixed(4)),
    laplacianVariance: Number(laplacianVariance.toFixed(2)),
    contrastScore: Number(contrastScore.toFixed(4)),
    skewDegrees,
    inkDensity: Number(inkDensity.toFixed(4)),
  };
}

/**
 * Evaluate reference-free page quality, predict Character Error Rate (`estimatedCer`),
 * and assign the appropriate 4-tier ingestion cascade tier (`CascadeTier`).
 */
export function assessPageQuality(
  blocks: readonly SpatialBlockLike[],
  options: PageQualityOptions = {},
): PageQualityReport {
  const sourceId = options.sourceId ?? 'source-1';
  const page = options.page ?? blocks[0]?.page ?? 1;
  const highMaxCer = options.highQualityMaxCer ?? 0.06;
  const medMaxCer = options.mediumQualityMaxCer ?? 0.18;

  const blockCount = blocks.length;
  let nativeCount = 0;
  let structuredBlockCount = 0;
  const confs: number[] = [];
  const boxes: Box1000[] = [];

  let totalChars = 0;
  let unmappedChars = 0;
  let totalAlpha3Tokens = 0;
  let oovGibberishTokens = 0;
  let totalTokens = 0;
  let fragmentTokens = 0;

  for (const block of blocks) {
    const isOcr = block.method === 'ocr';
    if (!isOcr) nativeCount++;
    if (
      (block.cells && block.cells.length >= 2) ||
      block.formField !== undefined ||
      block.role !== undefined
    ) {
      structuredBlockCount++;
    }

    const conf = isOcr ? clamp01(block.confidence ?? 0.75) : clamp01(block.confidence ?? 1.0);
    confs.push(conf);

    if (isValidBox(block.bbox)) {
      boxes.push(toBox1000(block.bbox));
    }

    const text = block.text;
    totalChars += text.length;
    const unmapped = text.match(UNMAPPED_GLYPH_RE);
    if (unmapped) unmappedChars += unmapped.length;

    const rawTokens = text.split(/\s+/u).filter(Boolean);
    for (const raw of rawTokens) {
      const cleaned = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (!cleaned) continue;
      totalTokens++;

      // Fragmentation check: isolated 1–2 char alphabetic non-numeric tokens outside stopword/unit set.
      if (cleaned.length <= 2 && /^\p{L}+$/u.test(cleaned)) {
        if (!VALID_SHORT_TOKENS.has(cleaned.toLowerCase())) {
          fragmentTokens++;
        }
      } else if (cleaned.length >= 3 && /^\p{L}+$/u.test(cleaned)) {
        totalAlpha3Tokens++;
        if (isImplausibleAlphabeticToken(cleaned)) {
          oovGibberishTokens++;
        }
      }
    }
  }

  const nativeRatio = blockCount > 0 ? nativeCount / blockCount : 0;
  const structuredRatio = blockCount > 0 ? structuredBlockCount / blockCount : 0;

  const sortedConfs = [...confs].sort((a, b) => a - b);
  const ocrConfMean =
    confs.length > 0 ? confs.reduce((s, c) => s + c, 0) / confs.length : 0;
  const ocrConfP10 = confs.length > 0 ? percentileSorted(sortedConfs, 0.1) : 0;
  const confVar =
    confs.length > 0
      ? confs.reduce((s, c) => s + (c - ocrConfMean) ** 2, 0) / confs.length
      : 0;
  const ocrConfStd = Math.sqrt(confVar);

  const oovGibberishRatio = totalAlpha3Tokens > 0 ? oovGibberishTokens / totalAlpha3Tokens : 0;
  const unmappedGlyphRatio = totalChars > 0 ? unmappedChars / totalChars : 0;
  const fragmentationRatio = totalTokens > 0 ? fragmentTokens / totalTokens : 0;

  // Box overlap anomaly: fraction of positioned boxes sharing high IoU (> 0.35) with a non-identical peer.
  let overlappingBoxCount = 0;
  if (boxes.length >= 2) {
    const flagged = new Uint8Array(boxes.length);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const iou = iou2D(boxes[i], boxes[j]);
        if (iou > 0.35 && iou < 0.995) {
          flagged[i] = 1;
          flagged[j] = 1;
        }
      }
    }
    for (let i = 0; i < flagged.length; i++) overlappingBoxCount += flagged[i];
  }
  const boxOverlapAnomaly = boxes.length > 0 ? overlappingBoxCount / boxes.length : 0;

  // Optional raster pixel quality metrics.
  const rasterMetrics = options.raster ? estimateRasterQuality(options.raster) : undefined;
  const blurPenalty = rasterMetrics ? clamp01(1 - rasterMetrics.blurScore / 0.35) : 0;
  const contrastSkewPenalty = rasterMetrics
    ? clamp01(
        0.5 * clamp01(1 - rasterMetrics.contrastScore / 0.35) +
          0.35 * clamp01(Math.abs(rasterMetrics.skewDegrees) / 12) +
          0.15 * (rasterMetrics.inkDensity < 0.005 || rasterMetrics.inkDensity > 0.65 ? 1 : 0),
      )
    : 0;

  // Calibrated reference-free predicted CER logistic model (Blueprint Section 3.1):
  //   CER_hat = sigmoid(w0 + w1*oov + w2*unmapped + w3*frag + w4*(1-confP10) + w5*overlap + w6*blurPen + w7*csPen)
  const logitCer =
    -4.6 +
    5.4 * oovGibberishRatio +
    11.0 * unmappedGlyphRatio +
    2.6 * fragmentationRatio +
    3.8 * (1 - (blockCount > 0 ? ocrConfP10 : 0.5)) +
    2.0 * boxOverlapAnomaly +
    2.4 * blurPenalty +
    2.0 * contrastSkewPenalty;

  const estimatedCer = Number(clamp01(sigmoid(logitCer)).toFixed(4));

  const quality: PageQualityGrade =
    estimatedCer <= highMaxCer ? 'high' : estimatedCer <= medMaxCer ? 'medium' : 'degraded';

  // Determine 4-tier cascade tier and explicit auditable escalation reasons.
  const reasons: string[] = [];
  const fmt = options.sourceFormat?.toLowerCase().trim();
  const isStructuredFormat = fmt !== undefined && STRUCTURED_FORMATS.has(fmt);
  const hasOcrBlocks = blockCount > 0 && nativeRatio < 0.85;
  const isBlankPage = blockCount === 0 && (!rasterMetrics || rasterMetrics.inkDensity < 0.01);

  if (estimatedCer > medMaxCer) reasons.push('estimated_cer_above_threshold');
  if (hasOcrBlocks && ocrConfP10 < 0.55) reasons.push('low_ocr_p10_confidence');
  if (hasOcrBlocks && ocrConfMean < 0.72) reasons.push('low_ocr_mean_confidence');
  if (unmappedGlyphRatio >= 0.15) reasons.push('high_unmapped_glyph_ratio');
  if (oovGibberishRatio >= 0.25) reasons.push('high_oov_gibberish_ratio');
  if (fragmentationRatio >= 0.28) reasons.push('high_token_fragmentation');
  if (boxOverlapAnomaly >= 0.25) reasons.push('overlapping_text_boxes');
  if (rasterMetrics && rasterMetrics.blurScore < 0.2) reasons.push('excessive_raster_blur');
  if (rasterMetrics && rasterMetrics.contrastScore < 0.2) reasons.push('low_raster_contrast');
  if (rasterMetrics && Math.abs(rasterMetrics.skewDegrees) >= 5.0) reasons.push('severe_page_skew');
  if (blockCount === 0 && rasterMetrics && rasterMetrics.inkDensity >= 0.01) {
    reasons.push('empty_extraction_on_inked_page');
  } else if (isBlankPage) {
    reasons.push('blank_page');
  }

  let tier: CascadeTier;
  let escalationRecommended = false;

  const nativeNeedsOcr = blockCount > 0 && !hasOcrBlocks && unmappedGlyphRatio >= 0.15;
  const severeDegradation =
    (!nativeNeedsOcr && !isBlankPage && estimatedCer > medMaxCer) ||
    (hasOcrBlocks && (ocrConfP10 < 0.55 || ocrConfMean < 0.72)) ||
    (rasterMetrics !== undefined &&
      !isBlankPage &&
      (rasterMetrics.blurScore < 0.18 || Math.abs(rasterMetrics.skewDegrees) >= 5.0)) ||
    (blockCount === 0 && rasterMetrics !== undefined && rasterMetrics.inkDensity >= 0.01);

  if (severeDegradation) {
    tier = 'tier-3-fallback-escalation';
    escalationRecommended = true;
  } else if (hasOcrBlocks || nativeNeedsOcr || fmt === 'image' || fmt === 'scan') {
    tier = 'tier-2-ocr-visual';
    escalationRecommended =
      nativeNeedsOcr || (quality === 'medium' && (unmappedGlyphRatio >= 0.15 || oovGibberishRatio >= 0.18));
  } else if (
    (isStructuredFormat || (nativeRatio === 1 && structuredRatio >= 0.6)) &&
    unmappedGlyphRatio < 0.05
  ) {
    tier = 'tier-0-native-structured';
  } else {
    tier = 'tier-1-native-spatial';
  }

  const metrics: PageQualityMetrics = {
    blockCount,
    nativeRatio: Number(nativeRatio.toFixed(4)),
    ocrConfMean: Number(ocrConfMean.toFixed(4)),
    ocrConfP10: Number(ocrConfP10.toFixed(4)),
    ocrConfStd: Number(ocrConfStd.toFixed(4)),
    oovGibberishRatio: Number(oovGibberishRatio.toFixed(4)),
    unmappedGlyphRatio: Number(unmappedGlyphRatio.toFixed(4)),
    fragmentationRatio: Number(fragmentationRatio.toFixed(4)),
    boxOverlapAnomaly: Number(boxOverlapAnomaly.toFixed(4)),
    blurPenalty: Number(blurPenalty.toFixed(4)),
    contrastSkewPenalty: Number(contrastSkewPenalty.toFixed(4)),
    ...(rasterMetrics && {
      blurScore: rasterMetrics.blurScore,
      contrastScore: rasterMetrics.contrastScore,
      skewDegrees: rasterMetrics.skewDegrees,
      inkDensity: rasterMetrics.inkDensity,
    }),
  };

  const featureVector: PageQualityReport['featureVector'] = [
    metrics.nativeRatio,
    metrics.ocrConfMean,
    metrics.ocrConfP10,
    metrics.ocrConfStd,
    metrics.oovGibberishRatio,
    metrics.unmappedGlyphRatio,
    metrics.fragmentationRatio,
    metrics.boxOverlapAnomaly,
    metrics.blurPenalty,
    metrics.contrastSkewPenalty,
  ];

  return {
    sourceId,
    page,
    tier,
    quality,
    estimatedCer,
    metrics,
    featureVector,
    escalationRecommended,
    reasons,
  };
}

/**
 * Convenience alias returning the routed `CascadeTier` + quality report for a page.
 */
export function routeCascadeTier(
  blocks: readonly SpatialBlockLike[],
  options: PageQualityOptions = {},
): PageQualityReport {
  return assessPageQuality(blocks, options);
}

/**
 * Assess reference-free quality and 4-tier cascade routing across all pages of a document.
 */
export function assessDocumentCascade(
  blocks: readonly SpatialBlockLike[],
  options: Omit<PageQualityOptions, 'page' | 'raster'> & {
    rastersByPage?: ReadonlyMap<number, RasterImageLike>;
  } = {},
): DocumentCascadeReport {
  const sourceId = options.sourceId ?? 'source-1';
  const byPage = new Map<number, SpatialBlockLike[]>();

  for (const block of blocks) {
    const p = block.page ?? 1;
    let list = byPage.get(p);
    if (!list) {
      list = [];
      byPage.set(p, list);
    }
    list.push(block);
  }
  if (options.rastersByPage) {
    for (const p of options.rastersByPage.keys()) {
      if (!byPage.has(p)) byPage.set(p, []);
    }
  }

  const sortedPages = [...byPage.keys()].sort((a, b) => a - b);
  const reports = sortedPages.map((page) =>
    assessPageQuality(byPage.get(page) ?? [], {
      ...options,
      sourceId,
      page,
      raster: options.rastersByPage?.get(page),
    }),
  );

  const tierRank: Record<CascadeTier, number> = {
    'tier-0-native-structured': 0,
    'tier-1-native-spatial': 1,
    'tier-2-ocr-visual': 2,
    'tier-3-fallback-escalation': 3,
  };

  let dominantTier: CascadeTier = 'tier-1-native-spatial';
  let maxRank = -1;
  for (const r of reports) {
    if (tierRank[r.tier] > maxRank) {
      maxRank = tierRank[r.tier];
      dominantTier = r.tier;
    }
  }

  const meanEstimatedCer =
    reports.length > 0
      ? Number((reports.reduce((s, r) => s + r.estimatedCer, 0) / reports.length).toFixed(4))
      : 0;
  const maxEstimatedCer =
    reports.length > 0 ? Math.max(...reports.map((r) => r.estimatedCer)) : 0;
  const escalatedPages = reports.filter((r) => r.escalationRecommended).map((r) => r.page);

  const overallQuality: PageQualityGrade =
    reports.some((r) => r.quality === 'degraded')
      ? 'degraded'
      : reports.some((r) => r.quality === 'medium')
        ? 'medium'
        : 'high';

  return {
    sourceId,
    pages: reports,
    dominantTier,
    overallQuality,
    meanEstimatedCer,
    maxEstimatedCer,
    escalatedPages,
  };
}
