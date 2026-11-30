import type { Citation, DocumentBlock, DocumentGuide, DocumentSource } from '@cueveris/document-intelligence';
import {
  generateKeyFindings,
  type AssertionStatus,
  type CriteriaTreeNode,
  type DocumentKeyFindings,
  type QualityGrade,
  type ReasonCode,
} from '@cueveris/document-intelligence/findings';

/**
 * Structural extension for guides enriched by Layer 1–5 pipeline integration.
 * Keeps frontend decoupled from whether `keyFindings` or `pipelineDiagnostics`
 * are pre-attached on `DocumentGuide` or synthesized lazily on demand.
 */
export type GuideWithDiagnostics = DocumentGuide & {
  keyFindings?: DocumentKeyFindings;
  pipelineDiagnostics?: Record<string, unknown>;
};

/** Optional ML/DL diagnostics that may be attached directly to a `DocumentBlock`. */
export type BlockWithDiagnostics = DocumentBlock & {
  calibratedConfidence?: number;
  assertionStatus?: AssertionStatus;
  anomalyScore?: number;
  reasonCodes?: readonly ReasonCode[];
};

export interface KeyFindingsHighlights {
  checkpoints: number;
  hazards: number;
  hitlCount: number;
  conflictsAndAnomalies: number;
  calibratedConfidence: number;
  qualityGrade: QualityGrade;
  exactCitationRate: number;
}

export type AssertionBadgeLabel = 'Mandatory' | 'Prohibited' | 'Conditional' | 'Historical';

export interface BlockAnomalySummary {
  id: string;
  severity: 'critical' | 'high' | 'medium';
  score: number;
  summary: string;
  attributions: {
    feature: string;
    importance: number;
    zScore: number;
    message: string;
  }[];
}

