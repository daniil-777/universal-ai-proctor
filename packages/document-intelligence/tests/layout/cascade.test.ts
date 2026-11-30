import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessDocumentCascade,
  assessPageQuality,
  estimateRasterQuality,
  routeCascadeTier,
  type RasterImageLike,
} from '../../src/pipeline/cascade.ts';
import type { SpatialBlockLike } from '../../src/layout/coords.ts';

/** Build a synthetic grayscale raster with horizontal dark text-like bars optionally rotated by `skewDeg`. */
function makeSyntheticTextRaster(
  width: number,
  height: number,
  opts: { skewDeg?: number; blur?: boolean; lowContrast?: boolean } = {},
): RasterImageLike {
  const data = new Uint8Array(width * height);
  const bg = opts.lowContrast ? 160 : 248;
  const fg = opts.lowContrast ? 132 : 18;
  data.fill(bg);

  const rad = ((opts.skewDeg ?? 0) * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cx = width / 2;
  const cy = height / 2;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Unrotate pixel into page frame to draw crisp horizontal text lines.
      const rx = (x - cx) * cosA + (y - cy) * sinA + cx;
      const ry = -(x - cx) * sinA + (y - cy) * cosA + cy;
      if (rx >= width * 0.1 && rx <= width * 0.9 && ry >= height * 0.1 && ry <= height * 0.9) {
        const linePhase = ((ry % 16) + 16) % 16;
        const wordPhase = ((rx % 22) + 22) % 22;
        if (linePhase < 4 && wordPhase < 16) {
          data[y * width + x] = fg;
        }
      }
    }
  }

  if (opts.blur) {
    // Apply 3 passes of 3x3 box blur to simulate severe defocus.
    let buf = new Uint8Array(data);
    for (let pass = 0; pass < 4; pass++) {
      const next = new Uint8Array(buf.length);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let sum = 0;
          let count = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                sum += buf[ny * width + nx];
                count++;
              }
            }
          }
          next[y * width + x] = Math.round(sum / count);
        }
      }
      buf = next;
    }
    return { width, height, data: buf };
  }

  return { width, height, data };
}

