import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  area,
  aspectRatio,
  cx,
  cy,
  detectRunningHeadersFooters,
  extractSpatialBlockFeatures,
  fromBox1000,
  height,
  iou2D,
  iouX,
  iouY,
  medianHeight,
  medianWidth,
  orderBlocksXyCutPlus,
  toBox1000,
  width,
  type SpatialBlockLike,
} from '../../src/layout/index.ts';

function blk(
  id: string,
  text: string,
  bbox: [number, number, number, number],
  extra: Partial<SpatialBlockLike> = {},
): SpatialBlockLike {
  return { id, page: 1, kind: 'text', method: 'native', text, bbox, ...extra };
}

describe('coords — Box1000 quantization, geometric metrics & LayoutLMv3 features', () => {
  it('quantizes and round-trips normalized boxes with clamping and exact metrics', () => {
    const b = toBox1000([0.1, 0.2, 0.5, 0.4]);
    assert.deepEqual(b, [100, 200, 500, 400]);
    assert.deepEqual(fromBox1000(b), [0.1, 0.2, 0.5, 0.4]);
    assert.equal(width(b), 400);
    assert.equal(height(b), 200);
    assert.equal(cx(b), 300);
    assert.equal(cy(b), 300);
    assert.equal(area(b), 80_000);
    assert.equal(aspectRatio(b), 2);

    // Clamps out-of-range coordinates and swaps inverted corners.
    assert.deepEqual(toBox1000([1.4, -0.2, 0.3, 0.8]), [300, 0, 1000, 800]);

    const c = toBox1000([0.3, 0.3, 0.7, 0.5]);
    assert.equal(Number(iouX(b, c).toFixed(4)), Number((200 / 600).toFixed(4)));
    assert.equal(Number(iouY(b, c).toFixed(4)), Number((100 / 300).toFixed(4)));
    // Intersection = 200 * 100 = 20_000; Union = 80_000 + 80_000 - 20_000 = 140_000
    assert.equal(Number(iou2D(b, c).toFixed(4)), Number((20_000 / 140_000).toFixed(4)));

    assert.equal(medianHeight([b, c, [0, 0, 100, 50]]), 200);
    assert.equal(medianWidth([b, c, [0, 0, 100, 50]]), 400);
  });

  it('extracts 24-dim LayoutLMv3 spatial features isolated per page', () => {
    const blocks: SpatialBlockLike[] = [
      blk('p1-h', 'Protocol Title', [0.25, 0.04, 0.75, 0.09], { page: 1 }),
      blk('p1-l', 'Batch ID:', [0.05, 0.14, 0.22, 0.17], { page: 1 }),
      blk('p1-v', 'LOT-402', [0.26, 0.14, 0.44, 0.17], { page: 1 }),
      blk('p2-a', 'Page 2 line', [0.08, 0.90, 0.35, 0.94], { page: 2 }),
    ];

    const feats = extractSpatialBlockFeatures(blocks);
    assert.equal(feats.length, 4);
    for (const f of feats) {
      assert.equal(f.vector.length, 24);
      assert.ok(f.vector.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
    }

    assert.equal(feats[0].isTopZone, true);
    assert.equal(feats[0].isCentered, true);
    assert.equal(feats[1].endsWithColon, true);
    assert.equal(feats[1].isLeftMarginAligned, true);
    assert.equal(feats[1].sameRowPeers, 1);
    assert.equal(feats[2].isNumericOrCode, true);
    assert.equal(feats[3].isBottomZone, true);
    assert.equal(feats[3].page, 2);
  });
});

describe('xycut — XY-Cut++ recursive reading order & cross-page running masks', () => {
  it('recovers exact left-to-right column order on a 3-column layout', () => {
    const scrambled: SpatialBlockLike[] = [
      blk('c3-1', 'Col 3 line 1', [0.70, 0.10, 0.95, 0.14]),
      blk('c1-2', 'Col 1 line 2', [0.05, 0.18, 0.30, 0.22]),
      blk('c2-1', 'Col 2 line 1', [0.37, 0.10, 0.63, 0.14]),
      blk('c1-1', 'Col 1 line 1', [0.05, 0.10, 0.30, 0.14]),
      blk('c3-2', 'Col 3 line 2', [0.70, 0.18, 0.95, 0.22]),
      blk('c2-2', 'Col 2 line 2', [0.37, 0.18, 0.63, 0.22]),
      blk('c1-3', 'Col 1 line 3', [0.05, 0.26, 0.30, 0.30]),
      blk('c2-3', 'Col 2 line 3', [0.37, 0.26, 0.63, 0.30]),
      blk('c3-3', 'Col 3 line 3', [0.70, 0.26, 0.95, 0.30]),
    ];

    const res = orderBlocksXyCutPlus(scrambled);
    assert.deepEqual(
      res.ordered.map((b) => b.id),
      ['c1-1', 'c1-2', 'c1-3', 'c2-1', 'c2-2', 'c2-3', 'c3-1', 'c3-2', 'c3-3'],
    );
    assert.equal(res.columnCount, 3);
    assert.ok(res.layoutComplexityScore > 0.2);
    assert.ok(res.regions.length >= 3);
  });

  it('recovers exact column order on a 4-column layout', () => {
    const blocks: SpatialBlockLike[] = [];
    const cols: [number, number][] = [
      [0.03, 0.22],
      [0.27, 0.46],
      [0.52, 0.71],
      [0.76, 0.96],
    ];
    // Insert interleaved row-major order to ensure XY-Cut++ reorders column-major.
    for (let row = 0; row < 3; row++) {
      const y0 = 0.10 + row * 0.08;
      const y1 = y0 + 0.03;
      for (let col = 0; col < 4; col++) {
        blocks.push(blk(`c${col + 1}-r${row + 1}`, `C${col + 1} R${row + 1}`, [cols[col][0], y0, cols[col][1], y1]));
      }
    }

    const res = orderBlocksXyCutPlus(blocks);
    assert.equal(res.columnCount, 4);
    assert.deepEqual(
      res.ordered.map((b) => b.id),
      [
        'c1-r1', 'c1-r2', 'c1-r3',
        'c2-r1', 'c2-r2', 'c2-r3',
        'c3-r1', 'c3-r2', 'c3-r3',
        'c4-r1', 'c4-r2', 'c4-r3',
      ],
    );
  });

  it('handles full-width banners above and between 2-column sections without scrambling', () => {
    const blocks: SpatialBlockLike[] = [
      blk('banner-top', 'SECTION 1: PREPARATION', [0.05, 0.05, 0.95, 0.10], { kind: 'heading' }),
      blk('s1-l1', 'S1 Left 1', [0.05, 0.14, 0.45, 0.18]),
      blk('s1-r1', 'S1 Right 1', [0.53, 0.14, 0.95, 0.18]),
      blk('s1-l2', 'S1 Left 2', [0.05, 0.22, 0.45, 0.26]),
      blk('s1-r2', 'S1 Right 2', [0.53, 0.22, 0.95, 0.26]),
      blk('banner-mid', 'SECTION 2: VERIFICATION', [0.05, 0.34, 0.95, 0.39], { kind: 'heading' }),
      blk('s2-l1', 'S2 Left 1', [0.05, 0.44, 0.45, 0.48]),
      blk('s2-r1', 'S2 Right 1', [0.53, 0.44, 0.95, 0.48]),
      blk('s2-l2', 'S2 Left 2', [0.05, 0.52, 0.45, 0.56]),
      blk('s2-r2', 'S2 Right 2', [0.53, 0.52, 0.95, 0.56]),
    ];

    const res = orderBlocksXyCutPlus(blocks);
    assert.equal(res.columnCount, 2);
    assert.deepEqual(
      res.ordered.map((b) => b.id),
      [
        'banner-top',
        's1-l1', 's1-l2', 's1-r1', 's1-r2',
        'banner-mid',
        's2-l1', 's2-l2', 's2-r1', 's2-r2',
      ],
    );
    assert.equal(res.regions.filter((r) => r.kind === 'banner').length, 2);
  });

  it('detects and masks repeating running headers and footers across multi-page documents', () => {
    const pages: SpatialBlockLike[][] = [1, 2, 3].map((p) => [
      blk(`p${p}-hdr`, `SOP-104 Sterilization Manual`, [0.05, 0.02, 0.65, 0.05], { page: p }),
      blk(`p${p}-l1`, `Page ${p} Left 1`, [0.05, 0.16, 0.44, 0.20], { page: p }),
      blk(`p${p}-r1`, `Page ${p} Right 1`, [0.54, 0.16, 0.94, 0.20], { page: p }),
      blk(`p${p}-l2`, `Page ${p} Left 2`, [0.05, 0.24, 0.44, 0.28], { page: p }),
      blk(`p${p}-r2`, `Page ${p} Right 2`, [0.54, 0.24, 0.94, 0.28], { page: p }),
      blk(`p${p}-ftr`, `Confidential - Page ${p} of 3`, [0.30, 0.94, 0.70, 0.97], { page: p }),
    ]);

    const detected = detectRunningHeadersFooters(pages);
    assert.equal(detected.pageCount, 3);
    assert.equal(detected.headerBlockIds.size, 3);
    assert.equal(detected.footerBlockIds.size, 3);

    const flat = pages.flat();
    const res = orderBlocksXyCutPlus(flat);
    assert.equal(res.maskedHeaders.length, 3);
    assert.equal(res.maskedFooters.length, 3);
    assert.equal(res.ordered.length, flat.length);
    // Page 1 order: header -> Left 1, Left 2, Right 1, Right 2 -> footer.
    assert.deepEqual(
      res.ordered.slice(0, 6).map((b) => b.id),
      ['p1-hdr', 'p1-l1', 'p1-l2', 'p1-r1', 'p1-r2', 'p1-ftr'],
    );
    assert.deepEqual(
      res.bodyOrdered.slice(0, 4).map((b) => b.id),
      ['p1-l1', 'p1-l2', 'p1-r1', 'p1-r2'],
    );
  });

  it('orders L-shaped text wrapping around a figure and a nested sidebar cleanly', () => {
    // Top-left figure + top-right wrapped prose lines + bottom full-width continuation.
    const lShapeBlocks: SpatialBlockLike[] = [
      blk('fig-1', 'Figure 1: Valve assembly', [0.05, 0.10, 0.40, 0.34], { kind: 'caption' }),
      blk('wrap-1', 'Align the upper collar directly above the inlet.', [0.46, 0.10, 0.95, 0.14]),
      blk('wrap-2', 'Tighten both retaining bolts to 2.0 Nm torque.', [0.46, 0.18, 0.95, 0.22]),
      blk('wrap-3', 'Inspect the sealing ring for uniform compression.', [0.46, 0.26, 0.95, 0.30]),
      blk('full-1', 'Once the collar is seated, open the secondary purge line completely and wait 30 s.', [0.05, 0.42, 0.95, 0.46]),
      blk('full-2', 'Record final pressure gauge reading on the batch calibration log sheet.', [0.05, 0.50, 0.95, 0.54]),
    ];

    const res = orderBlocksXyCutPlus(lShapeBlocks);
    assert.deepEqual(
      res.ordered.map((b) => b.id),
      ['fig-1', 'wrap-1', 'wrap-2', 'wrap-3', 'full-1', 'full-2'],
    );

    // Nested sub-columns on left (with sub-banner) + full-height right sidebar.
    const sidebarBlocks: SpatialBlockLike[] = [
      blk('sub-hdr', 'Calibration Overview', [0.05, 0.08, 0.62, 0.12], { kind: 'heading' }),
      blk('sub-l1', 'Sub Col 1 Line 1', [0.05, 0.16, 0.31, 0.20]),
      blk('sub-r1', 'Sub Col 2 Line 1', [0.36, 0.16, 0.62, 0.20]),
      blk('sub-l2', 'Sub Col 1 Line 2', [0.05, 0.24, 0.31, 0.28]),
      blk('sub-r2', 'Sub Col 2 Line 2', [0.36, 0.24, 0.62, 0.28]),
      blk('side-1', 'Sidebar Safety Note 1', [0.70, 0.08, 0.95, 0.16]),
      blk('side-2', 'Sidebar Safety Note 2', [0.70, 0.22, 0.95, 0.30]),
    ];

    const sideRes = orderBlocksXyCutPlus(sidebarBlocks);
    assert.deepEqual(
      sideRes.ordered.map((b) => b.id),
      ['sub-hdr', 'sub-l1', 'sub-l2', 'sub-r1', 'sub-r2', 'side-1', 'side-2'],
    );
    assert.equal(sideRes.columnCount, 3);
  });

  it('preserves numbered-heading + side-by-side photo guard without aborting unrelated regions', () => {
    const blocks: SpatialBlockLike[] = [
      // Unrelated 2-column intro ABOVE Step 1 (must still run full 2-column XY-Cut++!).
      blk('intro-l1', 'Intro Col 1 Line 1', [0.05, 0.05, 0.44, 0.08]),
      blk('intro-r1', 'Intro Col 2 Line 1', [0.54, 0.05, 0.94, 0.08]),
      blk('intro-l2', 'Intro Col 1 Line 2', [0.05, 0.10, 0.44, 0.13]),
      blk('intro-r2', 'Intro Col 2 Line 2', [0.54, 0.10, 0.94, 0.13]),

      // Sequential numbered headings with photo on left and instructions on right.
      blk('step-1', 'Step 1: Prepare sterile tray', [0.05, 0.20, 0.38, 0.24]),
      blk('s1-fig', 'Fig 1: Tray layout', [0.05, 0.27, 0.40, 0.38], { kind: 'caption' }),
      blk('s1-i1', 'Place forceps on left pad.', [0.48, 0.26, 0.94, 0.30]),
      blk('s1-i2', 'Verify sterility indicator is green.', [0.48, 0.33, 0.94, 0.37]),

      blk('step-2', 'Step 2: Connect sensor cable', [0.05, 0.45, 0.38, 0.49]),
      blk('s2-fig', 'Fig 2: Sensor port', [0.05, 0.52, 0.40, 0.63], { kind: 'caption' }),
      blk('s2-i1', 'Insert connector until it clicks.', [0.48, 0.51, 0.94, 0.55]),
      blk('s2-i2', 'Confirm blue LED illuminates.', [0.48, 0.58, 0.94, 0.62]),
    ];

    const res = orderBlocksXyCutPlus(blocks);
    const ids = res.ordered.map((b) => b.id);

    // Unrelated 2-column intro above Step 1 is ordered column-first!
    assert.deepEqual(ids.slice(0, 4), ['intro-l1', 'intro-l2', 'intro-r1', 'intro-r2']);

    // Step 1 + all its side-by-side blocks strictly precede Step 2 + its blocks.
    const idxStep1 = ids.indexOf('step-1');
    const idxS1I2 = ids.indexOf('s1-i2');
    const idxStep2 = ids.indexOf('step-2');
    const idxS2I2 = ids.indexOf('s2-i2');
    assert.ok(idxStep1 < idxS1I2, 'Step 1 precedes its instructions');
    assert.ok(idxS1I2 < idxStep2, 'Step 1 instructions complete before Step 2 begins');
    assert.ok(idxStep2 < idxS2I2, 'Step 2 precedes its instructions');
  });

  it('maintains lossless deterministic ordering with overlapping L-shape banners and boundary-touching blocks', () => {
    const blocks: SpatialBlockLike[] = [
      blk('b-top', 'MAIN PROTOCOL HEADER', [0.05, 0.05, 0.95, 0.09], { kind: 'heading' }),
      // Thin footnote-like tag touching exact bottom of b-top (y0=0.088..0.092 -> cy=0.090 === b-top.y1)
      blk('edge-tag', 'Rev 4', [0.05, 0.088, 0.16, 0.092]),
      blk('c1-1', 'Col 1 Line 1', [0.05, 0.14, 0.44, 0.18]),
      blk('c2-1', 'Col 2 Line 1', [0.54, 0.14, 0.94, 0.18]),
      blk('c1-2', 'Col 1 Line 2', [0.05, 0.22, 0.44, 0.26]),
      blk('c2-2', 'Col 2 Line 2', [0.54, 0.22, 0.94, 0.26]),
      // Overlapping cross-layout banner bridging both columns while slightly overlapping c1-2/c2-2
      blk('b-mid', 'INTERMEDIATE SAFETY NOTICE SPANNING COLUMNS', [0.05, 0.255, 0.95, 0.30], { kind: 'heading' }),
      blk('c1-3', 'Col 1 Line 3', [0.05, 0.34, 0.44, 0.38]),
      blk('c2-3', 'Col 2 Line 3', [0.54, 0.34, 0.94, 0.38]),
      blk('c1-4', 'Col 1 Line 4', [0.05, 0.42, 0.44, 0.46]),
      blk('c2-4', 'Col 2 Line 4', [0.54, 0.42, 0.94, 0.46]),
    ];

    const run1 = orderBlocksXyCutPlus(blocks);
    const run2 = orderBlocksXyCutPlus(blocks);

    // Lossless permutation: zero dropped or duplicated blocks.
    assert.equal(run1.ordered.length, blocks.length);
    assert.deepEqual(
      [...run1.ordered.map((b) => b.id)].sort(),
      [...blocks.map((b) => b.id)].sort(),
    );
    // Strict determinism across repeated runs.
    assert.deepEqual(
      run1.ordered.map((b) => b.id),
      run2.ordered.map((b) => b.id),
    );
    // Top banner precedes columns; overlapping mid banner is reinserted before c1-3/c2-3.
    const ids = run1.ordered.map((b) => b.id);
    assert.equal(ids[0], 'b-top');
    assert.ok(ids.includes('edge-tag'), 'boundary-touching block must never be dropped');
    assert.ok(ids.indexOf('b-mid') < ids.indexOf('c1-3'));
  });
});
