/**
 * Shared TypeScript contracts for Layer 5: Grounded Hybrid Retrieval,
 * Boolean Criteria Decision Trees, Faithfulness/NLI Guardrails, and the
 * Key Findings & Proctor Supervision Brief engine.
 *
 * Pure ES2022 — zero Node built-ins so every module executes identically in
 * Browser Web Workers and Node 24+ ESM.
 */
import type { Citation, ProcessGraph } from '../workflow/index.js';
import type { DocumentGuide } from '../collection.ts';

/** Canonical assertion polarity status compatible with Layer 2 & Layer 5. */
export type AssertionStatus =
  | 'PRESENT'
  | 'PRESENT_MANDATORY'
  | 'NEGATED_PROHIBITED'
  | 'CONDITIONAL_POSSIBLE'
  | 'HISTORICAL_CONTEXT';

/** Structural archetype describing how a document or bundle communicates information. */
export type DocumentArchetype =
  | 'structured-form'
  | 'tabular-spec'
  | 'procedural-sop'
  | 'diagram-flow'
  | 'narrative-policy'
  | 'scanned-handwritten'
  | 'mixed-bundle';

/** Detected workflow topology of a collection. */
export type ProcessTopology =
  | 'linear'
  | 'branching'
  | 'cyclical'
  | 'checklist'
  | 'non-procedural';

/** Document ingestion cascade tier (Layer 1). */
export type CascadeTier =
  | 'tier0-structured'
  | 'tier1-native-spatial'
  | 'tier2-ocr-modular'
  | 'tier3-hard-fallback';

/** Reference-free quality grade for a page or collection. */
export type QualityGrade = 'high' | 'medium' | 'degraded' | 'unreadable';

/** Supervision and HITL priority / risk tier. */
export type RiskTier = 'critical' | 'high' | 'medium' | 'low';

/** Cost-sensitive 3-way routing decision. */
export type RoutingDecision = 'auto-accept' | 'hitl-review' | 'abstain';

/** Additive log-odds / feature-attribution reason code for audit explainability. */
export interface ReasonCode {
  code: string;
  label: string;
  /** Exact additive contribution (e.g. delta log-odds or signed attribution weight). */
  contribution: number;
  direction: 'positive' | 'negative' | 'neutral';
  featureValue?: string | number;
}

/** Supported quantitative comparison operators for thresholds and tolerances. */
export type QuantitativeComparator =
  | '>='
  | '<='
  | '>'
  | '<'
  | '=='
  | '!='
  | 'between'
  | 'approx';

/** Normalized [x0, y0, x1, y1] bounding box in [0, 1] page coordinates. */
export type NormalizedBox = readonly [number, number, number, number];

/** Canonical physical/measurement dimension for SI unit normalization. */
export type QuantitativeDimension =
  | 'temperature'
  | 'time'
  | 'length'
  | 'volume'
  | 'mass'
  | 'pressure'
  | 'percentage'
  | 'voltage'
  | 'current'
  | 'torque'
  | 'speed'
  | 'frequency'
  | 'count'
  | 'currency'
  | 'generic';

/** Parsed quantitative threshold or tolerance with canonical SI values. */
export interface QuantitativeConstraint {
  raw: string;
  comparator: QuantitativeComparator;
  value?: number;
  min?: number;
  max?: number;
  tolerance?: number;
  unit?: string;
  canonicalValue?: number;
  canonicalMin?: number;
  canonicalMax?: number;
  canonicalUnit?: string;
  dimension: QuantitativeDimension;
  parameter?: string;
  parameterHint?: string;
}

/** Alias preserving compatibility with threshold naming. */
export type QuantitativeThreshold = QuantitativeConstraint;

/** Logical gate operators in the deterministic Boolean Criteria Decision Tree. */
export type CriteriaOperator = 'AND' | 'OR' | 'NOT' | 'SEQUENCE_BEFORE';

/** Semantic category of an atomic verifiable leaf criterion. */
export type LeafCriterionKind =
  | 'prerequisite-stage'
  | 'condition-guard'
  | 'acceptance-criterion'
  | 'quantitative-threshold'
  | 'timing-window'
  | 'equipment-present'
  | 'prohibition-absent'
  | 'visual-cue'
  | 'compliance-obligation';