describe('pipeline/cascade — 4-tier cascade router, 10-feature quality & raster helpers', () => {
  it('routes structured native sources to tier-0 and clean native PDF pages to tier-1', () => {
    const structuredBlocks: SpatialBlockLike[] = [
      { id: 'b1', page: 1, kind: 'table', method: 'native', text: 'Step\tAction\tCheck', cells: ['Step', 'Action', 'Check'] },
      { id: 'b2', page: 1, kind: 'table', method: 'native', text: '1\tCalibrate sensor\tGreen LED', cells: ['1', 'Calibrate sensor', 'Green LED'] },
    ];
    const t0 = routeCascadeTier(structuredBlocks, { sourceFormat: 'csv' });
    assert.equal(t0.tier, 'tier-0-native-structured');
    assert.equal(t0.quality, 'high');
    assert.equal(t0.escalationRecommended, false);
    assert.equal(t0.featureVector.length, 10);
    assert.ok(t0.estimatedCer <= 0.06);

    const nativeSpatial: SpatialBlockLike[] = [
      { id: 'n1', page: 1, kind: 'heading', method: 'native', text: 'Calibration Protocol', bbox: [0.05, 0.06, 0.55, 0.10] },
      { id: 'n2', page: 1, kind: 'text', method: 'native', text: 'Verify pressure gauge reads zero before connecting inlet valve.', bbox: [0.05, 0.14, 0.90, 0.18] },
    ];
    const t1 = assessPageQuality(nativeSpatial, { sourceFormat: 'pdf' });
    assert.equal(t1.tier, 'tier-1-native-spatial');
    assert.equal(t1.quality, 'high');
    assert.equal(t1.escalationRecommended, false);
  });

  it('routes clean OCR and unmapped-glyph PDF pages to tier-2-ocr-visual', () => {
    const cleanOcr: SpatialBlockLike[] = [
      { id: 'o1', page: 1, kind: 'text', method: 'ocr', confidence: 0.91, text: 'Tighten valve retaining collar to 2.0 Nm torque.', bbox: [0.05, 0.10, 0.85, 0.14] },
      { id: 'o2', page: 1, kind: 'text', method: 'ocr', confidence: 0.88, text: 'Confirm optical indicator displays steady green status.', bbox: [0.05, 0.18, 0.85, 0.22] },
    ];
    const rOcr = assessPageQuality(cleanOcr);
    assert.equal(rOcr.tier, 'tier-2-ocr-visual');
    assert.equal(rOcr.quality, 'high');
    assert.equal(rOcr.escalationRecommended, false);

    // Native PDF with broken ToUnicode cmap (high replacement/PUA ratio >= 0.15)
    const brokenFontPdf: SpatialBlockLike[] = [
      { id: 'u1', page: 1, kind: 'text', method: 'native', text: 'Calibrate \uFFFD\uFFFD\uFFFD\uFFFD sensor \uE001\uE002\uE003\uE004', bbox: [0.05, 0.10, 0.80, 0.14] },
    ];
    const rBroken = assessPageQuality(brokenFontPdf, { sourceFormat: 'pdf' });
    assert.ok(rBroken.metrics.unmappedGlyphRatio >= 0.15);
    assert.equal(rBroken.tier, 'tier-2-ocr-visual');
    assert.ok(rBroken.reasons.includes('high_unmapped_glyph_ratio'));
  });

  it('escalates severely degraded OCR pages to tier-3-fallback-escalation with reason codes', () => {
    const degraded: SpatialBlockLike[] = [
      { id: 'd1', page: 1, kind: 'text', method: 'ocr', confidence: 0.38, text: 'qxzwv fjklt bbbxx k q z x \uFFFD\uFFFD', bbox: [0.10, 0.10, 0.50, 0.20] },
      { id: 'd2', page: 1, kind: 'text', method: 'ocr', confidence: 0.41, text: 'zvxqw mnpqr tEsTiNg q x v', bbox: [0.12, 0.12, 0.52, 0.22] },
    ];

    const rep = assessPageQuality(degraded);
    assert.equal(rep.tier, 'tier-3-fallback-escalation');
    assert.equal(rep.quality, 'degraded');
    assert.equal(rep.escalationRecommended, true);
    assert.ok(rep.estimatedCer > 0.18);
    assert.ok(rep.metrics.oovGibberishRatio > 0.3);
    assert.ok(rep.metrics.boxOverlapAnomaly > 0.5);
    assert.ok(rep.reasons.includes('estimated_cer_above_threshold'));
    assert.ok(rep.reasons.includes('low_ocr_p10_confidence'));
  });

  it('estimates raster sharpness, contrast, ink density, and skew angle accurately', () => {
    const crisp = estimateRasterQuality(makeSyntheticTextRaster(180, 180));
    const blurredLowContrast = estimateRasterQuality(
      makeSyntheticTextRaster(180, 180, { blur: true, lowContrast: true }),
    );
    const skewed = estimateRasterQuality(makeSyntheticTextRaster(200, 200, { skewDeg: 6 }));

    assert.ok(crisp.blurScore > blurredLowContrast.blurScore + 0.3, `crisp=${crisp.blurScore} vs blur=${blurredLowContrast.blurScore}`);
    assert.ok(crisp.contrastScore > blurredLowContrast.contrastScore + 0.5);
    assert.ok(Math.abs(crisp.skewDegrees) <= 1.5, `crisp skew=${crisp.skewDegrees}`);
    assert.ok(skewed.skewDegrees >= 4.0 && skewed.skewDegrees <= 8.5, `detected skew=${skewed.skewDegrees}`);

    // Feeding severely blurred raster triggers escalation in assessDocumentCascade
    const docReport = assessDocumentCascade(
      [
        { id: 'p1', page: 1, kind: 'text', method: 'native', text: 'Clean page one instructions.', bbox: [0.05, 0.10, 0.85, 0.14] },
        { id: 'p2', page: 2, kind: 'text', method: 'ocr', confidence: 0.65, text: 'Blurry scan page two.', bbox: [0.05, 0.10, 0.85, 0.14] },
      ],
      {
        sourceId: 'doc-cascade-test',
        rastersByPage: new Map([
          [1, makeSyntheticTextRaster(160, 160)],
          [2, makeSyntheticTextRaster(160, 160, { blur: true, lowContrast: true })],
        ]),
      },
    );

    assert.equal(docReport.pages.length, 2);
    assert.equal(docReport.pages[0].quality, 'high');
    assert.equal(docReport.pages[1].tier, 'tier-3-fallback-escalation');
    assert.deepEqual(docReport.escalatedPages, [2]);
    assert.equal(docReport.dominantTier, 'tier-3-fallback-escalation');
  });

  it('handles browser RGBA ImageData, blank vs empty-inked scans, and severe skew Tier 3 escalation', () => {
    // Convert grayscale synthetic raster to browser ImageData-compatible RGBA Uint8ClampedArray.
    const gray = makeSyntheticTextRaster(160, 160);
    const rgba = new Uint8ClampedArray(gray.width * gray.height * 4);
    for (let i = 0; i < gray.data.length; i++) {
      const v = gray.data[i];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    const qGray = estimateRasterQuality(gray);
    const qRgba = estimateRasterQuality({ width: gray.width, height: gray.height, data: rgba });
    assert.equal(qRgba.blurScore, qGray.blurScore);
    assert.equal(qRgba.contrastScore, qGray.contrastScore);
    assert.equal(qRgba.inkDensity, qGray.inkDensity);

    // Blank page (zero blocks, uniform white raster) must NOT emit spurious low-OCR flags.
    const blankData = new Uint8Array(120 * 120).fill(250);
    const blankReport = assessPageQuality([], {
      raster: { width: 120, height: 120, data: blankData },
    });
    assert.equal(blankReport.escalationRecommended, false);
    assert.ok(blankReport.reasons.includes('blank_page'));
    assert.ok(!blankReport.reasons.includes('low_ocr_p10_confidence'));

    // Empty extraction on an inked scan page MUST escalate to Tier 3.
    const inkedEmptyReport = assessPageQuality([], { raster: gray });
    assert.equal(inkedEmptyReport.tier, 'tier-3-fallback-escalation');
    assert.equal(inkedEmptyReport.escalationRecommended, true);
    assert.ok(inkedEmptyReport.reasons.includes('empty_extraction_on_inked_page'));

    // Severely skewed scan (>= 5 deg) MUST escalate to Tier 3 with severe_page_skew reason.
    const skewedRaster = makeSyntheticTextRaster(200, 200, { skewDeg: 7 });
    const skewedReport = assessPageQuality(
      [{ id: 's1', page: 1, kind: 'text', method: 'ocr', confidence: 0.82, text: 'Calibrate thermal chamber sensor before cycle.', bbox: [0.05, 0.10, 0.85, 0.14] }],
      { raster: skewedRaster },
    );
    assert.equal(skewedReport.tier, 'tier-3-fallback-escalation');
    assert.equal(skewedReport.escalationRecommended, true);
    assert.ok(skewedReport.reasons.includes('severe_page_skew'));
  });
});
