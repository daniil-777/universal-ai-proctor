import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Citation, DocumentGuide, DocumentSource } from '@cueveris/document-intelligence';
import { buildProcessGraph } from '@cueveris/document-intelligence/workflow';
import {
  formatKeyFindingsMarkdown,
  type DocumentKeyFindings,
  type VerificationStamp,
} from '@cueveris/document-intelligence/findings';
import type { ImportReceipt } from '@/lib/deviceGuide/useDeviceGuide';
import { ImportProgress } from './ImportProgress';
import { KeyFindingsBanner, KeyFindingsPanel } from './KeyFindingsPanel';
import { SourceInspector } from './SourceInspector';
import {
  extractBlockDiagnostics,
  extractPageDiagnostics,
  resolveKeyFindings,
  summarizeFindingsHighlights,
  type BlockWithDiagnostics,
} from './findingsBridge';

vi.mock('@cueveris/document-intelligence/formats', () => ({
  previewDocumentPage: vi.fn().mockResolvedValue(null),
  READER_LIMITS: { pages: 50, bytes: 24 * 1024 * 1024, lineChars: 6000 },
}));

vi.mock('@cueveris/document-intelligence/fields', () => ({
  analyzeDocumentFields: vi.fn(() => ({ fields: [], reviewCandidates: [] })),
}));

vi.mock('@/lib/deviceGuide/import', () => ({
  assetBase: () => 'http://127.0.0.1/document-readers/',
  getDeviceEngine: () => ({
    reviewPage: vi.fn(),
  }),
}));