/** Entailment verdict returned by the 4-check Faithfulness & NLI Guardrail. */
export type EntailmentLabel = 'entailed' | 'partial' | 'neutral' | 'contradicted';

/** Action taken by the Faithfulness Guardrail on a candidate claim. */
export type GuardrailAction = 'passed' | 'downgraded-to-verbatim' | 'blocked';

/** Detailed audit stamp produced for every verified claim or criterion leaf. */
export interface VerificationStamp {
  verdict: EntailmentLabel;
  /** Calibrated entailment probability in [0, 1]. */
  entailmentProbability: number;
  /** True iff every citation resolves to an exact UTF-16 span in guide.sources. */
  exactSubstringVerified: boolean;
  /** True iff every number, unit, comparator, and code in the claim is conserved. */
  numericUnitConsistent: boolean;
  /** True iff negation/prohibition polarity and contrast markers are conserved. */
  polarityConsistent: boolean;
  guardrailAction: GuardrailAction;
  checkDetails: {
    matchedCitations: number;
    totalCitations: number;
    numericMismatches: string[];
    polarityConflict?: string;
    lexicalCoverage: number;
    phraseCoverage: number;
    contrastConflicts: string[];
  };
  notes: string[];
}

/** Optional async neural bi-encoder hook (e.g., local ONNX all-MiniLM-L6-v2). */
export type DenseEmbedder = (texts: readonly string[]) => Promise<Float32Array[]>;

/** Optional async local ONNX NLI cross-encoder hook (e.g., DeBERTa-v3-xsmall / HHEM). */
export type NliVerifier = (
  premise: string,
  hypothesis: string,
) => Promise<{ entailment: number; neutral: number; contradiction: number }>;

/** Atomic leaf check or quantitative threshold inside a Boolean Criteria Decision Tree. */
export interface CriteriaLeafNode {
  kind: 'leaf';
  nodeType: 'LEAF_CHECK' | 'THRESHOLD';
  id: string;
  stageId?: string;
  label: string;
  category: LeafCriterionKind;
  assertionStatus: AssertionStatus;
  mandatory: boolean;
  quantitative?: QuantitativeConstraint;
  verbatimQuote: string;
  citations: Citation[];
  bbox?: readonly number[];
  calibratedConfidence: number;
  verification?: VerificationStamp;
}

/** Composite logical gate inside a Boolean Criteria Decision Tree. */
export interface CriteriaGateNode {
  kind: 'gate';
  nodeType: CriteriaOperator;
  id: string;
  operator: CriteriaOperator;
  label: string;
  children: CriteriaTreeNode[];
}

/** Discriminated union for any AST node in a Boolean Criteria Decision Tree. */
export type CriteriaTreeNode = CriteriaGateNode | CriteriaLeafNode;

/** Complete criteria tree compiled for a supervision checkpoint / stage. */
export interface StageCriteriaTree {
  stageId: string;
  stageTitle: string;
  root: CriteriaGateNode;
  leafCount: number;
  mandatoryCount: number;
  hasQuantitativeThresholds: boolean;
  hasProhibitionGuards: boolean;
}

/** Tri-state Kleene evaluation outcome for criteria trees. */
export type CriteriaEvaluationStatus = 'met' | 'unmet' | 'insufficient_info';

/** Runtime observation supplied to evaluateCriteriaTree() for one leaf ID. */
export interface CriterionObservation {
  met?: boolean;
  value?: number;
  unit?: string;
  /** Optional monotonic sequence position/timestamp for SEQUENCE_BEFORE validation. */
  orderIndex?: number;
  note?: string;
}

export interface EvaluatedLeafResult {
  leafId: string;
  label: string;
  category: LeafCriterionKind;
  status: CriteriaEvaluationStatus;
  reason: string;
  citations: Citation[];
  bbox?: readonly number[];
  observed?: CriterionObservation;
}

export interface FailedGateRecord {
  nodeId: string;
  nodeType: CriteriaOperator | 'LEAF_CHECK' | 'THRESHOLD';
  label: string;
  reason: string;
}

export interface MissingEvidenceRecord {
  leafId: string;
  label: string;
  category: LeafCriterionKind;
  mandatory: boolean;
  citations: Citation[];
  bbox?: readonly number[];
}

