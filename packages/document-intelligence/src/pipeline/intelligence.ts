/**
 * Unified 5-Layer Local Document Intelligence Pipeline Orchestrator.
 *
 * Connects all five deterministic, browser Web Worker–safe layers over a
 * `DocumentGuide`:
 *   - Layer 1 (`src/layout/`, `src/pipeline/cascade.ts`, `src/fields/`):
 *       4-tier cascade routing & reference-free page CER quality assessment,
 *       general-domain Split-and-Merge table recovery + multi-page stitching +
 *       deterministic arithmetic auditing, and k-NN spatial key-value + distant
 *       header-to-line-item extraction.
 *   - Layer 2 (`src/ml/crf.ts`, `assertion.ts`, `entity-graph.ts`, `isolation-forest.ts`):
 *       15-state BIO Linear-Chain CRF procedural span extraction, clause-scoped
 *       4-class assertion classification, canonical SI unit & heterogeneous
 *       cross-document entity graph + Personalized PageRank + contradiction
 *       detection, and seeded Isolation Forest + Local-DIFFI anomaly attribution.
 *   - Layers 3 & 4 (`src/ml/calibration.ts`):
 *       Per-channel Platt/log-odds confidence calibration, cost-sensitive 3-way
 *       expected-risk HITL routing, and exact additive Shapley reason codes.
 *   - Layer 5 (`src/findings/`):
 *       Grounded Hybrid Retrieval + Boolean Criteria Decision Trees + 4-check
 *       Faithfulness/NLI Guardrail + 8-section Key Findings & Proctor Supervision Brief.
 *
 * Guarantees:
 *   - Zero Node built-ins (pure ES2022; Web Worker and Node 24 compatible).
 *   - 100% structuredClone / JSON-safe outputs (no Maps, Sets, or functions).
 *   - Deterministic for fixed inputs and timestamps.
 *   - Resilient to empty, minimal, form-only, table-only, and zero-stage guides.
 */

import type { DocumentBlock, DocumentGuide, DocumentSource } from '../collection.ts';
import type { Citation, ProcessStage } from '../workflow/index.js';
import { analyzeDocumentFields } from '../fields/index.ts';
import {
  recoverTables,
  type RecoveredTable,
  type TableValidationCheck,
} from '../layout/table-recovery.ts';
import {
  assessDocumentCascade,
  type CascadeTier as PipelineCascadeTier,
  type DocumentCascadeReport,
  type PageQualityGrade,
} from './cascade.ts';
import {
  buildHeterogeneousEntityGraph,
  calibrateConfidence,
  classifyAssertion,
  detectBundleAnomalies,
  extractCrfSpans,
  routeHitlDecision,
  type AnomalyTarget,
  type CalibrationChannel,
  type CrfLayoutZone,
  type RiskProfile,
} from '../ml/index.ts';
import {
  buildExactCitation,
  generateKeyFindings,
  type CascadeTier as FindingsCascadeTier,
  type DocumentKeyFindings,
  type KeyFindingsOptions,
  type LayoutEnrichment,
  type MlEnrichment,
  type QualityGrade,
  type ReasonCode,
} from '../findings/index.ts';

/** Options controlling end-to-end 5-layer pipeline orchestration. */
export interface PipelineAnalysisOptions extends Omit<KeyFindingsOptions, 'layout' | 'ml'> {
  /** Override risk profile used for stage calibration & HITL routing. */
  defaultRiskProfile?: RiskProfile;
  /** Seed for deterministic Isolation Forest anomaly detection (default `0xC0E7E515`). */
  anomalySeed?: number;
  /** Optional precomputed Layer 1 layout enrichment to merge/use directly. */
  layout?: LayoutEnrichment;
  /** Optional precomputed Layers 2–4 ML enrichment to merge/use directly. */
  ml?: MlEnrichment;
}

/**
 * Compact, JSON / `structuredClone`-safe summary of all 5 pipeline layers attached
 * to `DocumentGuide.pipelineDiagnostics`. Declared as an object type alias so it is
 * directly assignable to `Record<string, unknown>` for structural frontend bridges.
 */
