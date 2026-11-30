/**
 * Layer 5 Barrel Export — Grounded Key Findings & Proctor Supervision Brief Engine.
 *
 * Pure ES2022, deterministic, zero Node built-ins, zero external API calls.
 */

// Public Types & Type Guards
export type {
  ArithmeticFailureAlert,
  AssertionStatus,
  CascadeTier,
  ConflictAlert,
  ConflictAnomalyAlert,
  CriteriaEvaluation,
  CriteriaEvaluationResult,
  CriteriaEvaluationStatus,
  CriteriaGateNode,
  CriteriaLeafNode,
  CriteriaNode,
  CriteriaOperator,
  CriteriaTreeNode,
  CriterionObservation,
  DenseEmbedder,
  DocumentArchetype,
  DocumentKeyFindings,
  DocumentProfileSummary,
  EntailmentLabel,
  EvaluatedLeafResult,
  ExternalLayoutContext,
  ExternalMlContext,
  ExtractedParameterItem,
  FailedGateRecord,
  FaithfulnessCheck,
  FaithfulnessSummary,
  GuardrailAction,
  HazardProhibition,
  HazardProhibitionItem,
  HitlChecklistItem,
  HitlReviewItem,
  KeyFindingsOptions,
  KeyFindingsReport,
  LayoutEnrichment,
  LeafCriterionKind,
  MissingEvidenceRecord,
  MlEnrichment,
  NliVerifier,
  NormalizedBox,
  NormalizedInventoryItem,
  ObjectiveAndScopeSection,
  PipelineTelemetry,
  ProcessTopology,
  ProctorCheckpoint,
  ProctorEscalationRule,
  ProctorMonitoringStrategy,
  ProctorStrategy,
  ProctorSupervisionBrief,
  ProctorTimingWindow,
  ProctorWatchpoint,
  QualityGrade,
  QuantitativeComparator,
  QuantitativeConstraint,
  QuantitativeDimension,
  QuantitativeLimitItem,
  QuantitativeThreshold,
  ReasonCode,
  ResourceRequirement,
  RiskTier,
  RoutingDecision,
  SchemaValidationResult,
  StageCriteriaTree,
  StructuralAnomalyAlert,
  SupervisionCheckpoint,
  TableSummaryItem,
  VerificationStamp,
  VerifiedClaim,
} from './types.ts';
export {
  isDocumentGuide,
  isPresentStatus,
  isProhibitedStatus,
} from './types.ts';

// NLP, Canonical Unit, Code Extraction & Assertion Utilities
export type { LocalAssertionResult } from './nlp-utils.ts';
export {
  ANTONYM_PAIRS,
  STOPWORDS,
  SYNONYM_CLUSTERS,
  areComparatorsConflicting,
  areQuantitiesEquivalent,
  buildExactCitation,
  charNgrams,
  clamp,
  classifyAssertionText,
  convertToCanonicalUnit,
  dedupeCitations,
  extractAlphanumericCodes,
  extractContentTokens,
  extractQuantitativeThresholds,
  extractRawNumbers,
  findAntonymConflicts,
  fnv1a32,
  lookupSynonymCluster,
  lookupUnit,
  normalizeUnitKey,
  roundStable,
  sigmoid,
  simpleStem,
  splitBlockWithOffsets,
  toNormalizedBox,
  tokenizePreservingCodes,
} from './nlp-utils.ts';

// Hybrid Retrieval (BM25 + Dense Subword/Synonym + RRF k=60 + Pairwise Reranker + MMR)
export type {
  BuildIndexOptions,
  EvidencePassage,
  HybridSearchHit,
  HybridSearchOptions,
  RetrievedEvidence,
} from './retrieval.ts';
export {
  HybridEvidenceIndex,
  createHybridRetrievalIndex,
  extractEvidencePassages,
  hybridRetrieve,
  hybridRetrieveAsync,
} from './retrieval.ts';

// Deterministic Boolean Criteria Decision Trees & Kleene 3-Valued Evaluator
export type {
  BuildStageCriteriaInput,
  CriteriaObservationMap,
  CriteriaProhibitionInput,
  PolicyCriteriaClauseInput,
} from './criteria-tree.ts';
export {
  buildCriteriaTreeFromClauses,
  buildStageCriteriaTree,
  collectCriteriaLeaves,
  evaluateCriteriaTree,
  evaluateQuantitativeConstraint,
  parseQuantitativeConstraints,
  summarizeCriteriaTree,
} from './criteria-tree.ts';

// 4-Check Faithfulness & NLI Entailment Guardrail
export type {
  CandidateClaimInput,
  FaithfulnessOptions,
  GuardrailDecision,
  SourceBlockLookup,
} from './faithfulness.ts';
export {
  buildSourceBlockLookup,
  enforceFaithfulnessGuardrail,
  summarizeFaithfulness,
  verifyClaimFaithfulness,
  verifyClaimFaithfulnessAsync,
} from './faithfulness.ts';

// 8-Section Key Findings & Proctor Supervision Brief Synthesizer + Schema Validator
export {
  generateKeyFindings,
  generateKeyFindingsAsync,
  validateKeyFindingsSchema,
} from './synthesizer.ts';

// Markdown Proctor Supervision Brief Formatter
export { formatKeyFindingsMarkdown } from './markdown.ts';