/** Deterministic evaluation result for a Boolean Criteria Decision Tree. */
export interface CriteriaEvaluationResult {
  satisfied: CriteriaEvaluationStatus;
  evaluatedLeaves: EvaluatedLeafResult[];
  failedGates: FailedGateRecord[];
  missingEvidence: MissingEvidenceRecord[];
  triggeredProhibitions: {
    leafId: string;
    label: string;
    reason: string;
    citations: Citation[];
    bbox?: readonly number[];
  }[];
}

/** Citation-backed, faithfulness-verified finding claim. */
export interface VerifiedClaim {
  id: string;
  text: string;
  verbatimQuotes: string[];
  citations: Citation[];
  assertionStatus: AssertionStatus;
  calibratedConfidence: number;
  verification: VerificationStamp;
  reasonCodes?: ReasonCode[];
}

/** Per-document profile summary in the executive overview. */
export interface DocumentProfileSummary {
  sourceId: string;
  sourceName: string;
  pages: number;
  blocks: number;
  detectedArchetype: DocumentArchetype;
  cascadeTiersUsed: CascadeTier[];
  qualityGrade: QualityGrade;
  estimatedCer: number;
  stagesContributed: number;
  fieldsExtracted: number;
  tablesRecovered: number;
  prohibitionsFound: number;
  anomaliesDetected: number;
  highlights: VerifiedClaim[];
}

/** Prioritized safety hazard, mandatory prohibition, contraindication, or stop-work condition. */
export interface HazardProhibitionItem extends VerifiedClaim {
  severity: 'critical' | 'high' | 'medium';
  category: 'prohibition' | 'safety-hazard' | 'contraindication' | 'stop-work';
  appliesToStageIds: string[];
  conditionGuard?: string;
  prohibitedActionOrItem: string;
  collidesWithActiveStageIds: string[];
}

/** Ordered checkpoint to verify during live or audited proctoring. */
export interface SupervisionCheckpoint {
  id: string;
  stageId: string;
  orderIndex: number;
  title: string;
  riskTier: RiskTier;
  summary: VerifiedClaim;
  criteriaTree: StageCriteriaTree;
  observableVisualCues: string[];
  timingWindow?: {
    raw: string;
    minSeconds?: number;
    maxSeconds?: number;
    canonicalSeconds?: number;
    citations: Citation[];
  };
  quantitativeThresholds: QuantitativeConstraint[];
  requiredTools: string[];
  requiredActors: string[];
  calibratedConfidence: number;
  hitlRequired: boolean;
  citations: Citation[];
}

/** Normalized entity entry (actor/role or equipment/material) in the requirements inventory. */
export interface NormalizedInventoryItem {
  id: string;
  canonicalName: string;
  aliases: string[];
  sourceIds: string[];
  stageIds: string[];
  citations: Citation[];
}

/** Quantitative limit / specification entry across the collection. */
export interface QuantitativeLimitItem {
  id: string;
  parameter: string;
  constraint: QuantitativeConstraint;
  stageIds: string[];
  assertionStatus: AssertionStatus;
  citations: Citation[];
}

/** Key-value parameter extracted from forms, headers, or inline fields. */
export interface ExtractedParameterItem {
  label: string;
  value: string;
  kind: string;
  sourceId: string;
  sourceName: string;
  page: number;
  calibratedConfidence: number;
  citations: Citation[];
}

/** Compact summary of a recovered table in the requirements inventory. */
export interface TableSummaryItem {
  tableId: string;
  sourceId: string;
  sourceName: string;
  pages: number[];
  headers: string[];
  rowCount: number;
  colCount: number;
  arithmeticPassed: boolean;
  citations: Citation[];
}

/** Cross-document contradiction or specification disagreement. */
export interface ConflictAlert {
  id: string;
  code:
    | 'numeric-contradiction'
    | 'polarity-contradiction'
    | 'prohibition-collision'
    | 'specification-disagreement'
    | 'sequence-conflict';
  severity: 'error' | 'warning' | 'info';
  message: string;
  stageIds: string[];
  citations: Citation[];
}

