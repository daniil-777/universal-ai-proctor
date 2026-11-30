import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCellValue,
  parseLocaleNumber,
  recoverTables,
  validateTableArithmetic,
  type SpatialBlockLike,
} from '../../src/layout/index.ts';

function cell(
  id: string,
  text: string,
  bbox: [number, number, number, number],
  page = 1,
  extra: Partial<SpatialBlockLike> = {},
): SpatialBlockLike {
  return { id, page, kind: 'text', method: 'native', text, bbox, ...extra };
}

describe('tables — locale-aware parser, split-and-merge recovery, stitching & arithmetic', () => {
  it('parses US/EU/Swiss numbers, currencies, percentages, ranges, and compound durations', () => {
    assert.equal(parseLocaleNumber('1,234.56'), 1234.56);
    assert.equal(parseLocaleNumber('1.234,56'), 1234.56);
    assert.equal(parseLocaleNumber("1'234.50"), 1234.5);
    assert.equal(parseLocaleNumber('(125.50)'), -125.5);

    const eur = parseCellValue('1.234,50 €');
    assert.equal(eur.dataType, 'currency');
    assert.equal(eur.numericValue, 1234.5);
    assert.equal(eur.currency, '€');

    const pct = parseCellValue('45,5%');
    assert.equal(pct.dataType, 'percent');
    assert.equal(pct.numericValue, 45.5);

    const tol = parseCellValue('180 ± 5 °C');
    assert.equal(tol.dataType, 'range');
    assert.equal(tol.rangeMin, 175);
    assert.equal(tol.rangeMax, 185);
    assert.equal(tol.unit, '°C');

    const dur = parseCellValue('2 min 30 s');
    assert.equal(dur.dataType, 'duration');
    assert.equal(dur.canonicalValue, 150);
    assert.equal(dur.canonicalUnit, 's');
  });

  it('recovers a borderless 4-column engineering/financial spec table without procedural headers', () => {
    const rows: [string, string, string, string][] = [
      ['Part No', 'Component', 'Qty', 'Unit Cost'],
      ['PN-101', 'Ceramic Valve', '2', '$45.00'],
      ['PN-102', 'Silicone Seal', '10', '$3.50'],
      ['PN-103', 'Titanium Pin', '4', '$12.25'],
    ];
    const cols: [number, number][] = [
      [0.05, 0.20],
      [0.25, 0.55],
      [0.60, 0.70],
      [0.76, 0.94],
    ];
    const blocks: SpatialBlockLike[] = [];
    rows.forEach((r, ri) => {
      const y0 = 0.15 + ri * 0.045;
      r.forEach((txt, ci) => {
        blocks.push(cell(`r${ri}-c${ci}`, txt, [cols[ci][0], y0, cols[ci][1], y0 + 0.025]));
      });
    });

    const tables = recoverTables(blocks);
    assert.equal(tables.length, 1);
    const t = tables[0];
    assert.equal(t.origin, 'visual-split-merge');
    assert.equal(t.colCount, 4);
    assert.equal(t.rowCount, 4);
    assert.equal(t.headerRowCount, 1);
    assert.deepEqual(t.headers, ['Part No', 'Component', 'Qty', 'Unit Cost']);
    assert.equal(t.issues.length, 0);
  });

  it('recovers merged colSpan super-headers and wrapped multi-line cells preserving all blockIds', () => {
    const blocks: SpatialBlockLike[] = [
      // Row 0: colSpan super-header "Tolerance" spanning columns 1..3
      cell('h0-0', 'Parameter', [0.05, 0.10, 0.26, 0.13]),
      cell('h0-span', 'Tolerance', [0.32, 0.10, 0.92, 0.13]),
      // Row 1: sub-headers under Tolerance
      cell('h1-1', 'Min', [0.32, 0.145, 0.46, 0.175]),
      cell('h1-2', 'Target', [0.54, 0.145, 0.68, 0.175]),
      cell('h1-3', 'Max', [0.76, 0.145, 0.92, 0.175]),
      // Row 2: data row with wrapped multi-line description in col 0
      cell('d1-0a', 'Chamber Sterilization', [0.05, 0.195, 0.26, 0.220]),
      cell('d1-1', '118 °C', [0.32, 0.195, 0.46, 0.220]),
      cell('d1-2', '121 °C', [0.54, 0.195, 0.68, 0.220]),
      cell('d1-3', '124 °C', [0.76, 0.195, 0.92, 0.220]),
      // Wrapped continuation line directly under col 0 (lowercase continuation)
      cell('d1-0b', 'temperature cycle', [0.05, 0.228, 0.25, 0.253]),
      // Row 3: second data row with inverted Min > Max to also exercise hierarchical range validation!
      cell('d2-0', 'Line Pressure', [0.05, 0.280, 0.26, 0.305]),
      cell('d2-1', '4.5 bar', [0.32, 0.280, 0.46, 0.305]),
      cell('d2-2', '3.0 bar', [0.54, 0.280, 0.68, 0.305]),
      cell('d2-3', '2.5 bar', [0.76, 0.280, 0.92, 0.305]),
    ];

    const tables = recoverTables(blocks);
    assert.equal(tables.length, 1);
    const t = tables[0];
    assert.equal(t.colCount, 4);
    assert.equal(t.headerRowCount, 2);
    assert.deepEqual(t.headers, [
      'Parameter',
      'Tolerance > Min',
      'Tolerance > Target',
      'Tolerance > Max',
    ]);

    const spanCell = t.cells.find((c) => c.text === 'Tolerance');
    assert.ok(spanCell);
    assert.equal(spanCell.colStart, 1);
    assert.equal(spanCell.colEnd, 3);
    assert.equal(spanCell.isHeader, true);

    const wrapped = t.cells.find((c) => c.blockIds.includes('d1-0a'));
    assert.ok(wrapped);
    assert.deepEqual(wrapped.blockIds, ['d1-0a', 'd1-0b']);
    assert.equal(wrapped.text, 'Chamber Sterilization\ntemperature cycle');

    // Verify Min > Max inversion on Line Pressure was detected deterministically.
    const rangeIssues = t.issues.filter((i) => i.kind === 'min-max-range');
    assert.ok(rangeIssues.length >= 1);
    assert.ok(rangeIssues.some((i) => i.blockIds.includes('d2-1') && i.blockIds.includes('d2-3')));
  });

  it('stitches a 2-page table with repeated headers and validates cross-page column sums', () => {
    const cols: [number, number][] = [
      [0.05, 0.20],
      [0.25, 0.55],
      [0.62, 0.72],
      [0.78, 0.94],
    ];
    const mkRow = (page: number, ri: number, y0: number, vals: string[]) =>
      vals.map((txt, ci) => cell(`p${page}-r${ri}-c${ci}`, txt, [cols[ci][0], y0, cols[ci][1], y0 + 0.025], page));

    const blocks: SpatialBlockLike[] = [
      // Repeating running header/footer must NOT break stitching
      cell('rh-1', 'Invoice #8841 - Page 1 of 2', [0.05, 0.02, 0.60, 0.045], 1),
      ...mkRow(1, 0, 0.72, ['Code', 'Item', 'Qty', 'Amount']),
      ...mkRow(1, 1, 0.76, ['A-01', 'Filter Cartridge', '2', '$100.00']),
      ...mkRow(1, 2, 0.80, ['A-02', 'Tubing Kit', '3', '$150.00']),
      cell('rf-1', 'Page 1 of 2', [0.42, 0.95, 0.58, 0.975], 1),

      cell('rh-2', 'Invoice #8841 - Page 2 of 2', [0.05, 0.02, 0.60, 0.045], 2),
      // Repeated header on Page 2 (slightly jittered by 0.01 <= 0.045)
      cell('p2-r0-c0', 'Code', [0.06, 0.12, 0.21, 0.145], 2),
      cell('p2-r0-c1', 'Item', [0.26, 0.12, 0.56, 0.145], 2),
      cell('p2-r0-c2', 'Qty', [0.63, 0.12, 0.73, 0.145], 2),
      cell('p2-r0-c3', 'Amount', [0.79, 0.12, 0.95, 0.145], 2),
      ...mkRow(2, 1, 0.16, ['A-03', 'Pressure Sensor', '1', '$200.00']),
      // Intentionally wrong Grand Total ($500.00 instead of $450.00) spanning pages 1 + 2!
      ...mkRow(2, 2, 0.20, ['Total', 'All Items', '6', '$500.00']),
      cell('rf-2', 'Page 2 of 2', [0.42, 0.95, 0.58, 0.975], 2),
    ];

    const tables = recoverTables(blocks);
    assert.equal(tables.length, 1);
    const t = tables[0];
    assert.equal(t.stitched, true);
    assert.equal(t.repeatedHeaderStripped, true);
    assert.deepEqual(t.pages, [1, 2]);
    // 1 header + 3 items + 1 Total = 5 rows (repeated header stripped!)
    assert.equal(t.rowCount, 5);

    const sumIssues = validateTableArithmetic(t).filter((i) => i.kind === 'column-sum');
    assert.equal(sumIssues.length, 1);
    assert.equal(sumIssues[0].computedValue, 450);
    assert.equal(sumIssues[0].statedValue, 500);
    assert.equal(sumIssues[0].delta, -50);
    assert.ok(sumIssues[0].blockIds.includes('p1-r1-c3'));
    assert.ok(sumIssues[0].blockIds.includes('p2-r2-c3'));
  });

  it('stitches a 2-page table WITHOUT repeated header via column-center & type signature match', () => {
    const cols: [number, number][] = [
      [0.05, 0.20],
      [0.26, 0.62],
      [0.70, 0.92],
    ];
    const mkRow = (page: number, ri: number, y0: number, vals: string[]) =>
      vals.map((txt, ci) => cell(`np${page}-r${ri}-c${ci}`, txt, [cols[ci][0], y0, cols[ci][1], y0 + 0.025], page));

    const blocks: SpatialBlockLike[] = [
      ...mkRow(1, 0, 0.72, ['Code', 'Material', 'Mass']),
      ...mkRow(1, 1, 0.76, ['M-01', 'Polymer Housing', '120 g']),
      ...mkRow(1, 2, 0.80, ['M-02', 'Copper Coil', '80 g']),
      // Page 2 starts directly with body data (no repeated header!)
      ...mkRow(2, 0, 0.12, ['M-03', 'Rubber Gasket', '35 g']),
      ...mkRow(2, 1, 0.16, ['M-04', 'Aluminum Bracket', '65 g']),
    ];

    const tables = recoverTables(blocks);
    assert.equal(tables.length, 1);
    const t = tables[0];
    assert.equal(t.stitched, true);
    assert.equal(t.repeatedHeaderStripped, false);
    assert.deepEqual(t.pages, [1, 2]);
    assert.equal(t.rowCount, 5); // 1 header + 4 data rows, none lost!
  });

  it('detects horizontal Qty * Unit Price mismatch, duration rollup mismatch, and parses native tables', () => {
    // Native structured markdown/tab table with Qty * Unit Price mismatch AND German Summe mismatch
    const nativeInvoice: SpatialBlockLike[] = [
      { id: 'n1', page: 1, kind: 'table', method: 'native', text: 'Item\tQty\tUnit Price\tAmount', cells: ['Item', 'Qty', 'Unit Price', 'Amount'] },
      { id: 'n2', page: 1, kind: 'table', method: 'native', text: 'Sensor\t4\t€25,00\t€100,00', cells: ['Sensor', '4', '€25,00', '€100,00'] },
      // Mismatch: 3 * 40 = 120, stated 150!
      { id: 'n3', page: 1, kind: 'table', method: 'native', text: 'Valve\t3\t€40,00\t€150,00', cells: ['Valve', '3', '€40,00', '€150,00'] },
      // Mismatch: 100 + 150 = 250, stated 260!
      { id: 'n4', page: 1, kind: 'table', method: 'native', text: 'Summe\t\t\t€260,00', cells: ['Summe', '', '', '€260,00'] },
    ];

    const invTables = recoverTables(nativeInvoice);
    assert.equal(invTables.length, 1);
    const invIssues = validateTableArithmetic(invTables[0]);
    const prodIssue = invIssues.find((i) => i.kind === 'row-product');
    const sumIssue = invIssues.find((i) => i.kind === 'column-sum');
    assert.ok(prodIssue, 'expected horizontal Qty * Unit Price mismatch');
    assert.equal(prodIssue.computedValue, 120);
    assert.equal(prodIssue.statedValue, 150);
    assert.ok(prodIssue.blockIds.includes('n3'));

    assert.ok(sumIssue, 'expected column sum mismatch');
    assert.equal(sumIssue.computedValue, 250);
    assert.equal(sumIssue.statedValue, 260);

    // Native markdown pipe table with mixed-unit procedure duration rollup mismatch
    const mdDurationTable: SpatialBlockLike[] = [
      { id: 'd1', page: 1, kind: 'table', method: 'native', text: '| Phase | Duration |' },
      { id: 'dsep', page: 1, kind: 'table', method: 'native', text: '| --- | --- |' },
      { id: 'd2', page: 1, kind: 'table', method: 'native', text: '| Rinse | 30 s |' },
      { id: 'd3', page: 1, kind: 'table', method: 'native', text: '| Sterilize | 2 min |' },
      { id: 'd4', page: 1, kind: 'table', method: 'native', text: '| Cool down | 90 s |' },
      // Computed = 30 + 120 + 90 = 240 s (4 min), stated = 6 min (360 s) -> mismatch!
      { id: 'd5', page: 1, kind: 'table', method: 'native', text: '| Total Duration | 6 min |' },
    ];

    const durTables = recoverTables(mdDurationTable);
    assert.equal(durTables.length, 1);
    const durIssues = validateTableArithmetic(durTables[0]);
    const durIssue = durIssues.find((i) => i.kind === 'duration-rollup');
    assert.ok(durIssue, 'expected duration rollup mismatch');
    assert.equal(durIssue.computedValue, 240);
    assert.equal(durIssue.statedValue, 360);
    assert.equal(durIssue.delta, -120);
  });

  it('does NOT misclassify 2-column flowing narrative prose as a table', () => {
    const proseBlocks: SpatialBlockLike[] = [
      cell('pl1', 'The calibration procedure begins by carefully verifying', [0.05, 0.12, 0.46, 0.145]),
      cell('pr1', 'After completing the initial optical inspection, connect', [0.52, 0.12, 0.94, 0.145]),
      cell('pl2', 'that all optical sensors are completely clean and free', [0.05, 0.155, 0.46, 0.180]),
      cell('pr2', 'the primary power cable to the isolated bench supply', [0.52, 0.155, 0.94, 0.180]),
      cell('pl3', 'of dust or residual lint before energizing the system', [0.05, 0.190, 0.46, 0.215]),
      cell('pr3', 'and observe the diagnostic boot sequence on the front', [0.52, 0.190, 0.94, 0.215]),
      cell('pl4', 'controller board. Check the housing fasteners gently.', [0.05, 0.225, 0.46, 0.250]),
      cell('pr4', 'panel display until the ready status indicator turns on.', [0.52, 0.225, 0.94, 0.250]),
    ];

    const recovered = recoverTables(proseBlocks);
    assert.equal(recovered.length, 0);
  });

  it('recovers vertical rowSpan cells across multiple rows without collapsing sibling rows', () => {
    const blocks: SpatialBlockLike[] = [
      // Tall header cell spanning rows 0..1 on col 0 alongside colSpan super-header on cols 1..2
      cell('h-grp', 'Category', [0.05, 0.10, 0.24, 0.175]),
      cell('h-spec', 'Specification', [0.30, 0.10, 0.90, 0.13]),
      cell('h-sub1', 'Stage', [0.30, 0.145, 0.56, 0.175]),
      cell('h-sub2', 'Limit', [0.62, 0.145, 0.90, 0.175]),

      // Tall body category cell spanning rows 2..3 in col 0
      cell('b-cat1', 'Thermal', [0.05, 0.20, 0.24, 0.275]),
      cell('b-r1-c1', 'Preheat', [0.30, 0.20, 0.56, 0.225]),
      cell('b-r1-c2', '118 °C', [0.62, 0.20, 0.90, 0.225]),
      cell('b-r2-c1', 'Hold', [0.30, 0.25, 0.56, 0.275]),
      cell('b-r2-c2', '121 °C', [0.62, 0.25, 0.90, 0.275]),

      // Normal unspanned row 4
      cell('b-r3-c0', 'Pressure', [0.05, 0.30, 0.24, 0.325]),
      cell('b-r3-c1', 'Purge', [0.30, 0.30, 0.56, 0.325]),
      cell('b-r3-c2', '2.5 bar', [0.62, 0.30, 0.90, 0.325]),
    ];

    const tables = recoverTables(blocks);
    assert.equal(tables.length, 1);
    const t = tables[0];
    assert.equal(t.colCount, 3);
    assert.equal(t.headerRowCount, 2);
    assert.equal(t.rowCount, 5);
    assert.deepEqual(t.headers, ['Category', 'Specification > Stage', 'Specification > Limit']);

    const catHeader = t.cells.find((c) => c.blockIds.includes('h-grp'));
    assert.ok(catHeader);
    assert.equal(catHeader.rowStart, 0);
    assert.equal(catHeader.rowEnd, 1);
    assert.equal(catHeader.isHeader, true);

    const thermalSpan = t.cells.find((c) => c.blockIds.includes('b-cat1'));
    assert.ok(thermalSpan);
    assert.equal(thermalSpan.rowStart, 2);
    assert.equal(thermalSpan.rowEnd, 3);
    assert.equal(thermalSpan.colStart, 0);
  });

  it('validates percentage allocation sums and avoids double-counting subtotals + tax in grand totals', () => {
    const pctTable: SpatialBlockLike[] = [
      { id: 'p0', page: 1, kind: 'table', method: 'native', text: 'Component\tAllocation', cells: ['Component', 'Allocation'] },
      { id: 'p1', page: 1, kind: 'table', method: 'native', text: 'Saline\t45%', cells: ['Saline', '45%'] },
      { id: 'p2', page: 1, kind: 'table', method: 'native', text: 'Buffer\t35%', cells: ['Buffer', '35%'] },
      { id: 'p3', page: 1, kind: 'table', method: 'native', text: 'Reagent\t25%', cells: ['Reagent', '25%'] },
      { id: 'p4', page: 1, kind: 'table', method: 'native', text: 'Total\t100%', cells: ['Total', '100%'] },
    ];
    const pctRecovered = recoverTables(pctTable);
    assert.equal(pctRecovered.length, 1);
    const pctIssue = pctRecovered[0].issues.find((i) => i.kind === 'percent-sum');
    assert.ok(pctIssue, 'expected percent-sum mismatch (105% vs 100%)');
    assert.equal(pctIssue.computedValue, 105);
    assert.equal(pctIssue.statedValue, 100);

    // Subtotal + Tax + Grand Total must PASS with zero issues (subtotal not double-counted).
    const invoiceWithTax: SpatialBlockLike[] = [
      { id: 'i0', page: 1, kind: 'table', method: 'native', text: 'Item\tAmount', cells: ['Item', 'Amount'] },
      { id: 'i1', page: 1, kind: 'table', method: 'native', text: 'Probe\t$200.00', cells: ['Probe', '$200.00'] },
      { id: 'i2', page: 1, kind: 'table', method: 'native', text: 'Cable\t$50.00', cells: ['Cable', '$50.00'] },
      { id: 'i3', page: 1, kind: 'table', method: 'native', text: 'Subtotal\t$250.00', cells: ['Subtotal', '$250.00'] },
      { id: 'i4', page: 1, kind: 'table', method: 'native', text: 'Tax\t$20.00', cells: ['Tax', '$20.00'] },
      { id: 'i5', page: 1, kind: 'table', method: 'native', text: 'Grand Total\t$270.00', cells: ['Grand Total', '$270.00'] },
    ];
    const invRecovered = recoverTables(invoiceWithTax);
    assert.equal(invRecovered.length, 1);
    assert.equal(invRecovered[0].issues.length, 0);
    assert.ok(invRecovered[0].validations.filter((v) => v.kind === 'column-sum' && v.status === 'passed').length >= 2);
  });

  it('does NOT stitch unrelated tables across pages when intervening narrative prose separates them', () => {
    const cols: [number, number][] = [
      [0.05, 0.20],
      [0.26, 0.62],
      [0.70, 0.92],
    ];
    const mkRow = (page: number, ri: number, y0: number, vals: string[]) =>
      vals.map((txt, ci) => cell(`u${page}-r${ri}-c${ci}`, txt, [cols[ci][0], y0, cols[ci][1], y0 + 0.025], page));

    const blocks: SpatialBlockLike[] = [
      ...mkRow(1, 0, 0.12, ['Code', 'Material', 'Mass']),
      ...mkRow(1, 1, 0.16, ['M-01', 'Polymer Housing', '120 g']),
      ...mkRow(1, 2, 0.20, ['M-02', 'Copper Coil', '80 g']),
      // Intervening prose paragraphs below table 1 on page 1
      cell('prose-1', 'The assembly below describes an unrelated secondary inspection batch.', [0.05, 0.42, 0.92, 0.45], 1),
      cell('prose-2', 'Review the separate packaging inventory table on the following page.', [0.05, 0.48, 0.92, 0.51], 1),
      // Separate table on page 2 with identical column geometry
      ...mkRow(2, 0, 0.12, ['Code', 'Material', 'Mass']),
      ...mkRow(2, 1, 0.16, ['P-01', 'Foam Insert', '15 g']),
      ...mkRow(2, 2, 0.20, ['P-02', 'Carton Box', '95 g']),
    ];

    const tables = recoverTables(blocks);
    assert.equal(tables.length, 2);
    assert.equal(tables[0].stitched, false);
    assert.equal(tables[1].stitched, false);
  });
});