vi.mock('@/lib/store', () => ({
  useApp: () => ({
    deviceGuide: {
      guide: null,
      original: () => undefined,
      edit: vi.fn().mockResolvedValue(undefined),
    },
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ENTAILED_STAMP: VerificationStamp = {
  verdict: 'entailed',
  entailmentProbability: 0.94,
  exactSubstringVerified: true,
  numericUnitConsistent: true,
  polarityConsistent: true,
  guardrailAction: 'passed',
  checkDetails: {
    matchedCitations: 1,
    totalCitations: 1,
    numericMismatches: [],
    lexicalCoverage: 0.92,
    phraseCoverage: 0.9,
    contrastConflicts: [],
  },
  notes: [],
};

function buildRichFindingsFixture(): DocumentKeyFindings {
  const citeSop1: Citation = {
    sourceId: 'src-sop',
    sourceName: 'sterilization-sop.pdf',
    page: 1,
    line: 4,
    start: 0,
    end: 63,
    method: 'native',
    blockId: 'b4',
    quote: 'Maintain autoclave temperature >= 121 C for at least 15 minutes.',
    bbox: [0.1, 0.2, 0.85, 0.28],
  };
  const citeHazard: Citation = {
    sourceId: 'src-sop',
    sourceName: 'sterilization-sop.pdf',
    page: 2,
    line: 7,
    start: 0,
    end: 62,
    method: 'native',
    blockId: 'b12',
    quote: 'DO NOT open the pressurized chamber before gauge reads 0 kPa.',
    bbox: [0.1, 0.4, 0.9, 0.48],
  };
  const citeTable: Citation = {
    sourceId: 'src-log',
    sourceName: 'batch-audit-log.pdf',
    page: 1,
    line: 9,
    start: 0,
    end: 41,
    method: 'ocr',
    blockId: 't2',
    quote: 'Total units: 110 (sum of rows 40 + 55 = 95)',
    bbox: [0.12, 0.52, 0.88, 0.62],
  };

  return {
    schemaVersion: 1,
    generatedAt: '2026-11-30T15:00:00.000Z',
    documentArchetypes: ['procedural-sop', 'tabular-spec'],
    executiveSummary: {
      headline: 'Steam sterilization protocol with critical pressure-release prohibition and batch audit mismatch',
      overview:
        'Supervise steam sterilization across 2 documents: enforce >= 121 C cycle thresholds and block premature chamber opening.',
      synthesisBullets: [
        {
          id: 'bullet-1',
          text: 'Maintain autoclave temperature >= 121 C for at least 15 minutes before unloading.',
          verbatimQuotes: [citeSop1.quote],
          citations: [citeSop1],
          assertionStatus: 'PRESENT_MANDATORY',
          calibratedConfidence: 0.91,
          verification: ENTAILED_STAMP,
        },
      ],
      documents: [
        {
          sourceId: 'src-sop',
          sourceName: 'sterilization-sop.pdf',
          pages: 2,
          blocks: 18,
          detectedArchetype: 'procedural-sop',
          cascadeTiersUsed: ['tier1-native-spatial'],
          qualityGrade: 'high',
          estimatedCer: 0.01,
          stagesContributed: 2,
          fieldsExtracted: 3,
          tablesRecovered: 0,
          prohibitionsFound: 1,
          anomaliesDetected: 0,
          highlights: [],
        },
        {
          sourceId: 'src-log',
          sourceName: 'batch-audit-log.pdf',
          pages: 1,
          blocks: 12,
          detectedArchetype: 'tabular-spec',
          cascadeTiersUsed: ['tier2-ocr-modular'],
          qualityGrade: 'degraded',
          estimatedCer: 0.14,
          stagesContributed: 0,
          fieldsExtracted: 2,
          tablesRecovered: 1,
          prohibitionsFound: 0,
          anomaliesDetected: 1,
          highlights: [],
        },
      ],
    },
    objectiveAndScope: {
      objectives: [
        {
          id: 'obj-1',
          text: 'Ensure complete surgical instrument sterilization with zero unverified cycles.',
          verbatimQuotes: [citeSop1.quote],
          citations: [citeSop1],
          assertionStatus: 'PRESENT_MANDATORY',
          calibratedConfidence: 0.89,
          verification: ENTAILED_STAMP,
        },
      ],
      applicability: [],
      preconditions: [],
      targetArtifacts: ['Sterilized instrument tray'],
      exclusionsAndContext: [],
      documentMetadata: [],
    },
    processOverview: {
      objective: [],
      scope: [],
      exclusionsAndContext: [],
      topology: 'linear',
      estimatedComplexity: {
        stageCount: 2,
        gateCount: 3,
        branchCount: 0,
        cycleCount: 0,
        thresholdCount: 1,
        prohibitionCount: 1,
        score: 'moderate',
      },
      coverage: {
        documentCount: 2,
        totalPages: 3,
        totalBlocks: 30,
        citedBlockRatio: 0.72,
        stageCoverageRatio: 1,
        criteriaCoverageRatio: 1,
        tablesRecovered: 1,
        fieldsExtracted: 5,
        entityCount: 4,
      },
    },
    supervisionCheckpoints: [
      {
        id: 'cp-1',
        stageId: 'stage-1',
        orderIndex: 0,
        title: 'Run steam sterilization cycle',
        riskTier: 'critical',
        summary: {
          id: 'cp-1-sum',
          text: 'Verify chamber reaches >= 121 C and holds for 15 minutes.',
          verbatimQuotes: [citeSop1.quote],
          citations: [citeSop1],
          assertionStatus: 'PRESENT_MANDATORY',
          calibratedConfidence: 0.91,
          verification: ENTAILED_STAMP,
        },
        criteriaTree: {
          stageId: 'stage-1',
          stageTitle: 'Run steam sterilization cycle',
          leafCount: 2,
          mandatoryCount: 2,
          hasQuantitativeThresholds: true,
          hasProhibitionGuards: true,
          root: {
            kind: 'gate',
            nodeType: 'AND',
            id: 'gate-root',
            operator: 'AND',
            label: 'All sterilization pass criteria',
            children: [
              {
                kind: 'leaf',
                nodeType: 'THRESHOLD',
                id: 'leaf-temp',
                stageId: 'stage-1',
                label: 'Autoclave temperature threshold',
                category: 'quantitative-threshold',
                assertionStatus: 'PRESENT_MANDATORY',
                mandatory: true,
                quantitative: {
                  raw: '>= 121 C',
                  comparator: '>=',
                  value: 121,
                  unit: 'C',
                  canonicalValue: 121,
                  canonicalUnit: '°C',
                  dimension: 'temperature',
                  parameter: 'Chamber temperature',
                },
                verbatimQuote: citeSop1.quote,
                citations: [citeSop1],
                calibratedConfidence: 0.92,
              },
              {
                kind: 'gate',
                nodeType: 'NOT',
                id: 'gate-not',
                operator: 'NOT',
                label: 'Prohibition guard',
                children: [
                  {
                    kind: 'leaf',
                    nodeType: 'LEAF_CHECK',
                    id: 'leaf-no-open',
                    stageId: 'stage-1',
                    label: 'Open pressurized chamber before 0 kPa',
                    category: 'prohibition-absent',
                    assertionStatus: 'NEGATED_PROHIBITED',
                    mandatory: true,
                    verbatimQuote: citeHazard.quote,
                    citations: [citeHazard],
                    calibratedConfidence: 0.95,
                  },
                ],
              },
            ],
          },
        },
        observableVisualCues: ['Digital thermometer >= 121 C', 'Pressure gauge at 0 kPa'],
        timingWindow: {
          raw: '15 minutes',
          canonicalSeconds: 900,
          citations: [citeSop1],
        },
        quantitativeThresholds: [],
        requiredTools: ['Autoclave / Sterilizer'],
        requiredActors: ['Sterile Technician'],
        calibratedConfidence: 0.91,
        hitlRequired: true,
        citations: [citeSop1],
      },
    ],
    hazardsAndProhibitions: [
      {
        id: 'haz-1',
        text: citeHazard.quote,
        verbatimQuotes: [citeHazard.quote],
        citations: [citeHazard],
        assertionStatus: 'NEGATED_PROHIBITED',
        calibratedConfidence: 0.95,
        verification: ENTAILED_STAMP,
        severity: 'critical',
        category: 'prohibition',
        appliesToStageIds: ['stage-1'],
        conditionGuard: 'Before chamber gauge reads 0 kPa',
        prohibitedActionOrItem: 'Open the pressurized chamber before depressurization',
        collidesWithActiveStageIds: ['stage-2'],
        reasonCodes: [
          {
            code: 'PROHIBITION_COLLISION',
            label: 'Overlaps unloading stage',
            contribution: -0.62,
            direction: 'negative',
          },
        ],
      },
    ],
    requirementsInventory: {
      actorsAndRoles: [
        {
          id: 'actor-1',
          canonicalName: 'Sterile Technician',
          aliases: ['Technician'],
          sourceIds: ['src-sop'],
          stageIds: ['stage-1'],
          citations: [citeSop1],
        },
      ],
      equipmentAndMaterials: [
        {
          id: 'eq-1',
          canonicalName: 'Autoclave / Sterilizer',
          aliases: ['Steam sterilizer'],
          sourceIds: ['src-sop'],
          stageIds: ['stage-1'],
          citations: [citeSop1],
        },
      ],
      preconditions: [],
      quantitativeLimits: [
        {
          id: 'ql-1',
          parameter: 'Chamber temperature',
          constraint: {
            raw: '>= 121 C',
            comparator: '>=',
            value: 121,
            unit: 'C',
            canonicalValue: 121,
            canonicalUnit: '°C',
            dimension: 'temperature',
          },
          stageIds: ['stage-1'],
          assertionStatus: 'PRESENT_MANDATORY',
          citations: [citeSop1],
        },
      ],
      extractedParameters: [
        {
          label: 'Cycle ID',
          value: 'ST-204',
          kind: 'field',
          sourceId: 'src-log',
          sourceName: 'batch-audit-log.pdf',
          page: 1,
          calibratedConfidence: 0.88,
          citations: [citeTable],
        },
      ],
      extractedTables: [
        {
          tableId: 'tbl-1',
          sourceId: 'src-log',
          sourceName: 'batch-audit-log.pdf',
          pages: [1],
          headers: ['Tray', 'Units'],
          rowCount: 3,
          colCount: 2,
          arithmeticPassed: false,
          citations: [citeTable],
        },
      ],
    },
    anomaliesAndConflicts: {
      crossDocConflicts: [
        {
          id: 'conf-1',
          code: 'numeric-contradiction',
          severity: 'error',
          message: 'Cycle hold duration differs: 15 min in SOP vs 10 min in batch log.',
          stageIds: ['stage-1'],
          citations: [citeSop1, citeTable],
        },
      ],
      arithmeticFailures: [
        {
          tableId: 'tbl-1',
          sourceId: 'src-log',
          kind: 'column-sum',
          summaryRowIndex: 2,
          colIndex: 1,
          label: 'Units total',
          expectedValue: 95,
          reportedValue: 110,
          delta: 15,
          passed: false,
          citations: [citeTable],
        },
      ],
      structuralAnomalies: [
        {
          id: 'anom-1',
          targetKind: 'page',
          targetId: 'src-log:p1',
          sourceId: 'src-log',
          page: 1,
          anomalyScore: 0.81,
          severity: 'critical',
          summary: 'Degraded OCR scan quality detected on batch audit log.',
          topAttributions: [
            {
              feature: 'estimatedCer',
              importance: 0.58,
              zScore: 3.1,
              message: 'Elevated estimated character error rate (14%).',
            },
          ],
          citations: [citeTable],
        },
      ],
    },
    hitlChecklist: [
      {
        id: 'hitl-low',
        priority: 'medium',
        category: 'ocr-degradation',
        title: 'Verify OCR digits on batch log',
        actionRequired: 'Check scanned table totals against paper ledger.',
        expectedRisk: 0.42,
        calibratedProbability: 0.64,
        route: 'hitl-review',
        reasonCodes: [
          {
            code: 'OCR_CER_ELEVATED',
            label: 'OCR CER above threshold',
            contribution: -0.35,
            direction: 'negative',
          },
        ],
        affectedStageIds: [],
        citations: [citeTable],
      },
      {
        id: 'hitl-crit',
        priority: 'critical',
        category: 'prohibition-collision',
        title: 'Resolve pressurized door prohibition collision',
        actionRequired: 'Confirm 0 kPa depressurization gate before unloading stage.',
        expectedRisk: 0.91,
        calibratedProbability: 0.54,
        route: 'abstain',
        reasonCodes: [
          {
            code: 'PROHIBITION_COLLISION',
            label: 'Negated hazard overlaps active stage',
            contribution: -0.78,
            direction: 'negative',
          },
        ],
        affectedStageIds: ['stage-1', 'stage-2'],
        citations: [citeHazard],
      },
    ],
    proctorStrategy: {
      monitoringMode: 'strict-gated',
      supervisionPlanNarrative:
        'Apply strict gated proctoring: confirm >= 121 C cycle criteria and block chamber access until gauge reaches 0 kPa.',
      preSessionReadinessGates: [],
      criticalWatchpoints: [
        {
          cue: 'Pressure gauge reading 0 kPa before latch release',
          stageIds: ['stage-1'],
          category: 'measurement',
          citations: [citeHazard],
        },
      ],
      mandatorySequenceInvariants: [],
      timingWindows: [
        {
          stageId: 'stage-1',
          stageTitle: 'Run steam sterilization cycle',
          raw: '15 minutes',
          canonicalSeconds: 900,
          citations: [citeSop1],
        },
      ],
      escalationAndStopConditions: [
        {
          id: 'esc-1',
          severity: 'stop-work',
          trigger: 'Operator reaches for chamber latch while pressurized',
          recommendedAction: 'Halt unloading immediately and alert supervisor.',
          stageIds: ['stage-1'],
          citations: [citeHazard],
        },
      ],
    },
    faithfulness: {
      totalClaimsEvaluated: 10,
      entailedCount: 9,
      partialCount: 1,
      downgradedToVerbatimCount: 0,
      blockedContradictedCount: 0,
      exactCitationRate: 1,
      meanEntailmentProbability: 0.93,
      zeroUngroundedClaims: true,
    },
    pipelineTelemetry: {
      overallCalibratedConfidence: 0.87,
      overallQualityGrade: 'medium',
      routingBreakdown: { autoAccept: 4, hitlReview: 1, abstain: 1 },
      cascadeTiersUsed: ['tier1-native-spatial', 'tier2-ocr-modular'],
      deterministicValidation: {
        passed: 6,
        failed: 1,
        checks: [
          { name: 'Citation UTF-16 grounding', passed: true, detail: '100% matched' },
          { name: 'Table arithmetic audit', passed: false, detail: '1 column-sum mismatch' },
        ],
      },
      processingTimeMs: 14.2,
    },
  };
}

describe('KeyFindingsPanel', () => {
  it('renders all grounded brief sections, Boolean criteria trees, hazards, Local-DIFFI anomalies, HITL queue, and interactive provenance', async () => {
    const findings = buildRichFindingsFixture();
    const inspect = vi.fn();
    const onSelectStage = vi.fn();

    render(
      <KeyFindingsPanel
        findings={findings}
        inspect={inspect}
        onSelectStage={onSelectStage}
        availableStageIds={new Set(['stage-1', 'stage-2'])}
      />,
    );

    // Executive summary & KPI metrics
    expect(screen.getByRole('region', { name: 'Key findings and proctor supervision brief' })).toBeVisible();
    expect(screen.getByText(/2 docs · 3 pgs/)).toBeVisible();
    expect(screen.getByText('87%')).toBeVisible();
    expect(screen.getByText(/95% entailed/)).toBeVisible();
    expect(screen.getByText('0 ungrounded')).toBeVisible();
    expect(screen.getByText('Medium quality')).toBeVisible();

    // High-risk negated prohibition callout
    expect(screen.getByText('DO NOT · PROHIBITED')).toBeVisible();
    expect(screen.getByText('Open the pressurized chamber before depressurization')).toBeVisible();
    expect(screen.getByText(/Collides with stage-2/)).toBeVisible();

    // Proctor supervision strategy
    expect(screen.getByText('Mode: Strict gated')).toBeVisible();
    expect(screen.getByText(/Pressure gauge reading 0 kPa before latch release/)).toBeVisible();
    expect(screen.getByText(/Halt unloading immediately and alert supervisor/)).toBeVisible();

    // Boolean Criteria Decision Tree gates & thresholds
    expect(screen.getByText('AND')).toBeVisible();
    expect(screen.getByText('NOT')).toBeVisible();
    expect(screen.getByText('All sterilization pass criteria')).toBeVisible();
    expect(screen.getByText('Autoclave temperature threshold')).toBeVisible();

    // Requirements inventory & table arithmetic audit
    expect(screen.getByText('Autoclave / Sterilizer')).toBeVisible();
    expect(screen.getByText('Sterile Technician')).toBeVisible();
    expect(screen.getByText('Arithmetic mismatch')).toBeVisible();

    // Anomalies (Local-DIFFI), cross-doc conflicts & prioritized HITL queue
    expect(screen.getByText(/Cycle hold duration differs/)).toBeVisible();
    expect(screen.getByText('estimatedCer')).toBeVisible();
    expect(screen.getByText(/58% weight · z=3.1/)).toBeVisible();
    expect(screen.getByText('Resolve pressurized door prohibition collision')).toBeVisible();
    expect(screen.getByText('Negated hazard overlaps active stage')).toBeVisible();

    // Clicking a source citation chip opens SourceInspector with exact source/page/blockId
    const hazardCite = screen
      .getAllByRole('button', { name: /sterilization-sop\.pdf · p\.2/i })[0];
    fireEvent.click(hazardCite);
    expect(inspect).toHaveBeenCalledWith({
      sourceId: 'src-sop',
      page: 2,
      blockId: 'b12',
    });

    // Clicking View stage selects the matching workspace stage
    fireEvent.click(screen.getByRole('button', { name: /View stage/i }));
    expect(onSelectStage).toHaveBeenCalledWith('stage-1');

    // Section filter tab narrows view to Hazards only
    fireEvent.click(screen.getByRole('tab', { name: /Hazards & Do NOT/i }));
    expect(screen.getByText('Open the pressurized chamber before depressurization')).toBeVisible();
    expect(screen.queryByText('All sterilization pass criteria')).toBeNull();
  });

  it('copies and exports the formatted Markdown Proctor Supervision Brief offline', async () => {
    const findings = buildRichFindingsFixture();
    const expectedMarkdown = formatKeyFindingsMarkdown(findings);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const createObjectURL = vi.fn(() => 'blob:mock-brief');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<KeyFindingsPanel findings={findings} inspect={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy brief' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expectedMarkdown));
    expect(screen.getByRole('button', { name: 'Copied brief' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Export brief (.md)' }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('synthesizes grounded Key Findings for a zero-stage non-procedural policy document without dead-ending', () => {
    const policySource: DocumentSource = {
      id: 'policy-1',
      name: 'cold-chain-policy.txt',
      bytes: 420,
      pages: 1,
      warnings: [],
      blocks: [
        {
          id: 'b1',
          page: 1,
          kind: 'heading',
          method: 'native',
          text: 'Cold Chain Storage Compliance Policy',
        },
        {
          id: 'b2',
          page: 1,
          kind: 'text',
          method: 'native',
          text: 'Biologic vials must remain between 2 C and 8 C during transport and receiving.',
        },
        {
          id: 'b3',
          page: 1,
          kind: 'text',
          method: 'native',
          text: 'Do NOT freeze biologic vials or expose them to temperatures above 8 C.',
        },
        {
          id: 'b4',
          page: 1,
          kind: 'text',
          method: 'native',
          text: 'Quality inspector must verify calibrated thermometer readout on delivery.',
        },
      ],
    };

    const guide: DocumentGuide = {
      version: 1,
      sources: [policySource],
      graph: buildProcessGraph([policySource]),
    };
    expect(guide.graph.stages).toHaveLength(0);

    const findings = resolveKeyFindings(guide);
    expect(findings).not.toBeNull();
    expect(findings!.faithfulness.zeroUngroundedClaims).toBe(true);

    render(<KeyFindingsPanel findings={findings!} inspect={vi.fn()} prominent />);
    expect(screen.getByRole('region', { name: 'Key findings and proctor supervision brief' })).toBeVisible();
    expect(screen.getByText(/1 doc · 1 pg/)).toBeVisible();
    expect(screen.getAllByText(/Non-procedural/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/DO NOT · PROHIBITED/i).length).toBeGreaterThan(0);
  });

  it('renders KeyFindingsBanner with headline and metrics', () => {
    const findings = buildRichFindingsFixture();
    render(<KeyFindingsBanner findings={findings} targetId="brief-section" />);
    expect(screen.getByRole('region', { name: 'Proctor supervision brief overview' })).toBeVisible();
    expect(screen.getByText(/87% confidence/)).toBeVisible();
    expect(screen.getByText(/1 hazard \/ Do NOT/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Open brief/i })).toBeVisible();
  });

  it('dedupes same-line citations and distinguishes multi-line citations on the same page with line numbers', () => {
    const findings = buildRichFindingsFixture();
    const baseCite = findings.supervisionCheckpoints[0].citations[0];
    findings.supervisionCheckpoints[0].citations = [
      { ...baseCite, blockId: 'b4', line: 4, quote: 'Line 4 quote' },
      { ...baseCite, blockId: 'b4-dup', line: 4, quote: 'Duplicate line 4 cell' },
      { ...baseCite, blockId: 'b9', line: 9, quote: 'Line 9 quote' },
    ];

    render(<KeyFindingsPanel findings={findings} inspect={vi.fn()} />);

    const cpCard = screen.getByRole('article', { name: /Checkpoint 1:/i });
    const citeGroup = cpCard.querySelector(':scope > .kf-cite-list');
    expect(citeGroup).not.toBeNull();
    const chips = Array.from(citeGroup!.querySelectorAll('.kf-cite-chip')).map((el) =>
      el.textContent?.trim(),
    );
    expect(chips).toEqual([
      'sterilization-sop.pdf · p.1, l.4',
      'sterilization-sop.pdf · p.1, l.9',
    ]);
  });
});

describe('ImportProgress highlights & SourceInspector block diagnostics bridge', () => {
  it('renders compact Key Findings chips on completed receipts without altering Extracted stage titles', () => {
    const findings = buildRichFindingsFixture();
    const highlights = summarizeFindingsHighlights(findings);
    const receipt: ImportReceipt = {
      outcome: 'complete',
      files: [{ name: 'sterilization-sop.pdf', pages: 2, blocks: 18, added: true }],
      selected: 1,
      phases: ['reading', 'extracted', 'structuring', 'ready'],
      stages: [{ id: 'stage-1', title: 'Run steam sterilization cycle' }],
    };

    render(
      <ImportProgress
        receipt={receipt}
        progress={null}
        cancel={vi.fn()}
        compact={false}
        findingsHighlights={highlights}
      />,
    );

    const stageList = screen.getByRole('list', { name: 'Extracted stage titles' });
    expect(stageList).toHaveTextContent('Run steam sterilization cycle');
    expect(screen.getByLabelText('Key findings summary')).toHaveTextContent('1 checkpoint');
    expect(screen.getByLabelText('Key findings summary')).toHaveTextContent('1 hazard');
    expect(screen.getByLabelText('Key findings summary')).toHaveTextContent('2 HITL reviews');
  });

  it('extracts assertion status, calibrated confidence, anomalies, conflicts, and reason codes per block and omits absent blocks', () => {
    const findings = buildRichFindingsFixture();
    const source: DocumentSource = {
      id: 'src-sop',
      name: 'sterilization-sop.pdf',
      bytes: 512,
      pages: 2,
      warnings: [],
      blocks: [
        { id: 'b4', page: 1, kind: 'text', method: 'native', text: 'Maintain autoclave temperature >= 121 C.' },
        { id: 'b12', page: 2, kind: 'text', method: 'native', text: 'DO NOT open pressurized chamber.' },
        { id: 'b99', page: 1, kind: 'text', method: 'native', text: 'Document footer page 1.' },
      ],
    };

    const hazardDiag = extractBlockDiagnostics(source, 2, source.blocks[1], findings);
    expect(hazardDiag).not.toBeNull();
    expect(hazardDiag!.assertionLabel).toBe('Prohibited');
    expect(hazardDiag!.calibratedConfidence).toBeGreaterThan(0.5);
    expect(hazardDiag!.reasonCodes.some((r) => r.code === 'PROHIBITION_COLLISION')).toBe(true);

    const mandatoryDiag = extractBlockDiagnostics(source, 1, source.blocks[0], findings);
    expect(mandatoryDiag).not.toBeNull();
    expect(mandatoryDiag!.assertionLabel).toBe('Mandatory');
    expect(mandatoryDiag!.conflicts.some((c) => c.code === 'numeric-contradiction')).toBe(true);

    // Unreferenced block gracefully returns null
    expect(extractBlockDiagnostics(source, 1, source.blocks[2], findings)).toBeNull();

    // Direct block annotations support Conditional & Historical badges too
    const conditionalBlock: BlockWithDiagnostics = {
      id: 'b-cond',
      page: 1,
      kind: 'text',
      method: 'native',
      text: 'If pressure fluctuates, pause and inspect valve.',
      assertionStatus: 'CONDITIONAL_POSSIBLE',
      calibratedConfidence: 0.78,
    };
    expect(extractBlockDiagnostics(source, 1, conditionalBlock, null)?.assertionLabel).toBe('Conditional');

    const historicalBlock: BlockWithDiagnostics = {
      id: 'b-hist',
      page: 1,
      kind: 'text',
      method: 'native',
      text: 'Previous revision 2023 used a 10 minute cycle.',
      assertionStatus: 'HISTORICAL_CONTEXT',
    };
    expect(extractBlockDiagnostics(source, 1, historicalBlock, null)?.assertionLabel).toBe('Historical');

    const pageDiag = extractPageDiagnostics(
      { ...source, id: 'src-log', name: 'batch-audit-log.pdf', pages: 1 },
      1,
      findings,
    );
    expect(pageDiag?.qualityGrade).toBe('degraded');
    expect(pageDiag?.pageAnomalies).toHaveLength(1);
  });

  it('renders calibrated confidence, assertion badges, anomaly attributions, and reason codes in SourceInspector while preserving a single status role', () => {
    const findings = buildRichFindingsFixture();
    const source: DocumentSource = {
      id: 'src-sop',
      name: 'sterilization-sop.pdf',
      bytes: 512,
      pages: 2,
      warnings: [],
      blocks: [
        { id: 'b12', page: 2, kind: 'text', method: 'native', text: 'DO NOT open pressurized chamber.' },
        { id: 'b99', page: 2, kind: 'text', method: 'native', text: 'Unannotated footer line.' },
      ],
    };

    render(
      <SourceInspector
        source={source}
        location={{ sourceId: 'src-sop', page: 2, blockId: 'b12' }}
        findings={findings}
        close={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeVisible();
    // Playwright contract: dialog must keep strictly one role="status" element
    expect(screen.getAllByRole('status')).toHaveLength(1);

    const diagPanel = screen.getByRole('region', { name: 'Block pipeline diagnostics' });
    expect(diagPanel).toHaveTextContent('Prohibited');
    expect(diagPanel).toHaveTextContent(/Calibrated confidence \d+%/);
    expect(diagPanel).toHaveTextContent('Overlaps unloading stage');

    // Selecting a block without diagnostics gracefully omits the panel
    fireEvent.click(screen.getByRole('button', { name: /Unannotated footer line/i }));
    expect(screen.queryByRole('region', { name: 'Block pipeline diagnostics' })).toBeNull();
  });
});