/** Deterministic table arithmetic verification failure. */
export interface ArithmeticFailureAlert {
  tableId: string;
  sourceId: string;
  kind: 'column-sum' | 'row-sum' | 'percentage-100';
  summaryRowIndex: number;
  colIndex: number;
  label: string;
  expectedValue: number;
  reportedValue: number;
  delta: number;
  passed: false;
  citations: Citation[];
}

/** Structural or OCR anomaly flagged by Isolation Forest / quality scoring with reason codes. */
export interface StructuralAnomalyAlert {
  id: string;
  targetKind: 'page' | 'stage' | 'table' | 'document';
  targetId: string;
  sourceId?: string;
  page?: number;
  anomalyScore: number;
  severity: 'critical' | 'high' | 'medium';
  summary: string;
  topAttributions: {
    feature: string;
    importance: number;
    zScore: number;
    message: string;
  }[];
  citations: Citation[];
}

/** Cost-sensitive prioritized Human-in-the-Loop verification item. */
export interface HitlReviewItem {
  id: string;
  priority: RiskTier;
  category:
    | 'prohibition-collision'
    | 'cross-doc-conflict'
    | 'arithmetic-mismatch'
    | 'ocr-degradation'
    | 'anomaly-outlier'
    | 'ambiguous-branch'
    | 'low-confidence-stage'
    | 'unverified-claim'
    | 'missing-criteria';
  title: string;
  actionRequired: string;
  expectedRisk: number;
  calibratedProbability: number;
  route: RoutingDecision;
  reasonCodes: ReasonCode[];
  affectedStageIds: string[];
  citations: Citation[];
}

/** Observable watchpoint for live visual or hybrid proctoring. */
export interface ProctorWatchpoint {
  cue: string;
  stageIds: string[];
  category: 'instrument' | 'label-text' | 'observable-state' | 'safety-ppe' | 'measurement';
  citations: Citation[];
}

/** Timing invariant monitored during proctoring. */
export interface ProctorTimingWindow {
  stageId: string;
  stageTitle: string;
  raw: string;
  minSeconds?: number;
  maxSeconds?: number;
  canonicalSeconds?: number;
  citations: Citation[];
}

/** Escalation or stop-work trigger for the AI Proctor and human supervisor. */
export interface ProctorEscalationRule {
  id: string;
  severity: 'stop-work' | 'supervisor-confirm' | 'warn-operator';
  trigger: string;
  recommendedAction: string;
  stageIds: string[];
  citations: Citation[];
}

/** Concrete supervision plan explaining how to proctor the process/documents. */
export interface ProctorStrategy {
  monitoringMode:
    | 'strict-gated'
    | 'standard-sequential'
    | 'compliance-checklist'
    | 'advisory-review-first';
  supervisionPlanNarrative: string;
  preSessionReadinessGates: VerifiedClaim[];
  criticalWatchpoints: ProctorWatchpoint[];
  mandatorySequenceInvariants: VerifiedClaim[];
  timingWindows: ProctorTimingWindow[];
  escalationAndStopConditions: ProctorEscalationRule[];
}

/** Aggregate faithfulness verification metrics across the generated brief. */
export interface FaithfulnessSummary {
  totalClaimsEvaluated: number;
  entailedCount: number;
  partialCount: number;
  downgradedToVerbatimCount: number;
  blockedContradictedCount: number;
  /** Fraction of emitted claims whose citations pass exact UTF-16 grounding (1.0 target). */
  exactCitationRate: number;
  meanEntailmentProbability: number;
  zeroUngroundedClaims: boolean;
}

/** Calibrated confidence, routing, and deterministic validation telemetry. */
export interface PipelineTelemetry {
  overallCalibratedConfidence: number;
  overallQualityGrade: QualityGrade;
  routingBreakdown: {
    autoAccept: number;
    hitlReview: number;
    abstain: number;
  };
  cascadeTiersUsed: CascadeTier[];
  deterministicValidation: {
    passed: number;
    failed: number;
    checks: { name: string; passed: boolean; detail: string }[];
  };
  processingTimeMs: number;
}

/** Grounded process objective, applicability, preconditions, and target artifacts (Section 2). */
export interface ObjectiveAndScopeSection {
  objectives: VerifiedClaim[];
  applicability: VerifiedClaim[];
  preconditions: VerifiedClaim[];
  targetArtifacts: string[];
  exclusionsAndContext: VerifiedClaim[];
  documentMetadata: {
    label: string;
    value: string;
    sourceId: string;
    sourceName: string;
    page: number;
    citations: Citation[];
  }[];
}