export interface BlockConflictSummary {
  id: string;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface BlockDiagnostics {
  calibratedConfidence?: number;
  assertionStatus?: AssertionStatus;
  assertionLabel?: AssertionBadgeLabel;
  anomalies: BlockAnomalySummary[];
  conflicts: BlockConflictSummary[];
  reasonCodes: ReasonCode[];
}

export interface PageDiagnosticsSummary {
  qualityGrade?: QualityGrade;
  estimatedCer?: number;
  detectedArchetype?: string;
  cascadeTiersUsed: string[];
  pageAnomalies: BlockAnomalySummary[];
}

const findingsCache = new WeakMap<DocumentGuide, DocumentKeyFindings>();

/**
 * Return precomputed `guide.keyFindings` if attached by the pipeline, otherwise
 * synthesize and memoize via `generateKeyFindings(guide)`.
 */
export function resolveKeyFindings(guide: DocumentGuide | null | undefined): DocumentKeyFindings | null {
  if (!guide || !Array.isArray(guide.sources) || guide.sources.length === 0) return null;
  const enriched = guide as GuideWithDiagnostics;
  if (enriched.keyFindings && enriched.keyFindings.schemaVersion === 1) {
    return enriched.keyFindings;
  }
  const cached = findingsCache.get(guide);
  if (cached) return cached;
  try {
    const generated = generateKeyFindings(guide);
    findingsCache.set(guide, generated);
    return generated;
  } catch {
    return null;
  }
}

export function summarizeFindingsHighlights(
  findings: DocumentKeyFindings | null | undefined,
): KeyFindingsHighlights | null {
  if (!findings) return null;
  const conflictsAndAnomalies =
    findings.anomaliesAndConflicts.crossDocConflicts.length +
    findings.anomaliesAndConflicts.arithmeticFailures.length +
    findings.anomaliesAndConflicts.structuralAnomalies.length;
  return {
    checkpoints: findings.supervisionCheckpoints.length,
    hazards: findings.hazardsAndProhibitions.length,
    hitlCount: findings.hitlChecklist.length,
    conflictsAndAnomalies,
    calibratedConfidence: findings.pipelineTelemetry.overallCalibratedConfidence,
    qualityGrade: findings.pipelineTelemetry.overallQualityGrade,
    exactCitationRate: findings.faithfulness.exactCitationRate,
  };
}

export function formatAssertionLabel(status?: AssertionStatus): AssertionBadgeLabel | undefined {
  switch (status) {
    case 'PRESENT_MANDATORY':
      return 'Mandatory';
    case 'NEGATED_PROHIBITED':
      return 'Prohibited';
    case 'CONDITIONAL_POSSIBLE':
      return 'Conditional';
    case 'HISTORICAL_CONTEXT':
      return 'Historical';
    default:
      return undefined;
  }
}

const ASSERTION_PRIORITY: Record<AssertionStatus, number> = {
  NEGATED_PROHIBITED: 4,
  CONDITIONAL_POSSIBLE: 3,
  HISTORICAL_CONTEXT: 2,
  PRESENT_MANDATORY: 1,
  PRESENT: 0,
};

function pickHigherAssertion(current: AssertionStatus | undefined, next: AssertionStatus | undefined): AssertionStatus | undefined {
  if (!next) return current;
  if (!current) return next;
  return ASSERTION_PRIORITY[next] > ASSERTION_PRIORITY[current] ? next : current;
}

function citesBlock(citations: readonly Citation[] | undefined, sourceId: string, blockId: string): boolean {
  if (!citations?.length) return false;
  return citations.some((cite) => cite.sourceId === sourceId && cite.blockId === blockId);
}

function walkCriteriaTreeForBlock(
  node: CriteriaTreeNode,
  sourceId: string,
  blockId: string,
  onMatch: (status: AssertionStatus, confidence: number) => void,
): void {
  if (node.kind === 'gate') {
    for (const child of node.children) {
      walkCriteriaTreeForBlock(child, sourceId, blockId, onMatch);
    }
    return;
  }
  if (citesBlock(node.citations, sourceId, blockId)) {
    onMatch(node.assertionStatus, node.calibratedConfidence);
  }
}

function addReasonCodes(target: Map<string, ReasonCode>, codes: readonly ReasonCode[] | undefined): void {
  if (!codes?.length) return;
  for (const code of codes) {
    if (!target.has(code.code)) {
      target.set(code.code, code);
    }
  }
}

/**
 * Aggregate block-level calibrated confidence, assertion polarity, anomalies,
 * cross-document/arithmetic conflicts, and feature-attribution reason codes
 * from direct block annotations and `DocumentKeyFindings`.
 * Returns `null` when no ML/DL diagnostic metadata applies to this block.
 */
export function extractBlockDiagnostics(
  source: DocumentSource,
  page: number,
  block: DocumentBlock,
  findings: DocumentKeyFindings | null | undefined,
): BlockDiagnostics | null {
  const extended = block as BlockWithDiagnostics;
  let assertionStatus: AssertionStatus | undefined = extended.assertionStatus;
  const confidences: number[] = [];
  if (typeof extended.calibratedConfidence === 'number' && Number.isFinite(extended.calibratedConfidence)) {
    confidences.push(extended.calibratedConfidence);
  }

  const anomalies = new Map<string, BlockAnomalySummary>();
  const conflicts = new Map<string, BlockConflictSummary>();
  const reasonCodes = new Map<string, ReasonCode>();

  addReasonCodes(reasonCodes, extended.reasonCodes);

  if (typeof extended.anomalyScore === 'number' && extended.anomalyScore >= 0.55) {
    anomalies.set(`block-${block.id}`, {
      id: `block-${block.id}`,
      severity: extended.anomalyScore >= 0.75 ? 'critical' : extended.anomalyScore >= 0.65 ? 'high' : 'medium',
      score: extended.anomalyScore,
      summary: 'Elevated anomaly score on this block.',
      attributions: [],
    });
  }

  if (findings) {
    // Hazards & prohibitions (highest priority for assertion status)
    for (const hazard of findings.hazardsAndProhibitions) {
      if (citesBlock(hazard.citations, source.id, block.id)) {
        assertionStatus = pickHigherAssertion(assertionStatus, hazard.assertionStatus);
        confidences.push(hazard.calibratedConfidence);
        addReasonCodes(reasonCodes, hazard.reasonCodes);
      }
    }

    // Supervision checkpoints and Boolean criteria leaves
    for (const cp of findings.supervisionCheckpoints) {
      if (citesBlock(cp.citations, source.id, block.id) || citesBlock(cp.summary.citations, source.id, block.id)) {
        assertionStatus = pickHigherAssertion(assertionStatus, cp.summary.assertionStatus);
        confidences.push(cp.calibratedConfidence);
        addReasonCodes(reasonCodes, cp.summary.reasonCodes);
      }
      walkCriteriaTreeForBlock(cp.criteriaTree.root, source.id, block.id, (status, conf) => {
        assertionStatus = pickHigherAssertion(assertionStatus, status);
        confidences.push(conf);
      });
    }

    // Verified claims across summary & scope
    const claimLists = [
      findings.executiveSummary.synthesisBullets,
      findings.objectiveAndScope.objectives,
      findings.objectiveAndScope.applicability,
      findings.objectiveAndScope.preconditions,
      findings.objectiveAndScope.exclusionsAndContext,
      findings.requirementsInventory.preconditions,
      findings.proctorStrategy.preSessionReadinessGates,
      findings.proctorStrategy.mandatorySequenceInvariants,
    ];
    for (const list of claimLists) {
      for (const claim of list) {
        if (citesBlock(claim.citations, source.id, block.id)) {
          assertionStatus = pickHigherAssertion(assertionStatus, claim.assertionStatus);
          confidences.push(claim.calibratedConfidence);
          addReasonCodes(reasonCodes, claim.reasonCodes);
        }
      }
    }

    // Quantitative limits
    for (const limit of findings.requirementsInventory.quantitativeLimits) {
      if (citesBlock(limit.citations, source.id, block.id)) {
        assertionStatus = pickHigherAssertion(assertionStatus, limit.assertionStatus);
      }
    }

    // Extracted form/metadata parameters
    for (const param of findings.requirementsInventory.extractedParameters) {
      if (citesBlock(param.citations, source.id, block.id)) {
        confidences.push(param.calibratedConfidence);
      }
    }

    // Cross-document & polarity conflicts
    for (const conflict of findings.anomaliesAndConflicts.crossDocConflicts) {
      if (citesBlock(conflict.citations, source.id, block.id)) {
        conflicts.set(conflict.id, {
          id: conflict.id,
          severity: conflict.severity,
          code: conflict.code,
          message: conflict.message,
        });
      }
    }

    // Deterministic table arithmetic failures
    for (const failure of findings.anomaliesAndConflicts.arithmeticFailures) {
      if (citesBlock(failure.citations, source.id, block.id)) {
        const id = `arith-${failure.tableId}-${failure.summaryRowIndex}-${failure.colIndex}`;
        conflicts.set(id, {
          id,
          severity: 'error',
          code: failure.kind,
          message: `${failure.label}: expected ${failure.expectedValue}, reported ${failure.reportedValue} (delta ${failure.delta})`,
        });
      }
    }

    // Structural anomalies citing this block specifically
    for (const anomaly of findings.anomaliesAndConflicts.structuralAnomalies) {
      if (citesBlock(anomaly.citations, source.id, block.id)) {
        anomalies.set(anomaly.id, {
          id: anomaly.id,
          severity: anomaly.severity,
          score: anomaly.anomalyScore,
          summary: anomaly.summary,
          attributions: anomaly.topAttributions,
        });
      }
    }

    // HITL checklist reason codes & calibrated probability
    for (const item of findings.hitlChecklist) {
      if (citesBlock(item.citations, source.id, block.id)) {
        confidences.push(item.calibratedProbability);
        addReasonCodes(reasonCodes, item.reasonCodes);
      }
    }
  }

  const assertionLabel = formatAssertionLabel(assertionStatus);
  const calibratedConfidence =
    confidences.length > 0
      ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length
      : undefined;

  if (
    calibratedConfidence === undefined &&
    !assertionLabel &&
    anomalies.size === 0 &&
    conflicts.size === 0 &&
    reasonCodes.size === 0
  ) {
    return null;
  }

  return {
    calibratedConfidence,
    assertionStatus,
    assertionLabel,
    anomalies: Array.from(anomalies.values()),
    conflicts: Array.from(conflicts.values()),
    reasonCodes: Array.from(reasonCodes.values()),
  };
}

/**
 * Extract page-level document profile and page-scoped structural anomalies
 * for the inspected source page in `SourceInspector`.
 */
export function extractPageDiagnostics(
  source: DocumentSource,
  page: number,
  findings: DocumentKeyFindings | null | undefined,
): PageDiagnosticsSummary | null {
  if (!findings) return null;
  const profile = findings.executiveSummary.documents.find((doc) => doc.sourceId === source.id);
  const pageAnomalies: BlockAnomalySummary[] = [];
  for (const anomaly of findings.anomaliesAndConflicts.structuralAnomalies) {
    const matchesPage =
      anomaly.sourceId === source.id && (anomaly.page === page || anomaly.page === undefined);
    const matchesCitation = anomaly.citations.some(
      (cite) => cite.sourceId === source.id && cite.page === page,
    );
    if (matchesPage || matchesCitation) {
      pageAnomalies.push({
        id: anomaly.id,
        severity: anomaly.severity,
        score: anomaly.anomalyScore,
        summary: anomaly.summary,
        attributions: anomaly.topAttributions,
      });
    }
  }
  if (!profile && pageAnomalies.length === 0) return null;
  return {
    qualityGrade: profile?.qualityGrade,
    estimatedCer: profile?.estimatedCer,
    detectedArchetype: profile?.detectedArchetype,
    cascadeTiersUsed: profile?.cascadeTiersUsed ?? [],
    pageAnomalies,
  };
}