export type PipelineDiagnosticsSummary = {
  schemaVersion: 1;
  dominantTier: PipelineCascadeTier;
  tiersUsed: PipelineCascadeTier[];
  overallQuality: PageQualityGrade;
  meanEstimatedCer: number;
  maxEstimatedCer: number;
  escalatedPages: {
    sourceId: string;
    page: number;
    estimatedCer: number;
    reasons: string[];
  }[];
  sourceSummaries: {
    sourceId: string;
    sourceName: string;
    dominantTier: PipelineCascadeTier;
    overallQuality: PageQualityGrade;
    meanEstimatedCer: number;
    maxEstimatedCer: number;
    pageCount: number;
    tablesRecovered: number;
    fieldsExtracted: number;
    headerLinksCount: number;
  }[];
  layout: {
    tablesRecovered: number;
    stitchedTables: number;
    tableValidationChecks: number;
    tableValidationFailures: number;
    spatialFieldsExtracted: number;
    headerLinksExtracted: number;
  };
  ml: {
    crfSpansExtracted: number;
    assertionBreakdown: {
      present: number;
      prohibited: number;
      conditional: number;
      historical: number;
    };
    canonicalEntities: number;
    crossDocContradictions: number;
    anomalyFindingsCount: number;
    maxAnomalyScore: number;
    topPageRankStages: { stageId: string; label: string; pageRank: number }[];
    routingBreakdown: {
      autoAccept: number;
      hitlReview: number;
      abstain: number;
    };
    meanCalibratedConfidence: number;
  };
  findings: {
    archetypes: DocumentKeyFindings['documentArchetypes'];
    checkpointCount: number;
    hazardCount: number;
    hitlItemCount: number;
    exactCitationRate: number;
    meanEntailmentProbability: number;
    zeroUngroundedClaims: boolean;
  };
  processingTimeMs: number;
};

/** Full return payload from `analyzeDocumentPipeline()`. */
export interface PipelineIntelligenceResult {
  keyFindings: DocumentKeyFindings;
  diagnostics: PipelineDiagnosticsSummary;
  layoutEnrichment: LayoutEnrichment;
  mlEnrichment: MlEnrichment;
}

const TIER_RANK: Readonly<Record<PipelineCascadeTier, number>> = {
  'tier-0-native-structured': 0,
  'tier-1-native-spatial': 1,
  'tier-2-ocr-visual': 2,
  'tier-3-fallback-escalation': 3,
};

const SAFETY_STAGE_RE =
  /\b(?:steril|autoclave|hazard|warning|danger|caution|prohibit|contraindicat|toxic|flammable|biohazard|high\s+voltage|pressure|radiation|laser|surgical|patient|bleed|anesthesia|lockout|tagout|ppe|gloves)\b/iu;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function round4(value: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(4)) : 0;
}

function inferSourceFormat(source: DocumentSource): string | undefined {
  const ext = /\.([a-z0-9]+)$/iu.exec(source.name.trim())?.[1]?.toLowerCase();
  if (!ext) return undefined;
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp' || ext === 'tif' || ext === 'tiff' || ext === 'bmp') {
    return 'image';
  }
  if (ext === 'html' || ext === 'htm') {
    return source.blocks.some((b) => b.formField !== undefined) ? 'html-form' : 'html';
  }
  return ext;
}

function mapCascadeTierToFindings(tier: PipelineCascadeTier): FindingsCascadeTier {
  switch (tier) {
    case 'tier-0-native-structured':
      return 'tier0-structured';
    case 'tier-1-native-spatial':
      return 'tier1-native-spatial';
    case 'tier-2-ocr-visual':
      return 'tier2-ocr-modular';
    case 'tier-3-fallback-escalation':
      return 'tier3-hard-fallback';
  }
}

function mapQualityToFindings(grade: PageQualityGrade, cer: number): QualityGrade {
  if (grade === 'degraded' && cer >= 0.45) return 'unreadable';
  return grade;
}

function mapBlockKindToCrfZone(kind: string): CrfLayoutZone {
  if (kind === 'heading' || kind === 'list' || kind === 'table' || kind === 'caption') {
    return kind;
  }
  return 'body';
}

function inferStageChannel(stage: ProcessStage): { channel: CalibrationChannel; isNative: boolean } {
  const methods = stage.citations.map((c) => c.method);
  const ocrCount = methods.filter((m) => m === 'ocr').length;
  if (ocrCount === 0) {
    const hasStructured = stage.citations.some((c) => c.quote.includes('\t'));
    return {
      channel: hasStructured ? 'native-structured' : 'native-pdf',
      isNative: true,
    };
  }
  return { channel: 'ocr-tesseract', isNative: false };
}

function materializeTableRows(table: RecoveredTable): string[][] {
  const grid: string[][] = Array.from({ length: table.rowCount }, () =>
    new Array<string>(table.colCount).fill(''),
  );
  for (const cell of table.cells) {
    const text = cell.text.replace(/\s*\n\s*/gu, ' ').trim();
    for (let r = cell.rowStart; r <= cell.rowEnd && r < table.rowCount; r++) {
      for (let c = cell.colStart; c <= cell.colEnd && c < table.colCount; c++) {
        grid[r][c] = grid[r][c] ? `${grid[r][c]} ${text}` : text;
      }
    }
  }
  return grid;
}

function mapValidationKind(
  kind: TableValidationCheck['kind'],
): 'column-sum' | 'row-sum' | 'percentage-100' | undefined {
  if (kind === 'column-sum' || kind === 'duration-rollup') return 'column-sum';
  if (kind === 'row-product') return 'row-sum';
  if (kind === 'percent-sum') return 'percentage-100';
  return undefined;
}

