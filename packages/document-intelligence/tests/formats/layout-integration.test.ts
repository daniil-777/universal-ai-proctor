import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nativeLines, readingOrder, tableRows } from '../../src/formats/layout.ts';
import type { Box, SourceBlock } from '../../src/formats/types.ts';

const view = { width: 600, height: 800, convertToViewportPoint: (x: number, y: number) => [x, 800 - y] };

function pdfItem(str: string, x: number, y: number, width = Math.max(24, str.length * 6)) {
  return {
    str,
    transform: [12, 0, 0, 12, x, y],
    width,
    height: 12,
    dir: 'ltr',
    hasEOL: true,
  };
}

function placed(
  text: string,
  bbox: Box,
  extra: Partial<SourceBlock> = {},
): SourceBlock & { bbox: Box } {
  return {
    page: 1,
    kind: 'text',
    method: 'native',
    text,
    bbox,
    ...extra,
  };
}

describe('formats/layout — Layer 1 XY-Cut++ & Split-and-Merge table integration', () => {
  it('orders 3-column and 4-column pages with spanning banners via XY-Cut++', () => {
    const blocks = [
      placed('SECTION 1: CALIBRATION', [0.05, 0.05, 0.95, 0.09], { kind: 'heading' }),
      placed('C3 L1', [0.70, 0.14, 0.94, 0.17]),
      placed('C1 L2', [0.05, 0.21, 0.29, 0.24]),
      placed('C2 L1', [0.37, 0.14, 0.62, 0.17]),
      placed('C1 L1', [0.05, 0.14, 0.29, 0.17]),
      placed('C3 L2', [0.70, 0.21, 0.94, 0.24]),
      placed('C2 L2', [0.37, 0.21, 0.62, 0.24]),
      placed('SECTION 2: VERIFICATION', [0.05, 0.31, 0.95, 0.35], { kind: 'heading' }),
      placed('B1', [0.04, 0.40, 0.21, 0.43]),
      placed('B2', [0.27, 0.40, 0.44, 0.43]),
      placed('B3', [0.51, 0.40, 0.68, 0.43]),
      placed('B4', [0.75, 0.40, 0.93, 0.43]),
      placed('B1-2', [0.04, 0.47, 0.21, 0.50]),
      placed('B2-2', [0.27, 0.47, 0.44, 0.50]),
      placed('B3-2', [0.51, 0.47, 0.68, 0.50]),
      placed('B4-2', [0.75, 0.47, 0.93, 0.50]),
    ];

    const ordered = readingOrder(blocks);
    assert.deepEqual(
      ordered.map((b) => b.text),
      [
        'SECTION 1: CALIBRATION',
        'C1 L1', 'C1 L2', 'C2 L1', 'C2 L2', 'C3 L1', 'C3 L2',
        'SECTION 2: VERIFICATION',
        'B1', 'B1-2', 'B2', 'B2-2', 'B3', 'B3-2', 'B4', 'B4-2',
      ],
    );
  });

  it('supports cross-page running header/footer exclusion and preserves single-step figure-text guard', () => {
    const multiPage = [1, 2, 3].flatMap((page) => [
      placed('SOP-104 Sterilization Manual', [0.05, 0.02, 0.65, 0.05], { page }),
      placed(`P${page} Left 1`, [0.05, 0.16, 0.44, 0.19], { page }),
      placed(`P${page} Right 1`, [0.54, 0.16, 0.94, 0.19], { page }),
      placed(`P${page} Left 2`, [0.05, 0.24, 0.44, 0.27], { page }),
      placed(`P${page} Right 2`, [0.54, 0.24, 0.94, 0.27], { page }),
      placed(`Page ${page} of 3`, [0.40, 0.94, 0.60, 0.97], { page }),
    ]);

    const withoutRunning = readingOrder(multiPage, { excludeRunningFromOrdered: true });
    assert.equal(withoutRunning.length, 12);
    assert.deepEqual(
      withoutRunning.slice(0, 4).map((b) => b.text),
      ['P1 Left 1', 'P1 Left 2', 'P1 Right 1', 'P1 Right 2'],
    );

    // Single-step PDF+OCR mixed page with `role: 'figure-text'` preserves top-down order.
    const mixedPage = [
      placed('Step 1: Seat valve collar', [0.05, 0.12, 0.40, 0.16]),
      placed('VALVE INLET', [0.05, 0.22, 0.36, 0.26], { method: 'ocr', role: 'figure-text' }),
      placed('Align guide pin before tightening.', [0.48, 0.21, 0.92, 0.25]),
      placed('Torque screws to 2.0 Nm.', [0.48, 0.29, 0.92, 0.33]),
    ];
    const mixedOrdered = readingOrder(mixedPage);
    assert.equal(mixedOrdered[0].text, 'Step 1: Seat valve collar');
    assert.equal(mixedOrdered.length, 4);
  });

  it('recovers borderless non-procedural and nested colSpan/rowSpan tables via nativeLines/tableRows fallback', () => {
    // 4-column engineering BOM without procedural header keywords ("Part No | Component | Qty | Unit Cost").
    const bomItems = [
      pdfItem('Part No', 30, 700, 60),
      pdfItem('Component', 150, 700, 120),
      pdfItem('Qty', 360, 700, 40),
      pdfItem('Unit Cost', 450, 700, 70),
      pdfItem('PN-101', 30, 675, 60),
      pdfItem('Ceramic Valve', 150, 675, 120),
      pdfItem('2', 360, 675, 40),
      pdfItem('$45.00', 450, 675, 70),
      pdfItem('PN-102', 30, 650, 60),
      pdfItem('Silicone Seal', 150, 650, 120),
      pdfItem('10', 360, 650, 40),
      pdfItem('$3.50', 450, 650, 70),
    ];

    const bomBlocks = nativeLines(bomItems, view, 1);
    assert.equal(bomBlocks.length, 3);
    assert.ok(bomBlocks.every((b) => b.kind === 'table'));
    assert.deepEqual(
      bomBlocks.map((b) => b.cells),
      [
        ['Part No', 'Component', 'Qty', 'Unit Cost'],
        ['PN-101', 'Ceramic Valve', '2', '$45.00'],
        ['PN-102', 'Silicone Seal', '10', '$3.50'],
      ],
    );

    // Nested colSpan super-header + wrapped multi-line description cell.
    const nestedBlocks = tableRows([
      placed('Parameter', [0.05, 0.10, 0.26, 0.13]),
      placed('Tolerance', [0.32, 0.10, 0.92, 0.13]),
      placed('Min', [0.32, 0.145, 0.46, 0.175]),
      placed('Target', [0.54, 0.145, 0.68, 0.175]),
      placed('Max', [0.76, 0.145, 0.92, 0.175]),
      placed('Chamber Sterilization', [0.05, 0.195, 0.26, 0.220]),
      placed('118 °C', [0.32, 0.195, 0.46, 0.220]),
      placed('121 °C', [0.54, 0.195, 0.68, 0.220]),
      placed('124 °C', [0.76, 0.195, 0.92, 0.220]),
      placed('temperature cycle', [0.05, 0.228, 0.25, 0.253]),
      placed('Line Pressure', [0.05, 0.280, 0.26, 0.305]),
      placed('2.0 bar', [0.32, 0.280, 0.46, 0.305]),
      placed('2.5 bar', [0.54, 0.280, 0.68, 0.305]),
      placed('3.0 bar', [0.76, 0.280, 0.92, 0.305]),
    ]);

    assert.equal(nestedBlocks.length, 3);
    assert.deepEqual(nestedBlocks[0].cells, [
      'Parameter',
      'Tolerance > Min',
      'Tolerance > Target',
      'Tolerance > Max',
    ]);
    assert.deepEqual(nestedBlocks[1].cells, [
      'Chamber Sterilization temperature cycle',
      '118 °C',
      '121 °C',
      '124 °C',
    ]);
    assert.deepEqual(nestedBlocks[2].cells, ['Line Pressure', '2.0 bar', '2.5 bar', '3.0 bar']);
  });

  it('refuses to convert colon-delimited KV forms or 2-column flowing prose into tables', () => {
    const kvForm = tableRows([
      placed('Operator:', [0.05, 0.12, 0.20, 0.145]),
      placed('M. Weber', [0.24, 0.12, 0.45, 0.145]),
      placed('Batch ID:', [0.05, 0.16, 0.20, 0.185]),
      placed('BT-402', [0.24, 0.16, 0.45, 0.185]),
      placed('Date:', [0.05, 0.20, 0.20, 0.225]),
      placed('2026-11-30', [0.24, 0.20, 0.45, 0.225]),
      placed('Duration:', [0.05, 0.24, 0.20, 0.265]),
      placed('45 min', [0.24, 0.24, 0.45, 0.265]),
    ]);
    assert.ok(kvForm.every((b) => b.kind !== 'table'));
    assert.equal(kvForm.length, 8);
  });
});
