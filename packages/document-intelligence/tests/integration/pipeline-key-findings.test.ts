import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDocumentPipeline,
  assembleGuide,
  correctBlock,
  formatKeyFindingsMarkdown,
  validateKeyFindingsSchema,
  type DocumentBlock,
  type DocumentSource,
} from '../../src/index.ts';

function blk(
  id: string,
  text: string,
  extra: Partial<DocumentBlock> = {},
): DocumentBlock {
  return {
    id,
    page: 1,
    kind: 'text',
    method: 'native',
    text,
    ...extra,
  };
}

function src(
  id: string,
  name: string,
  blocks: DocumentBlock[],
  pages = Math.max(1, ...blocks.map((b) => b.page)),
  warnings: string[] = [],
): DocumentSource {
  return { id, name, bytes: 1024, pages, blocks, warnings };
}

describe('integration — 5-layer Document Intelligence pipeline & Key Findings', () => {
  it('orchestrates Layers 1–5 on a structured SOP + handover form bundle and refreshes cleanly on correctBlock', () => {
    const sop = src('sop-1', 'sterilization-sop.pdf', [
      blk('h-batch', 'Batch ID: B-2026-994', { bbox: [0.05, 0.04, 0.34, 0.07] }),
      blk('h-proto', 'Protocol: SOP-42', { bbox: [0.55, 0.04, 0.85, 0.07] }),
      blk('s1', 'Step 1 — Inspect sterile seal', { kind: 'list', stepNumber: 1, bbox: [0.05, 0.16, 0.85, 0.19] }),
      blk('s1-a', 'Actions: Operator inspects silicone seal with magnifying lamp before loading tray.', { bbox: [0.05, 0.21, 0.88, 0.24] }),
      blk('s1-c', 'Acceptance criteria: Seal must remain intact with zero tears and torque 2.0 Nm.', { bbox: [0.05, 0.26, 0.88, 0.29] }),
      blk('s2', 'Step 2 — Run steam sterilization cycle', { kind: 'list', stepNumber: 2, bbox: [0.05, 0.34, 0.85, 0.37] }),
      blk('s2-p', 'Prerequisites: Step 1', { bbox: [0.05, 0.39, 0.50, 0.42] }),
      blk('s2-a', 'Actions: Hold autoclave chamber at 121 °C for 15 min at 2.1 bar.', { bbox: [0.05, 0.44, 0.88, 0.47] }),
      blk('s2-c', 'Acceptance criteria: Biological indicator strip turns steady green.', { bbox: [0.05, 0.49, 0.88, 0.52] }),
      blk('haz-1', 'WARNING: Do not open the autoclave door while chamber pressure exceeds 0.2 bar.', { bbox: [0.05, 0.57, 0.90, 0.61] }),
    ]);

    const form = src('form-1', 'handover-form.pdf', [
      blk('f-op', 'Operator:', { bbox: [0.05, 0.12, 0.20, 0.15] }),
      blk('f-opv', 'Dr. E. Rostova', { bbox: [0.24, 0.12, 0.46, 0.15] }),
      blk('f-lot', 'Lot number:', { bbox: [0.05, 0.18, 0.20, 0.21] }),
      blk('f-lotv', 'LOT-8821', { bbox: [0.24, 0.18, 0.44, 0.21] }),
      blk('f-chk', '[x] Verify pressure transducer zeroed prior to shift handover.', { bbox: [0.05, 0.26, 0.85, 0.29] }),
    ]);

    const guide = assembleGuide([sop, form]);

    assert.ok(guide.keyFindings, 'assembleGuide attaches keyFindings');
    assert.ok(guide.pipelineDiagnostics, 'assembleGuide attaches pipelineDiagnostics');
    assert.ok(guide.graph.stages.length >= 2);

    const schema = validateKeyFindingsSchema(guide.keyFindings);
    assert.equal(schema.valid, true, `schema errors: ${schema.errors.join('; ')}`);

    assert.equal(guide.keyFindings.supervisionCheckpoints.length, guide.graph.stages.length);
    assert.ok(guide.keyFindings.hazardsAndProhibitions.length >= 1, 'extracts safety prohibition');
    assert.ok(
      guide.keyFindings.requirementsInventory.extractedParameters.some((p) => p.value === 'LOT-8821'),
      'surfaces extracted handover form fields',
    );
    assert.equal(guide.keyFindings.faithfulness.zeroUngroundedClaims, true);
    assert.equal(guide.keyFindings.faithfulness.exactCitationRate, 1);

    assert.equal(guide.pipelineDiagnostics.schemaVersion, 1);
    assert.equal(guide.pipelineDiagnostics.sourceSummaries.length, 2);
    assert.ok(guide.pipelineDiagnostics.layout.spatialFieldsExtracted >= 2);
    assert.ok(guide.pipelineDiagnostics.layout.headerLinksExtracted >= 2);
    assert.ok(guide.pipelineDiagnostics.ml.crfSpansExtracted > 0);
    assert.ok(guide.pipelineDiagnostics.ml.assertionBreakdown.prohibited >= 1);

    // Markdown export renders cleanly with all core sections.
    const md = formatKeyFindingsMarkdown(guide.keyFindings);
    assert.match(md, /Proctor Supervision Brief|Key Findings/i);
    assert.match(md, /SOP-42|sterilization-sop\.pdf/i);

    // correctBlock atomically rebuilds graph + keyFindings + pipelineDiagnostics.
    const updated = correctBlock(
      guide,
      'sop-1',
      's1',
      1,
      'Step 1 — Inspect primary silicone gasket',
    );
    assert.ok(updated.keyFindings);
    assert.ok(
      updated.keyFindings.supervisionCheckpoints.some((c) => /gasket/i.test(c.title)),
      'correctBlock refreshes keyFindings checkpoints',
    );
    assert.equal(validateKeyFindingsSchema(updated.keyFindings).valid, true);
  });

  it('recovers a multi-page borderless table with arithmetic error and surfaces it in anomalies and HITL', () => {
    const cols: [number, number][] = [
      [0.05, 0.20],
      [0.25, 0.55],
      [0.62, 0.72],
      [0.78, 0.94],
    ];
    const mkRow = (page: number, ri: number, y0: number, vals: string[]) =>
      vals.map((txt, ci) =>
        blk(`p${page}-r${ri}-c${ci}`, txt, {
          page,
          bbox: [cols[ci][0], y0, cols[ci][1], y0 + 0.025],
        }),
      );

    const invoice = src(
      'inv-1',
      'calibration-bom.pdf',
      [
        blk('rh-1', 'BOM #8841 - Page 1 of 2', { page: 1, bbox: [0.05, 0.02, 0.60, 0.045] }),
        ...mkRow(1, 0, 0.72, ['Code', 'Component', 'Qty', 'Amount']),
        ...mkRow(1, 1, 0.76, ['C-01', 'Filter Cartridge', '2', '$100.00']),
        ...mkRow(1, 2, 0.80, ['C-02', 'Tubing Kit', '3', '$150.00']),
        blk('rf-1', 'Page 1 of 2', { page: 1, bbox: [0.42, 0.95, 0.58, 0.975] }),

        blk('rh-2', 'BOM #8841 - Page 2 of 2', { page: 2, bbox: [0.05, 0.02, 0.60, 0.045] }),
        ...mkRow(2, 0, 0.12, ['Code', 'Component', 'Qty', 'Amount']),
        ...mkRow(2, 1, 0.16, ['C-03', 'Pressure Sensor', '1', '$200.00']),
        // Intentional mismatch: 100 + 150 + 200 = 450, stated $500.00!
        ...mkRow(2, 2, 0.20, ['Total', 'All Items', '6', '$500.00']),
        blk('rf-2', 'Page 2 of 2', { page: 2, bbox: [0.42, 0.95, 0.58, 0.975] }),
      ],
      2,
    );

    const guide = assembleGuide([invoice]);
    assert.ok(guide.keyFindings);
    assert.ok(guide.pipelineDiagnostics);

    assert.equal(guide.pipelineDiagnostics.layout.tablesRecovered, 1);
    assert.equal(guide.pipelineDiagnostics.layout.stitchedTables, 1);
    assert.ok(guide.pipelineDiagnostics.layout.tableValidationFailures >= 1);

    assert.ok(
      guide.keyFindings.anomaliesAndConflicts.arithmeticFailures.length >= 1,
      'surfaces cross-page table sum failure in Key Findings',
    );
    const sumFail = guide.keyFindings.anomaliesAndConflicts.arithmeticFailures[0];
    assert.equal(sumFail.expectedValue, 450);
    assert.equal(sumFail.reportedValue, 500);
    assert.ok(
      guide.keyFindings.hitlChecklist.some((item) => item.category === 'arithmetic-mismatch'),
      'escalates arithmetic mismatch to HITL review queue',
    );
  });

  it('produces a rich non-empty Proctor Brief for unstructured prose / zero-stage reference documents', () => {
    const policy = src('pol-1', 'cleanroom-policy.txt', [
      blk('p1', 'Cleanroom Access & Environmental Policy for ISO Class 7 Assembly Areas.'),
      blk('p2', 'All personnel entering the assembly suite must wear lint-free coveralls, nitrile gloves, and ESD-safe footwear.'),
      blk('p3', 'Ambient room temperature must remain between 19 °C and 23 °C with relative humidity below 55%.'),
      blk('p4', 'Never bring corrugated cardboard, paper towels, or unsealed beverages into the controlled zone.'),
      blk('p5', 'Supervisors log differential pressure readings at the entrance airlock at the start of every shift.'),
    ]);

    const guide = assembleGuide([policy]);
    assert.ok(guide.keyFindings);
    assert.ok(guide.pipelineDiagnostics);

    // Even with zero numbered workflow stages, Layer 5 MUST NOT dead-end empty!
    assert.ok(guide.keyFindings.executiveSummary.headline.length > 0);
    assert.ok(guide.keyFindings.executiveSummary.synthesisBullets.length >= 1);
    assert.ok(guide.keyFindings.hazardsAndProhibitions.length >= 1, 'captures "Never bring..." prohibition');
    assert.ok(guide.keyFindings.requirementsInventory.quantitativeLimits.length >= 1, 'captures 19-23 °C / 55% limits');
    assert.ok(guide.keyFindings.proctorStrategy.supervisionPlanNarrative.length > 20);
    assert.equal(validateKeyFindingsSchema(guide.keyFindings).valid, true);
    assert.equal(guide.keyFindings.faithfulness.exactCitationRate, 1);
  });

  it('flags multi-document conflicts, negated prohibitions, and degraded OCR page anomalies into calibrated HITL queue', () => {
    const docA = src('doc-a', 'protocol-v1.pdf', [
      blk('a1', 'Step 1 — Heat seal sterilization pouch', { kind: 'list', stepNumber: 1, bbox: [0.05, 0.10, 0.85, 0.14] }),
      blk('a2', 'Actions: Maintain sterilization chamber temperature at 121 °C for 2 min before sealing.', { bbox: [0.05, 0.16, 0.90, 0.20] }),
      blk('a3', 'Never reuse a punctured pouch; reuse is contraindicated and prohibited.', { bbox: [0.05, 0.24, 0.90, 0.28] }),
    ]);

    const docB = src('doc-b', 'addendum-scan.png', [
      blk('b1', 'Step 1 — Heat seal sterilization pouch', {
        kind: 'list',
        stepNumber: 1,
        method: 'ocr',
        confidence: 0.42,
        bbox: [0.05, 0.10, 0.85, 0.14],
      }),
      blk('b2', 'Actions: Maintain sterilization chamber temperature at 134 °C for 90 s before sealing.', {
        method: 'ocr',
        confidence: 0.48,
        bbox: [0.05, 0.16, 0.90, 0.20],
      }),
      blk('b3', 'qxzwv fjklt bbbxx k q z x \uFFFD\uFFFD zvxqw tEsTiNg', {
        method: 'ocr',
        confidence: 0.34,
        bbox: [0.08, 0.18, 0.82, 0.22],
      }),
    ]);

    const guide = assembleGuide([docA, docB]);
    assert.ok(guide.keyFindings);
    assert.ok(guide.pipelineDiagnostics);

    // Layer 1 escalates degraded OCR page to Tier 3.
    assert.equal(guide.pipelineDiagnostics.dominantTier, 'tier-3-fallback-escalation');
    assert.ok(guide.pipelineDiagnostics.escalatedPages.some((p) => p.sourceId === 'doc-b'));

    // Layers 2–4 & 5 detect cross-doc contradiction, prohibitions, anomalies, and HITL items.
    assert.ok(guide.keyFindings.hazardsAndProhibitions.length >= 1);
    assert.ok(
      guide.keyFindings.anomaliesAndConflicts.crossDocConflicts.length >= 1,
      'detects cross-document temperature/duration conflict (121 °C vs 134 °C / 2 min vs 90 s)',
    );
    assert.ok(
      guide.keyFindings.anomaliesAndConflicts.structuralAnomalies.length >= 1,
      'Isolation Forest + Local-DIFFI flags degraded OCR scan page anomaly',
    );
    assert.ok(guide.keyFindings.hitlChecklist.length >= 1, 'populates prioritized HITL checklist');
    assert.ok(
      guide.keyFindings.hitlChecklist.some((item) => item.reasonCodes.length > 0),
      'HITL items carry additive log-odds / feature-attribution reason codes',
    );
    assert.equal(validateKeyFindingsSchema(guide.keyFindings).valid, true);
  });

  it('survives structuredClone (Web Worker postMessage), handles empty guides, and stays deterministic', () => {
    const emptyGuide = assembleGuide([]);
    assert.equal(emptyGuide.graph.stages.length, 0);
    assert.ok(emptyGuide.keyFindings);
    assert.ok(emptyGuide.pipelineDiagnostics);
    assert.equal(validateKeyFindingsSchema(emptyGuide.keyFindings).valid, true);

    const sample = src('det-1', 'check.md', [
      blk('d1', 'Step 1 — Verify torque wrench calibration', { kind: 'list', stepNumber: 1, bbox: [0.05, 0.10, 0.85, 0.14] }),
      blk('d2', 'Actions: Set torque limit to 2.5 Nm and verify audible click.', { bbox: [0.05, 0.16, 0.88, 0.20] }),
      blk('d3', 'Do not exceed 3.0 Nm on titanium fasteners.', { bbox: [0.05, 0.24, 0.88, 0.28] }),
    ]);

    const guide = assembleGuide([sample]);
    // Verify 100% Web Worker postMessage structured-clone safety (no Map/Set/functions/uncloneables).
    const cloned = structuredClone(guide);
    assert.deepEqual(cloned.keyFindings, guide.keyFindings);
    assert.deepEqual(cloned.pipelineDiagnostics, guide.pipelineDiagnostics);

    // Verify byte-identical determinism when given a fixed timestamp.
    const baseGuide = { version: 1 as const, sources: [sample], graph: guide.graph };
    const r1 = analyzeDocumentPipeline(baseGuide, { generatedAt: '2026-11-30T12:00:00.000Z' });
    const r2 = analyzeDocumentPipeline(baseGuide, { generatedAt: '2026-11-30T12:00:00.000Z' });
    assert.equal(JSON.stringify(r1.keyFindings), JSON.stringify(r2.keyFindings));
    assert.equal(JSON.stringify(r1.diagnostics), JSON.stringify(r2.diagnostics));

    // Huge synthetic stepNumber gap must finish instantaneously without unbounded allocation.
    const hugeGapDoc = src('gap-1', 'huge-gap.txt', [
      blk('g1', 'Step 1 — Inspect connector', { kind: 'list', stepNumber: 1 }),
      blk('g2', 'Step 10000000 — Final check', { kind: 'list', stepNumber: 10_000_000 }),
    ]);
    const t0 = performance.now();
    const gapGuide = assembleGuide([hugeGapDoc]);
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 2000, `huge stepNumber gap took too long: ${elapsedMs.toFixed(1)}ms`);
    assert.ok(gapGuide.keyFindings);
    assert.equal(validateKeyFindingsSchema(gapGuide.keyFindings).valid, true);
  });
});