function computeFontHeightCV(blocks: readonly DocumentBlock[]): number {
  const heights: number[] = [];
  for (const b of blocks) {
    if (b.bbox && b.bbox.length === 4 && b.bbox[3] > b.bbox[1]) {
      heights.push(b.bbox[3] - b.bbox[1]);
    }
  }
  if (heights.length < 3) return 0.25;
  const mean = heights.reduce((s, v) => s + v, 0) / heights.length;
  if (mean <= 1e-6) return 0.25;
  const variance = heights.reduce((s, v) => s + (v - mean) ** 2, 0) / heights.length;
  return Math.min(2, Math.sqrt(variance) / mean);
}

/**
 * Run all five local document intelligence layers over `guide` and return the
 * enriched `DocumentKeyFindings` brief, compact `PipelineDiagnosticsSummary`,
 * and intermediate Layer 1 + Layers 2–4 enrichment payloads.
 */
export function analyzeDocumentPipeline(
  guide: DocumentGuide,
  options: PipelineAnalysisOptions = {},
): PipelineIntelligenceResult {
  const t0 = nowMs();
  const deterministicTiming =
    options.deterministicTiming ?? options.generatedAt !== undefined;

  const sourceById = new Map<string, DocumentSource>();
  const blockLookup = new Map<string, { source: DocumentSource; block: DocumentBlock }>();
  for (const source of guide.sources) {
    sourceById.set(source.id, source);
    for (const block of source.blocks) {
      blockLookup.set(`${source.id}::${block.id}`, { source, block });
    }
  }

  // -------------------------------------------------------------------------
  // LAYER 1: 4-Tier Cascade Quality, Table Structure Recovery & Spatial Fields
  // -------------------------------------------------------------------------
  const pageQualities: NonNullable<LayoutEnrichment['pageQualities']> extends readonly (infer T)[] ? T[] : never = [];
  const enrichedTables: NonNullable<LayoutEnrichment['tables']> extends readonly (infer T)[] ? T[] : never = [];
  const enrichedFields: NonNullable<LayoutEnrichment['fields']> extends readonly (infer T)[] ? T[] : never = [];

  const cascadeReports: { source: DocumentSource; report: DocumentCascadeReport }[] = [];
  const recoveredAllTables: RecoveredTable[] = [];
  const pageCerByKey = new Map<string, number>();
  const sourceSummaries: PipelineDiagnosticsSummary['sourceSummaries'] = [];
  const escalatedPages: PipelineDiagnosticsSummary['escalatedPages'] = [];
  const tiersSeen = new Set<PipelineCascadeTier>();
  const pageAnomalyTargets: AnomalyTarget[] = [];
  const tableAnomalyTargets: AnomalyTarget[] = [];

  let totalHeaderLinks = 0;
  let totalValidationChecks = 0;
  let totalValidationFailures = 0;
  let stitchedTableCount = 0;

  for (const source of guide.sources) {
    const fmt = inferSourceFormat(source);
    const cascade = assessDocumentCascade(source.blocks, {
      sourceId: source.id,
      sourceFormat: fmt,
    });
    cascadeReports.push({ source, report: cascade });

    const blocksByPage = new Map<number, DocumentBlock[]>();
    for (const b of source.blocks) {
      let list = blocksByPage.get(b.page);
      if (!list) {
        list = [];
        blocksByPage.set(b.page, list);
      }
      list.push(b);
    }

    const warnNorm = Math.min(1, source.warnings.length / 5);
    for (const pr of cascade.pages) {
      tiersSeen.add(pr.tier);
      pageCerByKey.set(`${source.id}::${pr.page}`, pr.estimatedCer);
      if (pr.escalationRecommended) {
        escalatedPages.push({
          sourceId: source.id,
          page: pr.page,
          estimatedCer: pr.estimatedCer,
          reasons: [...pr.reasons],
        });
      }
      pageQualities.push({
        sourceId: source.id,
        page: pr.page,
        tier: mapCascadeTierToFindings(pr.tier),
        estimatedCer: pr.estimatedCer,
        qualityGrade: mapQualityToFindings(pr.quality, pr.estimatedCer),
        degradationFlags: [...pr.reasons],
        metrics: {
          ocrConfidenceMean: pr.metrics.ocrConfMean,
          ocrConfidenceP10: pr.metrics.ocrConfP10,
          brokenGlyphRatio: pr.metrics.unmappedGlyphRatio,
          oovRatio: pr.metrics.oovGibberishRatio,
          fragmentationRatio: pr.metrics.fragmentationRatio,
          nativeRatio: pr.metrics.nativeRatio,
        },
      });

      const pageBlocks = blocksByPage.get(pr.page) ?? [];
      pageAnomalyTargets.push({
        id: `${source.id}:p${pr.page}`,
        sourceId: source.id,
        page: pr.page,
        features: {
          estimatedCer: pr.estimatedCer,
          ocrConfidenceDeficit: 1 - pr.metrics.ocrConfMean,
          p10ConfidenceDeficit: 1 - pr.metrics.ocrConfP10,
          oovGibberishRatio: pr.metrics.oovGibberishRatio,
          nonAlnumNoiseRatio: pr.metrics.unmappedGlyphRatio,
          boxFragmentation: pr.metrics.fragmentationRatio,
          emptyPageRisk: pr.metrics.blockCount === 0 ? 1 : 0,
          bboxOverlapRatio: pr.metrics.boxOverlapAnomaly,
          fontHeightCV: computeFontHeightCV(pageBlocks),
          warningCountNorm: warnNorm,
        },
      });
    }

    const tables = recoverTables([{ id: source.id, blocks: source.blocks }], {
      sourceId: source.id,
    });
    recoveredAllTables.push(...tables);

    for (const tbl of tables) {
      if (tbl.stitched) stitchedTableCount++;
      totalValidationChecks += tbl.validations.length;
      totalValidationFailures += tbl.issues.length;

      const arithmeticChecks: NonNullable<
        NonNullable<LayoutEnrichment['tables']>[number]['arithmeticChecks']
      > extends readonly (infer C)[]
        ? C[]
        : never = [];

      for (const check of tbl.validations) {
        const mappedKind = mapValidationKind(check.kind);
        if (!mappedKind) continue;
        arithmeticChecks.push({
          tableId: tbl.id,
          kind: mappedKind,
          summaryRowIndex: check.rowIndex ?? Math.max(0, tbl.rowCount - 1),
          colIndex: check.colIndex ?? 0,
          label: check.message,
          expectedValue: check.computedValue,
          reportedValue: check.statedValue,
          delta: check.delta,
          passed: check.status === 'passed',
          citations: check.citations.map((c) => {
            const entry = blockLookup.get(`${source.id}::${c.blockId}`);
            return {
              page: c.page,
              blockId: c.blockId,
              text: c.quote,
              ...(entry?.block.bbox ? { bbox: [...entry.block.bbox] } : {}),
            };
          }),
        });
      }

      enrichedTables.push({
        id: tbl.id,
        sourceId: source.id,
        pages: [...tbl.pages],
        rowCount: tbl.rowCount,
        colCount: tbl.colCount,
        headers: [...tbl.headers],
        rows: materializeTableRows(tbl),
        confidence: tbl.confidence,
        arithmeticChecks,
      });

      const totalGridCells = Math.max(1, tbl.rowCount * tbl.colCount);
      const emptyCount = tbl.cells.filter((c) => c.dataType === 'empty' || !c.text.trim()).length;
      const mergedCount = tbl.cells.filter((c) => c.colEnd > c.colStart || c.rowEnd > c.rowStart).length;
      const ocrCells = tbl.cells.filter((c) =>
        c.blockIds.some((bid) => blockLookup.get(`${source.id}::${bid}`)?.block.method === 'ocr'),
      ).length;
      const arithErrCount = tbl.issues.filter((i) => i.kind !== 'min-max-range').length;
      const rangeErrCount = tbl.issues.filter((i) => i.kind === 'min-max-range').length;

      tableAnomalyTargets.push({
        id: tbl.id,
        sourceId: source.id,
        page: tbl.pages[0] ?? 1,
        features: {
          emptyCellRatio: Math.min(1, emptyCount / totalGridCells),
          colWidthJitter: 0.08,
          arithmeticErrorCount: arithErrCount,
          unitMismatchCount: 0,
          rangeViolationCount: rangeErrCount,
          mergedCellRatio: Math.min(1, mergedCount / Math.max(1, tbl.cells.length)),
          ocrCellFraction: Math.min(1, ocrCells / Math.max(1, tbl.cells.length)),
          headerMissingFlag: tbl.headerRowCount === 0 ? 1 : 0,
        },
      });
    }

    const fieldAnalysis = analyzeDocumentFields(source);
    totalHeaderLinks += fieldAnalysis.headerLinks.length;
    for (const f of fieldAnalysis.fields) {
      enrichedFields.push({
        label: f.label,
        value: f.value,
        kind: f.kind,
        sourceId: f.sourceId,
        page: f.page,
        labelBlockId: f.labelBlockId,
        valueBlockId: f.valueBlockId,
        confidence: f.confidence ?? (f.method === 'dictionary' ? 0.94 : 0.86),
      });
    }

    sourceSummaries.push({
      sourceId: source.id,
      sourceName: source.name,
      dominantTier: cascade.dominantTier,
      overallQuality: cascade.overallQuality,
      meanEstimatedCer: cascade.meanEstimatedCer,
      maxEstimatedCer: cascade.maxEstimatedCer,
      pageCount: cascade.pages.length || source.pages,
      tablesRecovered: tables.length,
      fieldsExtracted: fieldAnalysis.fields.length,
      headerLinksCount: fieldAnalysis.headerLinks.length,
    });
  }

  const layoutEnrichment: LayoutEnrichment = options.layout ?? {
    pageQualities,
    tables: enrichedTables,
    fields: enrichedFields,
  };

  // -------------------------------------------------------------------------
  // LAYER 2: CRF Spans, Clause-Scoped Assertion Status & Entity Graph
  // -------------------------------------------------------------------------
  const assertionsOut: NonNullable<MlEnrichment['assertions']> extends readonly (infer A)[] ? A[] : never = [];
  const assertionBreakdown = { present: 0, prohibited: 0, conditional: 0, historical: 0 };
  const prohibitedBlockIds = new Set<string>();
  const crfMarginalByBlockKey = new Map<string, number>();

  let crfSpansExtracted = 0;
  let crfBudget = 240;
  let assertionBudget = 600;

  for (const source of guide.sources) {
    for (const block of source.blocks) {
      const text = block.text.trim();
      if (!text) continue;

      if (assertionBudget > 0) {
        assertionBudget--;
        const res = classifyAssertion(text);
        const multiPolarity =
          res.clauses.length > 1 &&
          new Set(res.clauses.map((c) => c.status)).size > 1;

        if (multiPolarity) {
          for (const cl of res.clauses) {
            if (cl.status === 'NEGATED_PROHIBITED') {
              assertionBreakdown.prohibited++;
              prohibitedBlockIds.add(`${source.id}::${block.id}`);
            } else if (cl.status === 'CONDITIONAL_POSSIBLE') {
              assertionBreakdown.conditional++;
            } else if (cl.status === 'HISTORICAL_CONTEXT') {
              assertionBreakdown.historical++;
            } else {
              assertionBreakdown.present++;
            }
            assertionsOut.push({
              sourceId: source.id,
              blockId: block.id,
              page: block.page,
              text: cl.text,
              status: cl.status,
              calibratedConfidence: round4(cl.confidence),
              triggerQuote: cl.trigger,
              start: cl.start,
              end: cl.end,
            });
          }
        } else {
          if (res.status === 'NEGATED_PROHIBITED') {
            assertionBreakdown.prohibited++;
            prohibitedBlockIds.add(`${source.id}::${block.id}`);
          } else if (res.status === 'CONDITIONAL_POSSIBLE') {
            assertionBreakdown.conditional++;
          } else if (res.status === 'HISTORICAL_CONTEXT') {
            assertionBreakdown.historical++;
          } else {
            assertionBreakdown.present++;
          }
          if (res.status !== 'PRESENT_MANDATORY' || text.length >= 16) {
            assertionsOut.push({
              sourceId: source.id,
              blockId: block.id,
              page: block.page,
              text: res.clauseText || text,
              status: res.status,
              calibratedConfidence: round4(res.confidence),
              triggerQuote: res.trigger,
              start: res.clauseSpan[0],
              end: res.clauseSpan[1],
            });
          }
        }
      }

      if (crfBudget > 0 && text.length >= 10 && text.length <= 420) {
        crfBudget--;
        const spans = extractCrfSpans(text, {
          layoutZone: mapBlockKindToCrfZone(block.kind),
          minMarginal: 0.25,
        });
        crfSpansExtracted += spans.length;
        if (spans.length > 0) {
          const avgMarginal =
            spans.reduce((s, sp) => s + sp.marginalProbability, 0) / spans.length;
          crfMarginalByBlockKey.set(`${source.id}::${block.id}`, avgMarginal);
        }
      }
    }
  }

  const entityGraph = buildHeterogeneousEntityGraph(guide.sources, {
    graph: guide.graph,
  });

  // Map entity graph nodes -> stageIds & citations
  const entityStageIds = new Map<string, Set<string>>();
  for (const edge of entityGraph.edges) {
    if (edge.from.startsWith('stage:') && edge.to.startsWith('entity:')) {
      const stageId = edge.from.slice(6);
      let set = entityStageIds.get(edge.to);
      if (!set) {
        set = new Set();
        entityStageIds.set(edge.to, set);
      }
      set.add(stageId);
    } else if (edge.to.startsWith('stage:') && edge.from.startsWith('entity:')) {
      const stageId = edge.to.slice(6);
      let set = entityStageIds.get(edge.from);
      if (!set) {
        set = new Set();
        entityStageIds.set(edge.from, set);
      }
      set.add(stageId);
    }
  }

  const pageRankByStageId: Record<string, number> = {};
  const topPageRankStages: { stageId: string; label: string; pageRank: number }[] = [];
  for (const node of entityGraph.nodes) {
    if (node.kind === 'stage' && node.id.startsWith('stage:')) {
      const stageId = node.id.slice(6);
      const pr = round4(node.pageRank);
      pageRankByStageId[stageId] = pr;
      topPageRankStages.push({ stageId, label: node.label, pageRank: pr });
    }
  }
  topPageRankStages.sort((a, b) => b.pageRank - a.pageRank || a.stageId.localeCompare(b.stageId));

  const mlEntities: NonNullable<MlEnrichment['entities']> extends readonly (infer E)[] ? E[] : never = [];
  for (const node of entityGraph.rankedEntities.slice(0, 60)) {
    const matchingCitations: Citation[] = [];
    const needle = node.label.toLowerCase();
    for (const sid of node.sourceIds) {
      const src = sourceById.get(sid);
      if (!src) continue;
      for (const blk of src.blocks) {
        const idx = blk.text.toLowerCase().indexOf(needle);
        if (idx >= 0) {
          matchingCitations.push(
            buildExactCitation(src, blk, blk.text.slice(idx, idx + node.label.length)),
          );
          break;
        }
      }
      if (matchingCitations.length >= 4) break;
    }
    mlEntities.push({
      id: node.id,
      type: node.entityKind ?? 'GENERIC',
      canonicalName: node.label,
      aliases: [...node.aliases],
      sourceIds: [...node.sourceIds],
      stageIds: [...(entityStageIds.get(node.id) ?? [])],
      citations: matchingCitations,
    });
  }

  const contradictedSourceBlocks = new Set<string>();
  const mlEntityConflicts: NonNullable<MlEnrichment['entityConflicts']> extends readonly (infer C)[] ? C[] : never = [];
  for (const c of entityGraph.contradictions) {
    const cits: Citation[] = [];
    for (const ev of [c.evidenceA, c.evidenceB]) {
      const entry = blockLookup.get(`${ev.sourceId}::${ev.blockId}`);
      if (entry) {
        cits.push(buildExactCitation(entry.source, entry.block, ev.quote));
        contradictedSourceBlocks.add(`${ev.sourceId}::${ev.blockId}`);
      }
    }
    mlEntityConflicts.push({
      code: c.kind === 'quantitative' ? 'numeric-contradiction' : 'polarity-contradiction',
      severity: c.severity === 'critical' ? 'error' : 'warning',
      message: c.message,
      citations: cits,
    });
  }

  // Build Stage Anomaly Feature Vectors & Run Isolation Forest + Local-DIFFI
  const cycleStageIds = new Set<string>();
  const issueCountByStageId = new Map<string, number>();
  for (const issue of guide.graph.issues) {
    for (const sid of issue.stageIds ?? []) {
      issueCountByStageId.set(sid, (issueCountByStageId.get(sid) ?? 0) + 1);
      if (issue.code === 'cycle') cycleStageIds.add(sid);
    }
  }
  const stageFieldConflictCount = (stage: ProcessStage): number =>
    Object.values(stage.alternatives ?? {}).filter((alts) => Array.isArray(alts) && alts.length > 0).length;

  const stageAnomalyTargets: AnomalyTarget[] = [];
  for (const stage of guide.graph.stages) {
    const confs = stage.citations
      .map((c) => (c.method === 'ocr' ? (c.confidence ?? 0.75) : 1.0));
    const meanConf = confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : 0.75;
    const hasProhibitionOverlap = stage.citations.some((c) =>
      prohibitedBlockIds.has(`${c.sourceId}::${c.blockId}`),
    );
    const unresolvedEdges = guide.graph.edges.filter(
      (e) => e.from === stage.id && !guide.graph.stages.some((s) => s.id === e.to),
    ).length;
    const fieldConflictCount = stageFieldConflictCount(stage);
    const reviewReasonCount = (stage.review ? 1 : 0) + (issueCountByStageId.get(stage.id) ?? 0);

    stageAnomalyTargets.push({
      id: stage.id,
      sourceId: stage.citations[0]?.sourceId,
      page: stage.citations[0]?.page,
      features: {
        citationConfidenceDeficit: 1 - meanConf,
        citationSparsity: stage.citations.length === 0 ? 1 : stage.citations.length === 1 ? 0.35 : 0.1,
        missingCriteriaFlag: stage.row.criteria ? 0 : 1,
        missingActionFlag: stage.row.actions ? 0 : 1,
        fieldConflictCount,
        prohibitionOverlapFlag: hasProhibitionOverlap ? 1 : 0,
        unresolvedEdgeFlag: unresolvedEdges > 0 ? 1 : 0,
        extremeDurationFlag: 0,
        cycleParticipationFlag: cycleStageIds.has(stage.id) ? 1 : 0,
        reviewReasonCount,
      },
    });
  }

  const anomalyReport = detectBundleAnomalies(
    {
      pages: pageAnomalyTargets,
      stages: stageAnomalyTargets,
      tables: tableAnomalyTargets,
    },
    {
      seed: options.anomalySeed,
      trees: 64,
      minSeverity: 'warning',
    },
  );

  const stageAnomalyScoreById = new Map<string, number>();
  for (const s of anomalyReport.scores) {
    if (s.targetKind === 'stage') stageAnomalyScoreById.set(s.targetId, s.score);
  }

  const mlAnomalies: NonNullable<MlEnrichment['anomalies']> extends readonly (infer A)[] ? A[] : never = [];
  for (const f of anomalyReport.findings) {
    const cits: Citation[] = [];
    if (f.targetKind === 'stage') {
      const stage = guide.graph.stages.find((s) => s.id === f.targetId);
      if (stage) cits.push(...stage.citations.slice(0, 2));
    } else if (f.targetKind === 'page' && f.sourceId && f.page !== undefined) {
      const src = sourceById.get(f.sourceId);
      const blk = src?.blocks.find((b) => b.page === f.page);
      if (src && blk) cits.push(buildExactCitation(src, blk));
    } else if (f.targetKind === 'table') {
      const tbl = recoveredAllTables.find((t) => t.id === f.targetId);
      if (tbl) {
        const firstCell = tbl.cells.find((c) => c.blockIds.length > 0);
        const entry = firstCell ? blockLookup.get(`${tbl.sourceId}::${firstCell.blockIds[0]}`) : undefined;
        if (entry) cits.push(buildExactCitation(entry.source, entry.block));
      }
    }

    mlAnomalies.push({
      targetKind: f.targetKind,
      targetId: f.targetId,
      sourceId: f.sourceId,
      page: f.page,
      anomalyScore: round4(f.score),
      topAttributions: f.attributions.map((a) => ({
        feature: a.feature,
        importance: round4(a.importance),
        zScore: round4(a.zScore),
        message: a.message,
      })),
      citations: cits,
    });
  }

  // -------------------------------------------------------------------------
  // LAYERS 3 & 4: Platt/Log-Odds Calibration & Cost-Sensitive 3-Way HITL Routing
  // -------------------------------------------------------------------------
  const stageCalibrations: Record<
    string,
    {
      calibratedProbability: number;
      expectedRisk: number;
      route: 'auto-accept' | 'hitl-review' | 'abstain';
      priority: 'critical' | 'high' | 'medium' | 'low';
      reasonCodes: ReasonCode[];
    }
  > = {};

  const routingBreakdown = { autoAccept: 0, hitlReview: 0, abstain: 0 };
  let calibratedSum = 0;

  const tablesWithErrorsBySource = new Set<string>(
    recoveredAllTables.filter((t) => t.issues.length > 0).map((t) => t.sourceId),
  );

  for (const stage of guide.graph.stages) {
    const { channel, isNative } = inferStageChannel(stage);
    const citConfs = stage.citations.map((c) =>
      c.method === 'ocr' ? (c.confidence ?? 0.78) : 0.94,
    );
    const rawScore =
      citConfs.length > 0
        ? citConfs.reduce((a, b) => a + b, 0) / citConfs.length
        : 0.72;
    const corroboratedSources = new Set(stage.citations.map((c) => c.sourceId)).size;
    const maxStageCer = stage.citations.reduce((m, c) => {
      const cer = pageCerByKey.get(`${c.sourceId}::${c.page}`) ?? 0;
      return cer > m ? cer : m;
    }, 0);
    const crfMarginals = stage.citations
      .map((c) => crfMarginalByBlockKey.get(`${c.sourceId}::${c.blockId}`))
      .filter((v): v is number => v !== undefined);
    const crfMarginal =
      crfMarginals.length > 0
        ? crfMarginals.reduce((a, b) => a + b, 0) / crfMarginals.length
        : undefined;
    const anomalyScore = stageAnomalyScoreById.get(stage.id);
    const hasContradiction =
      stageFieldConflictCount(stage) > 0 ||
      stage.citations.some((c) => contradictedSourceBlocks.has(`${c.sourceId}::${c.blockId}`));
    const hasProhibitionCollision = stage.citations.some((c) =>
      prohibitedBlockIds.has(`${c.sourceId}::${c.blockId}`),
    );
    const hasArithmeticError = stage.citations.some(
      (c) => tablesWithErrorsBySource.has(c.sourceId) && c.quote.includes('\t'),
    );

    const cal = calibrateConfidence(rawScore, channel, {
      isNative,
      ocrCer: maxStageCer,
      corroboratedSources,
      crfMarginal,
      anomalyScore,
      hasContradiction,
      hasArithmeticError,
      hasProhibitionCollision,
    });

    const stageText = `${stage.title} ${stage.row.actions ?? ''} ${stage.row.criteria ?? ''}`;
    const riskProfile: RiskProfile =
      options.defaultRiskProfile ??
      (hasProhibitionCollision || SAFETY_STAGE_RE.test(stageText)
        ? 'safety-critical'
        : 'procedural');

    const decision = routeHitlDecision(cal.calibratedProbability, riskProfile, {
      priorLogit: cal.priorLogit,
      attributions: cal.attributions,
      anomalyScore,
      hasContradiction,
      hasProhibitionCollision,
      hasArithmeticError,
      entityLabel: stage.title,
    });

    if (decision.route === 'auto-accept') routingBreakdown.autoAccept++;
    else if (decision.route === 'abstain') routingBreakdown.abstain++;
    else routingBreakdown.hitlReview++;

    calibratedSum += decision.calibratedProbability;

    stageCalibrations[stage.id] = {
      calibratedProbability: round4(decision.calibratedProbability),
      expectedRisk: round4(decision.expectedRisk.chosen),
      route: decision.route,
      priority: decision.priority,
      reasonCodes: decision.attributions.map((a) => ({
        code: a.code,
        label: a.label,
        contribution: round4(a.logOddsDelta),
        direction: a.direction,
        ...(a.featureValue !== undefined ? { featureValue: a.featureValue } : {}),
      })),
    };
  }

  const mlEnrichment: MlEnrichment = options.ml ?? {
    assertions: assertionsOut,
    entities: mlEntities,
    entityConflicts: mlEntityConflicts,
    anomalies: mlAnomalies,
    stageCalibrations,
    pageRankByStageId,
  };

  // -------------------------------------------------------------------------
  // LAYER 5: Grounded Key Findings & Proctor Supervision Brief
  // -------------------------------------------------------------------------
  const keyFindings = generateKeyFindings(guide, {
    ...options,
    layout: layoutEnrichment,
    ml: mlEnrichment,
    deterministicTiming,
  });

  // Aggregate compact, structuredClone-safe PipelineDiagnosticsSummary
  let dominantTier: PipelineCascadeTier =
    cascadeReports.length === 0 ? 'tier-1-native-spatial' : 'tier-0-native-structured';
  let maxTierRank = -1;
  for (const t of tiersSeen) {
    if (TIER_RANK[t] > maxTierRank) {
      maxTierRank = TIER_RANK[t];
      dominantTier = t;
    }
  }
  const allPages = cascadeReports.flatMap((r) => r.report.pages);
  const meanEstimatedCer =
    allPages.length > 0
      ? round4(allPages.reduce((s, p) => s + p.estimatedCer, 0) / allPages.length)
      : 0;
  const maxEstimatedCer =
    allPages.length > 0 ? Math.max(...allPages.map((p) => p.estimatedCer)) : 0;
  const overallQuality: PageQualityGrade = allPages.some((p) => p.quality === 'degraded')
    ? 'degraded'
    : allPages.some((p) => p.quality === 'medium')
      ? 'medium'
      : 'high';

  const maxAnomalyScore =
    anomalyReport.scores.length > 0
      ? round4(Math.max(...anomalyReport.scores.map((s) => s.score)))
      : 0;

  const meanCalibratedConfidence =
    guide.graph.stages.length > 0
      ? round4(calibratedSum / guide.graph.stages.length)
      : keyFindings.pipelineTelemetry.overallCalibratedConfidence;

  const elapsedMs = deterministicTiming ? 0 : round4(Math.max(0, nowMs() - t0));

  const diagnostics: PipelineDiagnosticsSummary = {
    schemaVersion: 1,
    dominantTier,
    tiersUsed: [...tiersSeen].sort((a, b) => TIER_RANK[a] - TIER_RANK[b]),
    overallQuality,
    meanEstimatedCer,
    maxEstimatedCer,
    escalatedPages,
    sourceSummaries,
    layout: {
      tablesRecovered: recoveredAllTables.length,
      stitchedTables: stitchedTableCount,
      tableValidationChecks: totalValidationChecks,
      tableValidationFailures: totalValidationFailures,
      spatialFieldsExtracted: enrichedFields.length,
      headerLinksExtracted: totalHeaderLinks,
    },
    ml: {
      crfSpansExtracted,
      assertionBreakdown,
      canonicalEntities: entityGraph.rankedEntities.length,
      crossDocContradictions: entityGraph.contradictions.length,
      anomalyFindingsCount: anomalyReport.findings.length,
      maxAnomalyScore,
      topPageRankStages: topPageRankStages.slice(0, 8),
      routingBreakdown,
      meanCalibratedConfidence,
    },
    findings: {
      archetypes: [...keyFindings.documentArchetypes],
      checkpointCount: keyFindings.supervisionCheckpoints.length,
      hazardCount: keyFindings.hazardsAndProhibitions.length,
      hitlItemCount: keyFindings.hitlChecklist.length,
      exactCitationRate: keyFindings.faithfulness.exactCitationRate,
      meanEntailmentProbability: keyFindings.faithfulness.meanEntailmentProbability,
      zeroUngroundedClaims: keyFindings.faithfulness.zeroUngroundedClaims,
    },
    processingTimeMs: elapsedMs,
  };

  return {
    keyFindings,
    diagnostics,
    layoutEnrichment,
    mlEnrichment,
  };
}