/**
 * Complete schema-validated Key Findings & Proctor Supervision Brief
 * produced by Layer 5 for any 1–12 document collection.
 */
export interface DocumentKeyFindings {
  schemaVersion: 1;
  generatedAt: string;
  documentArchetypes: DocumentArchetype[];
  executiveSummary: {
    headline: string;
    overview: string;
    synthesisBullets: VerifiedClaim[];
    documents: DocumentProfileSummary[];
  };
  objectiveAndScope: ObjectiveAndScopeSection;
  processOverview: {
    objective: VerifiedClaim[];
    scope: VerifiedClaim[];
    exclusionsAndContext: VerifiedClaim[];
    topology: ProcessTopology;
    estimatedComplexity: {
      stageCount: number;
      gateCount: number;
      branchCount: number;
      cycleCount: number;
      thresholdCount: number;
      prohibitionCount: number;
      score: 'low' | 'moderate' | 'high' | 'complex';
    };
    coverage: {
      documentCount: number;
      totalPages: number;
      totalBlocks: number;
      citedBlockRatio: number;
      stageCoverageRatio: number;
      criteriaCoverageRatio: number;
      tablesRecovered: number;
      fieldsExtracted: number;
      entityCount: number;
    };
  };
  supervisionCheckpoints: SupervisionCheckpoint[];
  hazardsAndProhibitions: HazardProhibitionItem[];
  requirementsInventory: {
    actorsAndRoles: NormalizedInventoryItem[];
    equipmentAndMaterials: NormalizedInventoryItem[];
    preconditions: VerifiedClaim[];
    quantitativeLimits: QuantitativeLimitItem[];
    extractedParameters: ExtractedParameterItem[];
    extractedTables: TableSummaryItem[];
  };
  anomaliesAndConflicts: {
    crossDocConflicts: ConflictAlert[];
    arithmeticFailures: ArithmeticFailureAlert[];
    structuralAnomalies: StructuralAnomalyAlert[];
  };
  hitlChecklist: HitlReviewItem[];
  proctorStrategy: ProctorStrategy;
  faithfulness: FaithfulnessSummary;
  pipelineTelemetry: PipelineTelemetry;
}

/** Result returned by validateKeyFindingsSchema(). */
export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/** Public semantic aliases for Layer 5 types. */
export type KeyFindingsReport = DocumentKeyFindings;
export type ProctorSupervisionBrief = DocumentKeyFindings;
export type CriteriaNode = CriteriaTreeNode;
export type CriteriaEvaluation = CriteriaEvaluationResult;
export type FaithfulnessCheck = VerificationStamp;
export type ProctorCheckpoint = SupervisionCheckpoint;
export type HazardProhibition = HazardProhibitionItem;
export type ResourceRequirement = NormalizedInventoryItem;
export type ConflictAnomalyAlert =
  | ConflictAlert
  | ArithmeticFailureAlert
  | StructuralAnomalyAlert;
export type HitlChecklistItem = HitlReviewItem;
export type ProctorMonitoringStrategy = ProctorStrategy;

/**
 * Optional structural adapter for Layer 1 (`src/layout/` + `src/pipeline/`) outputs.
 * Typed structurally so Layer 5 never breaks if Layer 1 evolves or is omitted.
 */
export interface ExternalLayoutContext {
  pageQualities?: readonly {
    sourceId: string;
    page: number;
    tier?: CascadeTier;
    estimatedCer: number;
    qualityGrade?: QualityGrade;
    degradationFlags?: readonly string[];
    metrics?: {
      ocrConfidenceMean?: number;
      ocrConfidenceP10?: number;
      brokenGlyphRatio?: number;
      oovRatio?: number;
      fragmentationRatio?: number;
      nativeRatio?: number;
    };
  }[];
  tables?: readonly {
    id: string;
    sourceId: string;
    pages: readonly number[];
    rowCount: number;
    colCount: number;
    headers: readonly string[];
    rows?: readonly (readonly string[])[];
    confidence?: number;
    arithmeticChecks?: readonly {
      tableId?: string;
      kind: 'column-sum' | 'row-sum' | 'percentage-100';
      summaryRowIndex: number;
      colIndex: number;
      label: string;
      expectedValue: number;
      reportedValue: number;
      delta: number;
      passed: boolean;
      citations?: readonly { page: number; bbox?: readonly number[]; text: string; blockId?: string }[];
    }[];
  }[];
  fields?: readonly {
    label: string;
    value: string;
    kind?: string;
    sourceId: string;
    page: number;
    labelBlockId?: string;
    valueBlockId?: string;
    confidence?: number;
  }[];
}

