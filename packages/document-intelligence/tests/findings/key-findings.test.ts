import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { assembleGuide, type DocumentGuide, type DocumentSource } from '../../src/collection.ts';
import {
  evaluateCriteriaTree,
  formatKeyFindingsMarkdown,
  generateKeyFindings,
  generateKeyFindingsAsync,
  validateKeyFindingsSchema,
} from '../../src/findings/index.ts';

describe('Layer 5.4 & 5.5 — End-to-End Key Findings, Proctor Brief, Schema & Markdown', () => {
  it('(a) synthesizes a clinical/surgical multi-doc bundle with SOP stages, spec table with arithmetic error, handwriting, and handover form', () => {
    const sources: DocumentSource[] = [
      {
        id: 'sop-doc',
        name: 'Arthroscopy-SOP-42.pdf',
        bytes: 12000,
        pages: 2,
        warnings: [],
        blocks: [
          {
            id: 's1',
            page: 1,
            kind: 'heading',
            method: 'native',
            text: 'Arthroscopy Sterile Setup Protocol SOP-42',
            bbox: [0.05, 0.05, 0.95, 0.09],
          },
          {
            id: 's2',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Purpose: This protocol defines sterile instrument setup and safety verification for arthroscopic procedures. Applies to all operating room nurses and surgeons.',
            bbox: [0.05, 0.1, 0.95, 0.16],
          },
          {
            id: 's3',
            page: 1,
            kind: 'list',
            method: 'native',
            role: 'procedure-step',
            stepNumber: 1,
            text: 'Step 1: Verify sterile tray indicator is green and don sterile gloves before opening scope pouch.',
            bbox: [0.05, 0.18, 0.95, 0.24],
          },
          {
            id: 's4',
            page: 1,
            kind: 'list',
            method: 'native',
            role: 'procedure-step',
            stepNumber: 2,
            text: 'Step 2: Connect arthroscope and flush irrigation line with saline at <= 80 mmHg for 2 min.',
            bbox: [0.05, 0.26, 0.95, 0.32],
          },
          {
            id: 's5',
            page: 2,
            kind: 'text',
            method: 'native',
            text: 'WARNING: DO NOT reuse single-use cannula. If fluid pressure exceeds 120 mmHg, stop-work immediately.',
            bbox: [0.05, 0.1, 0.95, 0.16],
          },
          {
            id: 's6',
            page: 2,
            kind: 'text',
            method: 'native',
            text: 'Previously in v1.0 manual pressure bulbs were used for reference only.',
            bbox: [0.05, 0.2, 0.95, 0.24],
          },
        ],
      },
      {
        id: 'handover-doc',
        name: 'OR-Handover-Form.pdf',
        bytes: 5400,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'h1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Protocol: SOP-42',
            formField: { label: 'Protocol', value: 'SOP-42', origin: 'pdf' },
            bbox: [0.05, 0.06, 0.5, 0.1],
          },
          {
            id: 'h2',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Device: VirtaMed ArthroS',
            formField: { label: 'Device', value: 'VirtaMed ArthroS', origin: 'pdf' },
            bbox: [0.52, 0.06, 0.95, 0.1],
          },
          {
            id: 'h3',
            page: 1,
            kind: 'text',
            method: 'ocr',
            recognizer: 'trocr',
            confidence: 0.68,
            text: 'Surgeon note: Check patient allergy wristband before incision.',
            bbox: [0.05, 0.15, 0.9, 0.2],
          },
          {
            id: 'h4',
            page: 1,
            kind: 'table',
            method: 'native',
            text: 'Item\tQty\tCost',
            cells: ['Item', 'Qty', 'Cost'],
            bbox: [0.05, 0.3, 0.95, 0.34],
          },
          {
            id: 'h5',
            page: 1,
            kind: 'table',
            method: 'native',
            text: 'Cannula\t2\t100',
            cells: ['Cannula', '2', '100'],
            bbox: [0.05, 0.35, 0.95, 0.39],
          },
          {
            id: 'h6',
            page: 1,
            kind: 'table',
            method: 'native',
            text: 'Sterile Drape\t3\t50',
            cells: ['Sterile Drape', '3', '50'],
            bbox: [0.05, 0.4, 0.95, 0.44],
          },
          {
            id: 'h7',
            page: 1,
            kind: 'table',
            method: 'native',
            text: 'Total\t5\t180', // Intentional arithmetic mismatch: 100 + 50 = 150 != 180
            cells: ['Total', '5', '180'],
            bbox: [0.05, 0.45, 0.95, 0.49],
          },
        ],
      },
    ];

    const guide = assembleGuide(sources);
    const findings = generateKeyFindings(guide, {
      generatedAt: '2026-05-01T10:00:00.000Z',
    });

    // Schema validation passes 100%
    const schema = validateKeyFindingsSchema(findings);
    assert.equal(schema.valid, true, schema.errors.join('; '));

    // All 8 grounded sections populated
    assert.equal(findings.executiveSummary.documents.length, 2);
    assert.ok(findings.executiveSummary.synthesisBullets.length >= 2);
    assert.ok(findings.objectiveAndScope.objectives.length >= 1);
    assert.ok(findings.objectiveAndScope.documentMetadata.some((m) => m.label === 'Protocol' && m.value === 'SOP-42'));
    assert.ok(findings.processOverview.exclusionsAndContext.length >= 1);
    assert.ok(findings.supervisionCheckpoints.length >= 1);

    // Prohibitions cleanly separated and detected
    assert.ok(findings.hazardsAndProhibitions.length >= 1);
    assert.ok(
      findings.hazardsAndProhibitions.some((h) => /do not reuse|stop-work/iu.test(h.text)),
    );

    // Requirements inventory captures actors, tools, thresholds, form params, and table
    assert.ok(findings.requirementsInventory.actorsAndRoles.length >= 1);
    assert.ok(findings.requirementsInventory.equipmentAndMaterials.length >= 1);
    assert.ok(findings.requirementsInventory.quantitativeLimits.length >= 1);
    assert.ok(findings.requirementsInventory.extractedParameters.length >= 2);
    assert.equal(findings.requirementsInventory.extractedTables.length, 1);

    // Built-in arithmetic check catches 100 + 50 = 150 vs reported 180!
    assert.equal(findings.anomaliesAndConflicts.arithmeticFailures.length, 1);
    assert.equal(findings.anomaliesAndConflicts.arithmeticFailures[0].expectedValue, 150);
    assert.equal(findings.anomaliesAndConflicts.arithmeticFailures[0].reportedValue, 180);

    // Handwriting TrOCR page flagged in anomalies & HITL checklist
    assert.ok(
      findings.hitlChecklist.some((item) => item.category === 'arithmetic-mismatch'),
    );
    assert.ok(
      findings.hitlChecklist.some((item) => item.category === 'ocr-degradation'),
    );

    // Proctor strategy populated with watchpoints, timing windows, escalation rules
    assert.ok(findings.proctorStrategy.criticalWatchpoints.length >= 1);
    assert.ok(findings.proctorStrategy.escalationAndStopConditions.length >= 1);

    // 100% exact verbatim citation grounding
    assert.equal(findings.faithfulness.exactCitationRate, 1.0);
    assert.equal(findings.faithfulness.zeroUngroundedClaims, true);

    // Byte-identical determinism across repeated runs
    const findings2 = generateKeyFindings(guide, {
      generatedAt: '2026-05-01T10:00:00.000Z',
    });
    assert.deepStrictEqual(findings, findings2);

    // Markdown export round-trip contains all major sections
    const md = formatKeyFindingsMarkdown(findings);
    assert.match(md, /# Proctor Supervision Brief/u);
    assert.match(md, /## 1\. Executive Summary/u);
    assert.match(md, /## 3\. Hazards & Mandatory Prohibitions/u);
    assert.match(md, /## 4\. Ordered Supervision Checkpoints/u);
    assert.match(md, /## 7\. Human-in-the-Loop \(HITL\) Verification Checklist/u);
    assert.match(md, /## 8\. Proctor Supervision Strategy/u);
    assert.match(md, /## 9\. Faithfulness & Pipeline Audit Ledger/u);
  });

  it('(b) handles an unstructured narrative prose policy with ZERO numbered steps (graph.stages.length === 0) without dead-ending', () => {
    const guide: DocumentGuide = {
      version: 1,
      sources: [
        {
          id: 'policy-1',
          name: 'Cold-Chain-Policy.pdf',
          bytes: 3200,
          pages: 1,
          warnings: [],
          blocks: [
            {
              id: 'p1',
              page: 1,
              kind: 'heading',
              method: 'native',
              text: 'Cold Chain Biologics Storage Policy',
            },
            {
              id: 'p2',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'This policy establishes mandatory temperature controls for all pharmacy technicians handling biologics.',
            },
            {
              id: 'p3',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Technicians must maintain refrigerator storage between 2 °C and 8 °C and record digital thermometer logs every 4 hours.',
            },
            {
              id: 'p4',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Never store reconstituted vials above 10 °C and do not administer vials with broken tamper seals.',
            },
          ],
        },
      ],
      graph: {
        stages: [],
        edges: [],
        issues: [],
        principles: [],
        principleEvidence: [],
        rows: [],
      },
    };

    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    const schema = validateKeyFindingsSchema(findings);
    assert.equal(schema.valid, true, schema.errors.join('; '));

    assert.equal(findings.processOverview.topology, 'non-procedural');
    assert.ok(findings.documentArchetypes.includes('narrative-policy'));
    // Must NEVER dead-end: produces real supervision checkpoints & evaluable Boolean criteria trees!
    assert.ok(findings.supervisionCheckpoints.length >= 1);
    assert.ok(findings.supervisionCheckpoints[0].criteriaTree.leafCount >= 2);
    assert.equal(findings.supervisionCheckpoints[0].criteriaTree.hasQuantitativeThresholds, true);
    assert.equal(findings.supervisionCheckpoints[0].criteriaTree.hasProhibitionGuards, true);
    assert.ok(findings.hazardsAndProhibitions.length >= 1);
    assert.equal(findings.proctorStrategy.monitoringMode, 'compliance-checklist');

    // Evaluate generated criteria tree directly
    const evalResult = evaluateCriteriaTree(findings.supervisionCheckpoints[0].criteriaTree.root, {});
    assert.equal(evalResult.satisfied, 'insufficient_info');
  });

  it('(c) detects cross-document numeric/unit and polarity contradictions with dual citations', () => {
    const sources: DocumentSource[] = [
      {
        id: 'doc-a',
        name: 'SOP-Main.pdf',
        bytes: 2048,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'a1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Hold autoclave chamber at maximum temperature 37 °C for 2 min during sterilization.',
          },
          {
            id: 'a2',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Reuse sterile cannula after autoclaving cycle completes.',
          },
        ],
      },
      {
        id: 'doc-b',
        name: 'Addendum-Safety.pdf',
        bytes: 2048,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'b1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Hold autoclave chamber at maximum temperature 45 °C for 90 s during sterilization.',
          },
          {
            id: 'b2',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Do not reuse sterile cannula after autoclaving cycle.',
          },
        ],
      },
    ];

    const guide = assembleGuide(sources);
    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    const schema = validateKeyFindingsSchema(findings);
    assert.equal(schema.valid, true, schema.errors.join('; '));

    const numConflicts = findings.anomaliesAndConflicts.crossDocConflicts.filter(
      (c) => c.code === 'numeric-contradiction',
    );
    const polConflicts = findings.anomaliesAndConflicts.crossDocConflicts.filter(
      (c) => c.code === 'polarity-contradiction',
    );

    // Must catch both temperature (37 °C vs 45 °C) and duration (2 min = 120 s vs 90 s) conflicts
    assert.ok(numConflicts.length >= 2, `Expected >=2 numeric conflicts, got ${numConflicts.length}`);
    assert.ok(numConflicts.every((c) => new Set(c.citations.map((x) => x.sourceId)).size === 2));

    // Must catch polarity contradiction ("Reuse sterile cannula" vs "Do not reuse sterile cannula")
    assert.ok(polConflicts.length >= 1, 'Expected cross-doc polarity contradiction');
    assert.ok(polConflicts[0].citations.length >= 2);

    // Must trigger critical HITL review & advisory-review-first monitoring mode
    assert.ok(findings.hitlChecklist.some((i) => i.priority === 'critical' && i.category === 'cross-doc-conflict'));
    assert.equal(findings.proctorStrategy.monitoringMode, 'advisory-review-first');
  });

  it('(d) flags degraded low-confidence OCR scans with additive reason codes and advisory-review-first strategy', () => {
    const guide: DocumentGuide = {
      version: 1,
      sources: [
        {
          id: 'scan-1',
          name: 'Degraded-Fax-Scan.pdf',
          bytes: 8000,
          pages: 1,
          warnings: ['Low DPI scan detected; verify readings in original document.'],
          blocks: [
            {
              id: 'o1',
              page: 1,
              kind: 'text',
              method: 'ocr',
              confidence: 0.41,
              text: 'Ver1fy steril\uFFFD pack before open1ng tray.',
              bbox: [0.05, 0.1, 0.85, 0.15],
            },
            {
              id: 'o2',
              page: 1,
              kind: 'text',
              method: 'ocr',
              confidence: 0.38,
              text: 'Temp max 38 \uFFFD C.',
              bbox: [0.05, 0.2, 0.4, 0.25],
            },
          ],
        },
      ],
      graph: {
        stages: [],
        edges: [],
        issues: [],
        principles: [],
        principleEvidence: [],
        rows: [],
      },
    };

    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    const schema = validateKeyFindingsSchema(findings);
    assert.equal(schema.valid, true, schema.errors.join('; '));

    assert.ok(
      findings.pipelineTelemetry.overallQualityGrade === 'degraded' ||
        findings.pipelineTelemetry.overallQualityGrade === 'unreadable',
    );
    assert.ok(findings.executiveSummary.documents[0].estimatedCer >= 0.18);
    assert.ok(findings.anomaliesAndConflicts.structuralAnomalies.length >= 2);
    assert.ok(findings.hitlChecklist.length >= 1);
    assert.ok(findings.hitlChecklist[0].reasonCodes.length >= 1);
    assert.ok(findings.hitlChecklist[0].expectedRisk > 0);
    assert.equal(findings.proctorStrategy.monitoringMode, 'advisory-review-first');
  });

  it('(e) handles empty guides, schema validation failures, and async NLI enrichment gracefully', async () => {
    const emptyGuide: DocumentGuide = {
      version: 1,
      sources: [],
      graph: {
        stages: [],
        edges: [],
        issues: [],
        principles: [],
        principleEvidence: [],
        rows: [],
      },
    };

    const emptyFindings = generateKeyFindings(emptyGuide, {
      generatedAt: '2026-05-01T10:00:00.000Z',
    });
    assert.equal(validateKeyFindingsSchema(emptyFindings).valid, true);
    assert.equal(emptyFindings.faithfulness.exactCitationRate, 1.0);
    assert.equal(emptyFindings.proctorStrategy.monitoringMode, 'advisory-review-first');

    // Schema validator rejects malformed objects cleanly
    const badSchema = validateKeyFindingsSchema({ schemaVersion: 99 });
    assert.equal(badSchema.valid, false);
    assert.ok(badSchema.errors.length >= 3);

    // Async wrapper with optional NliVerifier runs cleanly
    const simpleGuide = assembleGuide([
      {
        id: 's1',
        name: 'QuickCard.pdf',
        bytes: 512,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'b1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Verify sensor calibration before starting run.',
          },
        ],
      },
    ]);
    const asyncReport = await generateKeyFindingsAsync(simpleGuide, {
      generatedAt: '2026-05-01T10:00:00.000Z',
      nliVerifier: async () => ({ entailment: 0.92, neutral: 0.06, contradiction: 0.02 }),
    });
    assert.equal(validateKeyFindingsSchema(asyncReport).valid, true);
    assert.ok(asyncReport.executiveSummary.synthesisBullets.length >= 1);
  });

  it('(f) handles structured form-only and table-only zero-stage reference documents', () => {
    const guide: DocumentGuide = {
      version: 1,
      sources: [
        {
          id: 'form-1',
          name: 'Calibration-Certificate.pdf',
          bytes: 1800,
          pages: 1,
          warnings: [],
          blocks: [
            {
              id: 'f1',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Document ID: CAL-2026-08',
              formField: { label: 'Document ID', value: 'CAL-2026-08', origin: 'pdf' },
            },
            {
              id: 'f2',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Equipment: Pressure Sensor Manometer',
              formField: { label: 'Equipment', value: 'Pressure Sensor Manometer', origin: 'pdf' },
            },
            {
              id: 'f3',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Effective Date: 2026-05-01',
              formField: { label: 'Effective Date', value: '2026-05-01', origin: 'pdf' },
            },
            {
              id: 'f4',
              page: 1,
              kind: 'table',
              method: 'native',
              text: 'Parameter\tTolerance\tMeasured',
              cells: ['Parameter', 'Tolerance', 'Measured'],
            },
            {
              id: 'f5',
              page: 1,
              kind: 'table',
              method: 'native',
              text: 'Chamber Pressure\t2.0 ± 0.1 bar\t2.02 bar',
              cells: ['Chamber Pressure', '2.0 ± 0.1 bar', '2.02 bar'],
            },
            {
              id: 'f6',
              page: 1,
              kind: 'table',
              method: 'native',
              text: 'Leak Rate\t<= 0.5 kPa\t0.1 kPa',
              cells: ['Leak Rate', '<= 0.5 kPa', '0.1 kPa'],
            },
          ],
        },
      ],
      graph: {
        stages: [],
        edges: [],
        issues: [],
        principles: [],
        principleEvidence: [],
        rows: [],
      },
    };

    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    assert.equal(validateKeyFindingsSchema(findings).valid, true);
    assert.equal(findings.processOverview.topology, 'checklist');
    assert.ok(findings.requirementsInventory.extractedParameters.length >= 3);
    assert.equal(findings.requirementsInventory.extractedTables.length, 1);
    assert.equal(findings.requirementsInventory.extractedTables[0].arithmeticPassed, true);
    assert.ok(findings.requirementsInventory.quantitativeLimits.length >= 2);
    assert.ok(findings.supervisionCheckpoints.length >= 1);
    assert.equal(findings.faithfulness.exactCitationRate, 1.0);
  });

  it('(g) absorbs optional Layer 1 LayoutEnrichment and Layers 2-4 MlEnrichment without cross-module coupling', () => {
    const guide = assembleGuide([
      {
        id: 'enrich-1',
        name: 'Enriched-Protocol.pdf',
        bytes: 2400,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'e1',
            page: 1,
            kind: 'list',
            method: 'native',
            role: 'procedure-step',
            stepNumber: 1,
            text: 'Step 1: Reuse sterile cannula after rinsing with saline solution.',
          },
          {
            id: 'e2',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'NEVER reuse sterile cannula under any clinical condition.',
          },
        ],
      },
    ]);

    const firstStageId = guide.graph.stages[0]?.id ?? 'st-1';

    const findings = generateKeyFindings(guide, {
      generatedAt: '2026-05-01T10:00:00.000Z',
      layout: {
        pageQualities: [
          {
            sourceId: 'enrich-1',
            page: 1,
            tier: 'tier1-native-spatial',
            estimatedCer: 0.02,
            qualityGrade: 'high',
          },
        ],
        tables: [
          {
            id: 'ext-tbl-1',
            sourceId: 'enrich-1',
            pages: [1],
            rowCount: 3,
            colCount: 2,
            headers: ['Item', 'Amount'],
            arithmeticChecks: [
              {
                kind: 'column-sum',
                summaryRowIndex: 2,
                colIndex: 1,
                label: 'Amount (Total)',
                expectedValue: 25,
                reportedValue: 30,
                delta: 5,
                passed: false,
                citations: [{ page: 1, text: 'Step 1', blockId: 'e1' }],
              },
            ],
          },
        ],
        fields: [
          {
            label: 'Batch ID',
            value: 'LOT-2026A',
            sourceId: 'enrich-1',
            page: 1,
            valueBlockId: 'e1',
            confidence: 0.94,
          },
        ],
      },
      ml: {
        entities: [
          {
            id: 'ent-cannula',
            type: 'TOOL_MATERIAL',
            canonicalName: 'Sterile Cannula',
            aliases: ['cannula'],
            sourceIds: ['enrich-1'],
            stageIds: [firstStageId],
          },
        ],
        anomalies: [
          {
            targetKind: 'stage',
            targetId: firstStageId,
            sourceId: 'enrich-1',
            page: 1,
            anomalyScore: 0.82,
            topAttributions: [
              {
                feature: 'prohibitionCollisionFlag',
                importance: 0.61,
                zScore: 4.1,
                message: 'Active stage collides with prohibition',
              },
            ],
          },
        ],
        stageCalibrations: {
          [firstStageId]: {
            calibratedProbability: 0.52,
            route: 'hitl-review',
            priority: 'critical',
            reasonCodes: [
              {
                code: 'PROHIBITION_COLLISION',
                label: 'Prohibition collision detected by ML layer',
                contribution: -2.4,
                direction: 'negative',
              },
            ],
          },
        },
      },
    });

    assert.equal(validateKeyFindingsSchema(findings).valid, true);
    assert.equal(findings.anomaliesAndConflicts.arithmeticFailures.length, 1);
    assert.ok(
      findings.requirementsInventory.equipmentAndMaterials.some(
        (e) => e.canonicalName === 'Sterile Cannula',
      ),
    );
    assert.ok(
      findings.anomaliesAndConflicts.structuralAnomalies.some(
        (a) => a.targetId === firstStageId && a.anomalyScore === 0.82,
      ),
    );
    assert.ok(
      findings.hazardsAndProhibitions.some((h) => h.collidesWithActiveStageIds.length > 0) ||
        findings.anomaliesAndConflicts.crossDocConflicts.some(
          (c) => c.code === 'prohibition-collision',
        ),
    );
    assert.equal(findings.proctorStrategy.monitoringMode, 'advisory-review-first');
  });

  it('(h) extracts checkboxes, metadata, and Boolean gates from structured clinical pre-op forms with zero workflow stages', () => {
    const guide: DocumentGuide = {
      version: 1,
      sources: [
        {
          id: 'preop-form',
          name: 'Surgical-PreOp-Checklist.pdf',
          bytes: 2800,
          pages: 1,
          warnings: [],
          blocks: [
            {
              id: 'pf1',
              page: 1,
              kind: 'heading',
              method: 'native',
              text: 'Pre-Operative Safety Verification Form',
            },
            {
              id: 'pf2',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Patient ID: PT-88412',
              formField: { label: 'Patient ID', value: 'PT-88412', origin: 'pdf' },
            },
            {
              id: 'pf3',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Procedure: Knee Arthroscopy',
              formField: { label: 'Procedure', value: 'Knee Arthroscopy', origin: 'pdf' },
            },
            {
              id: 'pf4',
              page: 1,
              kind: 'text',
              method: 'native',
              text: '[x] Informed consent signed by patient\n[ ] Prophylactic antibiotic administered within 60 min\n☑ Surgical site marked by attending surgeon',
            },
            {
              id: 'pf5',
              page: 1,
              kind: 'text',
              method: 'native',
              text: 'Allergies: ☑ None  ☐ Penicillin  ☐ Latex',
            },
          ],
        },
      ],
      graph: {
        stages: [],
        edges: [],
        issues: [],
        principles: [],
        principleEvidence: [],
        rows: [],
      },
    };

    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    const schema = validateKeyFindingsSchema(findings);
    assert.equal(schema.valid, true, schema.errors.join('; '));

    assert.ok(findings.documentArchetypes.includes('structured-form'));
    assert.equal(findings.processOverview.topology, 'checklist');

    const checkboxes = findings.requirementsInventory.extractedParameters.filter(
      (p) => p.kind === 'checkbox',
    );
    assert.ok(checkboxes.length >= 4, `Expected >=4 checkbox params, got ${checkboxes.length}`);
    assert.ok(
      checkboxes.some(
        (c) => c.label === 'Informed consent signed by patient' && c.value === 'Checked',
      ),
    );
    assert.ok(
      checkboxes.some(
        (c) =>
          c.label === 'Prophylactic antibiotic administered within 60 min' &&
          c.value === 'Unchecked',
      ),
    );
    assert.ok(
      checkboxes.some(
        (c) => c.label === 'Surgical site marked by attending surgeon' && c.value === 'Checked',
      ),
    );
    assert.ok(findings.supervisionCheckpoints.length >= 1);
    assert.equal(findings.faithfulness.exactCitationRate, 1.0);
  });

  it('(i) recovers nested 2-row headers, borderless bbox tables, and multi-page stitched tables with row-sum & cross-page column-sum checks', () => {
    const guide: DocumentGuide = {
      version: 1,
      sources: [
        {
          id: 'multi-tbl',
          name: 'Surgical-BOM-MultiPage.pdf',
          bytes: 6200,
          pages: 2,
          warnings: [],
          blocks: [
            // Multi-page BOM table spanning p.1 -> p.2 with running footer/header & repeated header row
            {
              id: 'mt1',
              page: 1,
              kind: 'table',
              method: 'native',
              text: 'Item\tQty\tUnit Cost\tLine Total',
              cells: ['Item', 'Qty', 'Unit Cost', 'Line Total'],
            },
            {
              id: 'mt2',
              page: 1,
              kind: 'table',
              method: 'native',
              text: 'Trocar Sleeve\t2\t50\t100',
              cells: ['Trocar Sleeve', '2', '50', '100'],
            },
            {
              id: 'mt3',
              page: 1,
              kind: 'table',
              method: 'native',
              text: 'Irrigation Tubing\t3\t25\t90', // Intentional row-sum error: 3 * 25 = 75 != 90
              cells: ['Irrigation Tubing', '3', '25', '90'],
            },
            {
              id: 'mt-footer',
              page: 1,
              kind: 'text',
              role: 'running-footer',
              method: 'native',
              text: 'Page 1 of 2',
            },
            {
              id: 'mt-header-p2',
              page: 2,
              kind: 'text',
              role: 'running-header',
              method: 'native',
              text: 'BOM Specification (Continued)',
            },
            {
              id: 'mt4-dup-hdr',
              page: 2,
              kind: 'table',
              method: 'native',
              text: 'Item\tQty\tUnit Cost\tLine Total',
              cells: ['Item', 'Qty', 'Unit Cost', 'Line Total'],
            },
            {
              id: 'mt5',
              page: 2,
              kind: 'table',
              method: 'native',
              text: 'Sterile Sheath\t1\t60\t60',
              cells: ['Sterile Sheath', '1', '60', '60'],
            },
            {
              id: 'mt6',
              page: 2,
              kind: 'table',
              method: 'native',
              text: 'Grand Total\t6\t—\t300', // Cross-page column-sum error: 100 + 90 + 60 = 250 != 300
              cells: ['Grand Total', '6', '—', '300'],
            },
          ],
        },
        {
          id: 'nested-borderless',
          name: 'Device-Spec-Sheet.pdf',
          bytes: 4100,
          pages: 1,
          warnings: [],
          blocks: [
            // Nested 2-row hierarchical table (pipe-delimited)
            {
              id: 'nb1',
              page: 1,
              kind: 'text',
              method: 'native',
              text:
                '| Parameter | Operating Range | | Unit |\n' +
                '| --- | --- | --- | --- |\n' +
                '| | Min | Max | |\n' +
                '| Thermal Chamber | 35 | 40 | °C |\n' +
                '| Fluid Pressure | 20 | 80 | mmHg |',
            },
            // Borderless positioned 3-column table (no cells, no tabs, no pipes — pure bbox alignment)
            { id: 'bl1', page: 1, kind: 'text', method: 'native', text: 'Channel', bbox: [0.05, 0.50, 0.25, 0.53] },
            { id: 'bl2', page: 1, kind: 'text', method: 'native', text: 'Nominal', bbox: [0.35, 0.50, 0.55, 0.53] },
            { id: 'bl3', page: 1, kind: 'text', method: 'native', text: 'Limit', bbox: [0.65, 0.50, 0.85, 0.53] },
            { id: 'bl4', page: 1, kind: 'text', method: 'native', text: 'Flow A', bbox: [0.05, 0.55, 0.25, 0.58] },
            { id: 'bl5', page: 1, kind: 'text', method: 'native', text: '150 mL', bbox: [0.35, 0.55, 0.55, 0.58] },
            { id: 'bl6', page: 1, kind: 'text', method: 'native', text: '<= 200 mL', bbox: [0.65, 0.55, 0.85, 0.58] },
            { id: 'bl7', page: 1, kind: 'text', method: 'native', text: 'Flow B', bbox: [0.05, 0.60, 0.25, 0.63] },
            { id: 'bl8', page: 1, kind: 'text', method: 'native', text: '75 mL', bbox: [0.35, 0.60, 0.55, 0.63] },
            { id: 'bl9', page: 1, kind: 'text', method: 'native', text: '<= 100 mL', bbox: [0.65, 0.60, 0.85, 0.63] },
          ],
        },
      ],
      graph: {
        stages: [],
        edges: [],
        issues: [],
        principles: [],
        principleEvidence: [],
        rows: [],
      },
    };

    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    const schema = validateKeyFindingsSchema(findings);
    assert.equal(schema.valid, true, schema.errors.join('; '));

    // Total 3 tables: 1 stitched multi-page BOM, 1 nested pipe table, 1 borderless bbox table
    assert.equal(findings.requirementsInventory.extractedTables.length, 3);

    const bomTbl = findings.requirementsInventory.extractedTables.find(
      (t) => t.sourceId === 'multi-tbl',
    )!;
    assert.deepEqual(bomTbl.pages, [1, 2]);
    assert.equal(bomTbl.rowCount, 5); // Header + 3 items + Grand Total (repeated header deduplicated!)
    assert.equal(bomTbl.arithmeticPassed, false);

    // Must catch BOTH row-sum (3 * 25 = 75 vs 90) and cross-page column-sum (100 + 90 + 60 = 250 vs 300)
    const rowFail = findings.anomaliesAndConflicts.arithmeticFailures.find(
      (f) => f.kind === 'row-sum',
    );
    const colFail = findings.anomaliesAndConflicts.arithmeticFailures.find(
      (f) => f.kind === 'column-sum',
    );
    assert.ok(rowFail, 'Expected row-sum failure for 3 * 25 != 90');
    assert.equal(rowFail.expectedValue, 75);
    assert.equal(rowFail.reportedValue, 90);
    assert.ok(colFail, 'Expected cross-page column-sum failure for 100 + 90 + 60 != 300');
    assert.equal(colFail.expectedValue, 250);
    assert.equal(colFail.reportedValue, 300);

    // Nested 2-row header flattened cleanly
    const nestedTbl = findings.requirementsInventory.extractedTables.find(
      (t) => t.sourceId === 'nested-borderless' && t.colCount === 4,
    )!;
    assert.ok(nestedTbl.headers.includes('Operating Range > Min'));
    assert.ok(nestedTbl.headers.includes('Operating Range > Max'));

    // Borderless bbox table recovered cleanly
    const borderlessTbl = findings.requirementsInventory.extractedTables.find(
      (t) => t.sourceId === 'nested-borderless' && t.colCount === 3,
    )!;
    assert.deepEqual(borderlessTbl.headers, ['Channel', 'Nominal', 'Limit']);
    assert.equal(borderlessTbl.rowCount, 3);

    // Markdown includes Recovered Tables section
    const md = formatKeyFindingsMarkdown(findings);
    assert.match(md, /### Recovered Tables/u);
    assert.match(md, /p\.1, p\.2/u);
  });

  it('(j) avoids false-positive conflicts on compatible target/bound specs, captures contraindications & pH tolerances, and syncs async NLI/embedder ledger', async () => {
    const sources: DocumentSource[] = [
      {
        id: 'spec-a',
        name: 'Operating-Manual.pdf',
        bytes: 1800,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'sa1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Maintain sample incubation chamber at 37 °C and buffer pH 7.2 ± 0.1 during assay.',
          },
          {
            id: 'sa2',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Reprocessing of disposable optical fibers is contraindicated due to sterility risk.',
          },
        ],
      },
      {
        id: 'spec-b',
        name: 'Safety-Ceiling.pdf',
        bytes: 1600,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'sb1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Sample incubation chamber temperature must not exceed 45 °C during assay.',
          },
        ],
      },
    ];

    const guide = assembleGuide(sources);
    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    assert.equal(validateKeyFindingsSchema(findings).valid, true);

    // 37 °C is mathematically consistent with <= 45 °C -> zero false-positive numeric contradiction!
    const numConflicts = findings.anomaliesAndConflicts.crossDocConflicts.filter(
      (c) => c.code === 'numeric-contradiction',
    );
    assert.equal(numConflicts.length, 0);

    // Passive contraindication captured in hazardsAndProhibitions
    assert.ok(
      findings.hazardsAndProhibitions.some((h) => h.category === 'contraindication'),
    );

    // Dimensionless tolerance pH 7.2 ± 0.1 preserved in quantitativeLimits
    assert.ok(
      findings.requirementsInventory.quantitativeLimits.some(
        (q) => q.parameter === 'ph' && q.constraint.tolerance === 0.1,
      ),
    );

    // Async path exercises BOTH embedder and nliVerifier and updates faithfulness counters
    let embedCalls = 0;
    const asyncReport = await generateKeyFindingsAsync(guide, {
      generatedAt: '2026-05-01T10:00:00.000Z',
      embedder: async (texts) => {
        embedCalls++;
        return texts.map(() => new Float32Array([1, 0, 0, 0]));
      },
      nliVerifier: async (_premise, hypothesis) =>
        /contraindicated/iu.test(hypothesis)
          ? { entailment: 0.05, neutral: 0.1, contradiction: 0.85 }
          : { entailment: 0.94, neutral: 0.04, contradiction: 0.02 },
    });
    assert.ok(embedCalls >= 1);
    assert.ok(asyncReport.faithfulness.blockedContradictedCount >= 1);
    assert.equal(validateKeyFindingsSchema(asyncReport).valid, true);
  });

  it('(k) flags step ordinal gaps, detects diagram-flow archetype, and rejects ungrounded claims in validateKeyFindingsSchema', () => {
    const guide = assembleGuide([
      {
        id: 'diag-1',
        name: 'Flow-Diagram.pdf',
        bytes: 2200,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'd1',
            page: 1,
            kind: 'diagram',
            method: 'native',
            stepNumber: 1,
            text: 'Step 1: Intake Check → Verify Patient Wristband',
          },
          {
            id: 'd2',
            page: 1,
            kind: 'diagram',
            method: 'native',
            stepNumber: 2,
            text: 'Step 2: Prep → Sterilize Field',
          },
          {
            id: 'd3',
            page: 1,
            kind: 'diagram',
            method: 'native',
            stepNumber: 4, // Skips Step 3!
            text: 'Step 4: Sign-Off → Archive Record',
          },
        ],
      },
    ]);

    const findings = generateKeyFindings(guide, { generatedAt: '2026-05-01T10:00:00.000Z' });
    assert.equal(validateKeyFindingsSchema(findings).valid, true);
    assert.ok(
      findings.documentArchetypes.includes('diagram-flow') ||
        findings.documentArchetypes.includes('mixed-bundle'),
    );
    assert.ok(
      findings.anomaliesAndConflicts.structuralAnomalies.some(
        (a) => a.targetId.endsWith(':step-gap') && a.summary.includes('3'),
      ),
    );

    // Mutate a copy to inject an ungrounded claim into objectiveAndScope.applicability -> validator catches it
    const tampered = structuredClone(findings);
    tampered.objectiveAndScope.applicability.push({
      id: 'bad-claim',
      text: 'Ungrounded applicability claim',
      verbatimQuotes: [],
      citations: [],
      assertionStatus: 'PRESENT',
      calibratedConfidence: 0.9,
      verification: {
        verdict: 'neutral',
        entailmentProbability: 0.5,
        exactSubstringVerified: false,
        numericUnitConsistent: true,
        polarityConsistent: true,
        guardrailAction: 'blocked',
        checkDetails: {
          matchedCitations: 0,
          totalCitations: 0,
          numericMismatches: [],
          lexicalCoverage: 0,
          phraseCoverage: 0,
          contrastConflicts: [],
        },
        notes: [],
      },
    });
    const invalidRes = validateKeyFindingsSchema(tampered);
    assert.equal(invalidRes.valid, false);
    assert.ok(invalidRes.errors.some((e) => e.includes('objectiveAndScope.applicability[0].citations')));
  });
});