/**
 * Optional structural adapter for Layers 2–4 (`src/ml/`) outputs.
 * Typed structurally so Layer 5 cleanly absorbs CRF, Assertion, Entity Graph,
 * Isolation Forest, and Calibration outputs whenever available.
 */
export interface ExternalMlContext {
  assertions?: readonly {
    sourceId: string;
    blockId: string;
    page: number;
    text: string;
    status: AssertionStatus;
    calibratedConfidence?: number;
    triggerQuote?: string;
    conditionGuard?: string;
    start?: number;
    end?: number;
  }[];
  entities?: readonly {
    id: string;
    type: string;
    canonicalName: string;
    aliases?: readonly string[];
    sourceIds?: readonly string[];
    stageIds?: readonly string[];
    citations?: readonly Citation[];
  }[];
  entityConflicts?: readonly {
    code?: string;
    severity?: 'error' | 'warning' | 'info';
    message: string;
    stageIds?: readonly string[];
    citations?: readonly Citation[];
  }[];
  anomalies?: readonly {
    targetKind: 'page' | 'stage' | 'table' | 'document';
    targetId: string;
    sourceId?: string;
    page?: number;
    anomalyScore: number;
    topAttributions?: readonly {
      feature: string;
      importance: number;
      zScore: number;
      message: string;
    }[];
    citations?: readonly Citation[];
  }[];
  stageCalibrations?: Readonly<
    Record<
      string,
      {
        calibratedProbability: number;
        expectedRisk?: number;
        route?: RoutingDecision;
        priority?: RiskTier;
        reasonCodes?: readonly ReasonCode[];
      }
    >
  >;
  pageRankByStageId?: Readonly<Record<string, number>>;
}

/** Structural enrichment aliases (zero cross-module coupling). */
export type LayoutEnrichment = ExternalLayoutContext;
export type MlEnrichment = ExternalMlContext;

/** Options accepted by generateKeyFindings(). */
export interface KeyFindingsOptions {
  /** Deterministic ISO timestamp override (useful in reproducible snapshots/tests). */
  generatedAt?: string;
  /** Optional Layer 1 precomputed layout, quality, table, and field outputs. */
  layout?: LayoutEnrichment;
  /** Optional Layers 2–4 precomputed ML outputs (CRF, assertions, entity graph, anomalies, calibration). */
  ml?: MlEnrichment;
  /** Optional local ONNX bi-encoder hook for async synthesis extensions. */
  embedder?: DenseEmbedder;
  /** Optional local ONNX NLI cross-encoder hook for async verification extensions. */
  nliVerifier?: NliVerifier;
  /** Minimum entailment probability required before downgrading a claim to verbatim quote (default: 0.65). */
  minEntailmentProbability?: number;
  /** Maximum executive synthesis bullets (default: 5). */
  maxSummaryBullets?: number;
  /** When true (or when `generatedAt` is provided), fixes `processingTimeMs` to `0` for byte-identical determinism. */
  deterministicTiming?: boolean;
}

/** Convenience helper checking whether an assertion status denotes a prohibition/negation. */
export function isProhibitedStatus(status: AssertionStatus): boolean {
  return status === 'NEGATED_PROHIBITED';
}

/** Convenience helper checking whether an assertion status denotes an active/present statement. */
export function isPresentStatus(status: AssertionStatus): boolean {
  return status === 'PRESENT' || status === 'PRESENT_MANDATORY';
}

/** Type guard for validating a minimal DocumentGuide input shape. */
export function isDocumentGuide(value: unknown): value is DocumentGuide {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<DocumentGuide>;
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.sources) &&
    typeof candidate.graph === 'object' &&
    candidate.graph !== null &&
    Array.isArray((candidate.graph as ProcessGraph).stages)
  );
}
