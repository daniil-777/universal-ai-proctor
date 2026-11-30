/**
 * Layer 5.2 — Deterministic Boolean Criteria Decision Tree & Kleene Evaluator.
 *
 * Implements PDF Pillar III / Q7: decomposes document requirements, acceptance
 * gates, prerequisites, quantitative thresholds, sequence invariants, and
 * prohibitions into an auditable Boolean AST (`AND`, `OR`, `NOT`,
 * `SEQUENCE_BEFORE`, `THRESHOLD`, `LEAF_CHECK`) with verbatim citations and
 * normalized bounding boxes.
 *
 * `evaluateCriteriaTree(node, observations)` evaluates any tree deterministically
 * using Kleene 3-valued logic (`'met' | 'unmet' | 'insufficient_info'`) with
 * canonical SI unit conversion and zero LLM hallucination.
 *
 * Pure ES2022 — zero Node built-ins, byte-deterministic.
 */

import type { Citation, ProcessEdge, ProcessStage } from '../workflow/index.js';
import type {
  AssertionStatus,
  CriteriaEvaluationResult,
  CriteriaEvaluationStatus,
  CriteriaGateNode,
  CriteriaLeafNode,
  CriteriaTreeNode,
  CriterionObservation,
  EvaluatedLeafResult,
  FailedGateRecord,
  LeafCriterionKind,
  MissingEvidenceRecord,
  QuantitativeConstraint,
  StageCriteriaTree,
} from './types.ts';
import {
  classifyAssertionText,
  convertToCanonicalUnit,
  dedupeCitations,
  extractQuantitativeThresholds,
  roundStable,
} from './nlp-utils.ts';

// ---------------------------------------------------------------------------
// Input Types for Tree Compilation
// ---------------------------------------------------------------------------

/** Prohibition or safety invariant clause attached to a stage or policy. */
export interface CriteriaProhibitionInput {
  id?: string;
  label: string;
  verbatimQuote: string;
  citations: readonly Citation[];
  calibratedConfidence?: number;
  conditionGuard?: string;
}

/** Input bundle for compiling a single stage's Boolean Criteria Decision Tree. */
export interface BuildStageCriteriaInput {
  stage: ProcessStage;
  /** All edges from the process graph (filtered internally to incoming edges for `stage.id`). */
  edges?: readonly ProcessEdge[];
  /** Lookup map from stageId -> stageTitle for readable prerequisite leaf labels. */
  stageTitlesById?: ReadonlyMap<string, string>;
  /** Stage-specific or global prohibition rules to wrap in a `NOT` gate. */
  prohibitions?: readonly CriteriaProhibitionInput[];
  /** Optional calibrated stage confidence override (default derived from citations). */
  calibratedConfidence?: number;
}

/** Generic clause input for building a criteria tree from non-procedural policy/form docs. */
export interface PolicyCriteriaClauseInput {
  id?: string;
  text: string;
  category?: LeafCriterionKind;
  assertionStatus?: AssertionStatus;
  mandatory?: boolean;
  citations: readonly Citation[];
  calibratedConfidence?: number;
}

// ---------------------------------------------------------------------------
// Quantitative Parsing & Deterministic Evaluation
// ---------------------------------------------------------------------------

/**
 * Parse all quantitative thresholds, tolerances, and ranges from text with
 * canonical SI normalization.
 */
export function parseQuantitativeConstraints(text: string): QuantitativeConstraint[] {
  return extractQuantitativeThresholds(text);
}

/**
 * Deterministically check a numeric measurement against a `QuantitativeConstraint`,
 * automatically converting compatible units to the canonical SI unit.
 */
export function evaluateQuantitativeConstraint(
  constraint: QuantitativeConstraint,
  observedValue: number,
  observedUnit?: string,
): { satisfied: boolean; reason: string } {
  if (!Number.isFinite(observedValue)) {
    return { satisfied: false, reason: 'Observed measurement is not a finite number.' };
  }

  // Convert observed value to canonical unit when possible
  const effectiveUnit = observedUnit ?? constraint.unit;
  const converted = convertToCanonicalUnit(observedValue, effectiveUnit);

  // Guard against incompatible physical dimensions when both units are known
  if (
    observedUnit &&
    constraint.dimension !== 'generic' &&
    constraint.dimension !== 'count' &&
    converted.dimension !== 'generic' &&
    converted.dimension !== constraint.dimension
  ) {
    return {
      satisfied: false,
      reason: `Unit dimension mismatch: observed "${observedUnit}" (${converted.dimension}) vs expected ${constraint.dimension} (${constraint.canonicalUnit ?? constraint.unit ?? 'unitless'}).`,
    };
  }

  const useCanonical =
    constraint.canonicalUnit !== undefined &&
    converted.canonicalUnit === constraint.canonicalUnit;

  const val = useCanonical ? converted.canonicalValue : observedValue;
  const unitLabel = useCanonical
    ? (constraint.canonicalUnit ?? '')
    : (effectiveUnit ?? constraint.unit ?? '');
  const fmtVal = `${roundStable(val, 4)}${unitLabel ? ' ' + unitLabel : ''}`;
  const eps = 1e-6;

  if (constraint.comparator === 'between') {
    const low = useCanonical ? (constraint.canonicalMin ?? constraint.min) : constraint.min;
    const high = useCanonical ? (constraint.canonicalMax ?? constraint.max) : constraint.max;
    if (low === undefined || high === undefined) {
      return { satisfied: false, reason: `Incomplete range bounds in "${constraint.raw}".` };
    }
    const ok = val >= low - eps && val <= high + eps;
    return {
      satisfied: ok,
      reason: ok
        ? `Observed ${fmtVal} is within [${roundStable(low, 4)}, ${roundStable(high, 4)}]${unitLabel ? ' ' + unitLabel : ''}.`
        : `Observed ${fmtVal} is outside [${roundStable(low, 4)}, ${roundStable(high, 4)}]${unitLabel ? ' ' + unitLabel : ''}.`,
    };
  }

  const target = useCanonical ? (constraint.canonicalValue ?? constraint.value) : constraint.value;
  if (target === undefined) {
    return { satisfied: false, reason: `Missing target value in "${constraint.raw}".` };
  }
  const fmtTarget = `${roundStable(target, 4)}${unitLabel ? ' ' + unitLabel : ''}`;

  switch (constraint.comparator) {
    case '>=': {
      const ok = val >= target - eps;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} meets >= ${fmtTarget}.`
          : `Observed ${fmtVal} violates >= ${fmtTarget}.`,
      };
    }
    case '<=': {
      const ok = val <= target + eps;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} meets <= ${fmtTarget}.`
          : `Observed ${fmtVal} exceeds <= ${fmtTarget}.`,
      };
    }
    case '>': {
      const ok = val > target + eps;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} meets > ${fmtTarget}.`
          : `Observed ${fmtVal} violates > ${fmtTarget}.`,
      };
    }
    case '<': {
      const ok = val < target - eps;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} meets < ${fmtTarget}.`
          : `Observed ${fmtVal} violates < ${fmtTarget}.`,
      };
    }
    case '!=': {
      const ok = Math.abs(val - target) > eps;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} meets != ${fmtTarget}.`
          : `Observed ${fmtVal} violates != ${fmtTarget}.`,
      };
    }
    case 'approx': {
      const tol = Math.max(eps, Math.abs(target) * 0.05);
      const ok = Math.abs(val - target) <= tol;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} is approximately ${fmtTarget}.`
          : `Observed ${fmtVal} deviates from ~${fmtTarget}.`,
      };
    }
    case '==':
    default: {
      const tol = Math.max(eps, Math.abs(target) * 1e-4);
      const ok = Math.abs(val - target) <= tol;
      return {
        satisfied: ok,
        reason: ok
          ? `Observed ${fmtVal} equals ${fmtTarget}.`
          : `Observed ${fmtVal} does not equal ${fmtTarget}.`,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Clause Decomposition Helpers
// ---------------------------------------------------------------------------

function firstBbox(citations: readonly Citation[]): readonly number[] | undefined {
  for (const c of citations) {
    if (c.bbox && c.bbox.length >= 4) return [...c.bbox];
  }
  return undefined;
}

function estimateLeafConfidence(citations: readonly Citation[], fallback = 0.86): number {
  if (citations.length === 0) return fallback;
  let sum = 0;
  for (const c of citations) {
    if (c.method === 'operator') sum += 0.98;
    else if (c.method === 'native') sum += 0.93;
    else sum += Math.min(0.9, Math.max(0.45, (c.confidence ?? 0.72) * 0.92));
  }
  return roundStable(sum / citations.length, 4);
}

function makeLeaf(params: {
  id: string;
  stageId?: string;
  label: string;
  category: LeafCriterionKind;
  assertionStatus: AssertionStatus;
  mandatory: boolean;
  quantitative?: QuantitativeConstraint;
  verbatimQuote: string;
  citations: readonly Citation[];
  calibratedConfidence?: number;
}): CriteriaLeafNode {
  const cites = dedupeCitations(params.citations);
  const bbox = firstBbox(cites);
  return {
    kind: 'leaf',
    nodeType: params.quantitative ? 'THRESHOLD' : 'LEAF_CHECK',
    id: params.id,
    ...(params.stageId && { stageId: params.stageId }),
    label: params.label.trim(),
    category: params.category,
    assertionStatus: params.assertionStatus,
    mandatory: params.mandatory,
    ...(params.quantitative && { quantitative: params.quantitative }),
    verbatimQuote: params.verbatimQuote.trim() || params.label.trim(),
    citations: cites,
    ...(bbox && { bbox }),
    calibratedConfidence: params.calibratedConfidence ?? estimateLeafConfidence(cites),
  };
}

/**
 * Split a free-text requirement or condition clause into a Boolean subtree
 * supporting explicit `OR`, `AND`, `UNLESS` (`NOT`), and embedded quantitative thresholds.
 */
function parseBooleanClause(
  rawClause: string,
  baseId: string,
  category: LeafCriterionKind,
  citations: readonly Citation[],
  stageId?: string,
  calibratedConfidence?: number,
): CriteriaTreeNode {
  const cleaned =
    rawClause
      .trim()
      .replace(/^(?:[•\-*]|\[[ xX✓✔]\]|[☑☒☐✓✔])\s+/u, '')
      .replace(/[.;]+$/u, '')
      .trim() || rawClause.trim();
  const quote = citations[0]?.quote ?? cleaned;

  // Handle explicit "unless X" -> NOT(X)
  const unlessMatch = /^unless\s+(.+)$/iu.exec(cleaned);
  if (unlessMatch) {
    const inner = parseBooleanClause(
      unlessMatch[1],
      `${baseId}:unless`,
      category,
      citations,
      stageId,
      calibratedConfidence,
    );
    return {
      kind: 'gate',
      nodeType: 'NOT',
      id: `${baseId}:not`,
      operator: 'NOT',
      label: `Unless: ${unlessMatch[1].trim()}`,
      children: [inner],
    };
  }

  // Split on top-level " or " (avoiding "between X and Y" or short compound words)
  const orParts = cleaned
    .split(/\s+\bor\b\s+/iu)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  if (orParts.length >= 2) {
    return {
      kind: 'gate',
      nodeType: 'OR',
      id: `${baseId}:or`,
      operator: 'OR',
      label: `Any of (${orParts.length})`,
      children: orParts.map((part, idx) =>
        parseBooleanClause(
          part,
          `${baseId}:or${idx + 1}`,
          category,
          citations,
          stageId,
          calibratedConfidence,
        ),
      ),
    };
  }

  // Split on top-level "; " or " and " (while shielding "between X and Y")
  const protectedClause = cleaned.replace(
    /\bbetween\s+([+-]?\d+(?:[.,]\d+)?(?:\s*\S{1,8})?)\s+and\s+([+-]?\d+(?:[.,]\d+)?(?:\s*\S{1,8})?)/giu,
    (m) => m.replace(/\band\b/iu, '__BETWEEN_AND__'),
  );
  const andParts = protectedClause
    .split(/(?:\s*;\s*|\s+\band\b\s+)/iu)
    .map((s) => s.replaceAll('__BETWEEN_AND__', 'and').trim())
    .filter((s) => s.length >= 3);

  if (andParts.length >= 2) {
    return {
      kind: 'gate',
      nodeType: 'AND',
      id: `${baseId}:and`,
      operator: 'AND',
      label: `All of (${andParts.length})`,
      children: andParts.map((part, idx) =>
        parseBooleanClause(
          part,
          `${baseId}:and${idx + 1}`,
          category,
          citations,
          stageId,
          calibratedConfidence,
        ),
      ),
    };
  }

  // Atomic clause: check for embedded quantitative constraints
  const assertion = classifyAssertionText(cleaned);
  const constraints = extractQuantitativeThresholds(cleaned);

  if (constraints.length === 1) {
    const q = constraints[0];
    const effectiveCategory: LeafCriterionKind =
      category === 'acceptance-criterion' && q.dimension === 'time'
        ? 'timing-window'
        : category === 'acceptance-criterion'
          ? 'quantitative-threshold'
          : category;

    return makeLeaf({
      id: baseId,
      stageId,
      label: cleaned,
      category: effectiveCategory,
      assertionStatus: assertion.status,
      mandatory: assertion.status !== 'CONDITIONAL_POSSIBLE',
      quantitative: q,
      verbatimQuote: quote,
      citations,
      calibratedConfidence,
    });
  }

  if (constraints.length > 1) {
    return {
      kind: 'gate',
      nodeType: 'AND',
      id: `${baseId}:thresholds`,
      operator: 'AND',
      label: cleaned,
      children: constraints.map((q, idx) =>
        makeLeaf({
          id: `${baseId}:t${idx + 1}`,
          stageId,
          label: `${q.parameter ?? q.dimension} ${q.comparator} ${q.raw}`,
          category: q.dimension === 'time' ? 'timing-window' : 'quantitative-threshold',
          assertionStatus: assertion.status,
          mandatory: assertion.status !== 'CONDITIONAL_POSSIBLE',
          quantitative: q,
          verbatimQuote: quote,
          citations,
          calibratedConfidence,
        }),
      ),
    };
  }

  return makeLeaf({
    id: baseId,
    stageId,
    label: cleaned,
    category,
    assertionStatus: assertion.status,
    mandatory: assertion.status !== 'CONDITIONAL_POSSIBLE',
    verbatimQuote: quote,
    citations,
    calibratedConfidence,
  });
}

// ---------------------------------------------------------------------------
// Tree Counting & Inspection Utilities
// ---------------------------------------------------------------------------

/** Recursively count leaves, mandatory leaves, thresholds, and prohibitions in a tree. */
export function summarizeCriteriaTree(node: CriteriaTreeNode): {
  leafCount: number;
  gateCount: number;
  mandatoryCount: number;
  hasQuantitativeThresholds: boolean;
  hasProhibitionGuards: boolean;
} {
  let leafCount = 0;
  let gateCount = 0;
  let mandatoryCount = 0;
  let hasQuantitativeThresholds = false;
  let hasProhibitionGuards = false;

  const visit = (cur: CriteriaTreeNode) => {
    if (cur.kind === 'leaf') {
      leafCount++;
      if (cur.mandatory) mandatoryCount++;
      if (cur.nodeType === 'THRESHOLD' || cur.quantitative) {
        hasQuantitativeThresholds = true;
      }
      if (cur.category === 'prohibition-absent' || cur.assertionStatus === 'NEGATED_PROHIBITED') {
        hasProhibitionGuards = true;
      }
      return;
    }
    gateCount++;
    if (cur.operator === 'NOT') {
      hasProhibitionGuards = true;
    }
    for (const child of cur.children) {
      visit(child);
    }
  };

  visit(node);
  return {
    leafCount,
    gateCount,
    mandatoryCount,
    hasQuantitativeThresholds,
    hasProhibitionGuards,
  };
}

/** Collect all leaf nodes in deterministic depth-first pre-order. */
export function collectCriteriaLeaves(node: CriteriaTreeNode): CriteriaLeafNode[] {
  const out: CriteriaLeafNode[] = [];
  const visit = (cur: CriteriaTreeNode) => {
    if (cur.kind === 'leaf') {
      out.push(cur);
      return;
    }
    for (const child of cur.children) visit(child);
  };
  visit(node);
  return out;
}

// ---------------------------------------------------------------------------
// Stage & Policy Tree Builders
// ---------------------------------------------------------------------------

/**
 * Compile a `ProcessStage`, its incoming graph edges, and applicable prohibitions
 * into a deterministic `StageCriteriaTree`.
 */
export function buildStageCriteriaTree(input: BuildStageCriteriaInput): StageCriteriaTree {
  const { stage, edges = [], stageTitlesById, prohibitions = [], calibratedConfidence } = input;
  const stageId = stage.id;
  const stageCites = dedupeCitations(stage.citations);
  const rootChildren: CriteriaTreeNode[] = [];

  // 1. Prerequisites & Ordering Branch (SEQUENCE_BEFORE / AND / OR via anyOf)
  const incomingPrereqs = edges.filter(
    (e) => e.to === stageId && (e.kind === 'prerequisite' || e.kind === 'sequence') && !e.repeat,
  );
  const prereqNodes: CriteriaTreeNode[] = [];

  const anyOfGroups = new Map<string, ProcessEdge[]>();
  const directPrereqs: ProcessEdge[] = [];
  for (const edge of incomingPrereqs) {
    if (edge.anyOf) {
      const list = anyOfGroups.get(edge.anyOf) ?? [];
      list.push(edge);
      anyOfGroups.set(edge.anyOf, list);
    } else {
      directPrereqs.push(edge);
    }
  }

  // Direct prerequisite / sequence edges
  if (directPrereqs.length === 1) {
    const e = directPrereqs[0];
    const fromTitle = stageTitlesById?.get(e.from) ?? e.from;
    const cites = e.citations.length > 0 ? e.citations : stageCites;
    prereqNodes.push(
      makeLeaf({
        id: `${stageId}:prereq:${e.from}`,
        stageId,
        label: `Complete prior stage "${fromTitle}"`,
        category: 'prerequisite-stage',
        assertionStatus: 'PRESENT_MANDATORY',
        mandatory: true,
        verbatimQuote: cites[0]?.quote ?? fromTitle,
        citations: cites,
        calibratedConfidence,
      }),
    );
  } else if (directPrereqs.length > 1) {
    const orderedLeaves = directPrereqs.map((e) => {
      const fromTitle = stageTitlesById?.get(e.from) ?? e.from;
      const cites = e.citations.length > 0 ? e.citations : stageCites;
      return makeLeaf({
        id: `${stageId}:prereq:${e.from}`,
        stageId,
        label: `Complete prior stage "${fromTitle}"`,
        category: 'prerequisite-stage',
        assertionStatus: 'PRESENT_MANDATORY',
        mandatory: true,
        verbatimQuote: cites[0]?.quote ?? fromTitle,
        citations: cites,
        calibratedConfidence,
      });
    });
    const allSequence = directPrereqs.every((e) => e.kind === 'sequence');
    prereqNodes.push({
      kind: 'gate',
      nodeType: allSequence ? 'SEQUENCE_BEFORE' : 'AND',
      id: `${stageId}:prereq-group`,
      operator: allSequence ? 'SEQUENCE_BEFORE' : 'AND',
      label: allSequence ? 'Required Prior Sequence' : 'Required Prerequisites',
      children: orderedLeaves,
    });
  }

  // Alternative OR prerequisite groups (`anyOf`)
  let groupIdx = 0;
  for (const [groupKey, groupEdges] of anyOfGroups) {
    groupIdx++;
    prereqNodes.push({
      kind: 'gate',
      nodeType: 'OR',
      id: `${stageId}:prereq-anyof-${groupIdx}`,
      operator: 'OR',
      label: `Any alternative prerequisite (${groupKey})`,
      children: groupEdges.map((e) => {
        const fromTitle = stageTitlesById?.get(e.from) ?? e.from;
        const cites = e.citations.length > 0 ? e.citations : stageCites;
        return makeLeaf({
          id: `${stageId}:prereq:${e.from}`,
          stageId,
          label: `Complete prior stage "${fromTitle}"`,
          category: 'prerequisite-stage',
          assertionStatus: 'PRESENT_MANDATORY',
          mandatory: false,
          verbatimQuote: cites[0]?.quote ?? fromTitle,
          citations: cites,
          calibratedConfidence,
        });
      }),
    });
  }

  // Unresolved world-state prerequisites attached to the stage
  const prereqCites = stage.evidence.prerequisites?.length
    ? stage.evidence.prerequisites
    : stageCites;
  for (let i = 0; i < stage.prerequisites.length; i++) {
    const raw = stage.prerequisites[i]?.trim();
    if (!raw) continue;
    prereqNodes.push(
      parseBooleanClause(
        raw,
        `${stageId}:precond:${i + 1}`,
        'prerequisite-stage',
        prereqCites,
        stageId,
        calibratedConfidence,
      ),
    );
  }

  if (prereqNodes.length > 0) {
    rootChildren.push(
      prereqNodes.length === 1
        ? prereqNodes[0]
        : {
            kind: 'gate',
            nodeType: 'AND',
            id: `${stageId}:prerequisites`,
            operator: 'AND',
            label: 'Prerequisites & Sequence Gates',
            children: prereqNodes,
          },
    );
  }

  // 2. Entry Conditions & Conditional Branch Guards
  const condNodes: CriteriaTreeNode[] = [];
  const condCites = stage.evidence.conditions?.length ? stage.evidence.conditions : stageCites;
  const seenCond = new Set<string>();

  for (let i = 0; i < stage.conditions.length; i++) {
    const raw = stage.conditions[i]?.trim();
    if (!raw || seenCond.has(raw.toLowerCase())) continue;
    seenCond.add(raw.toLowerCase());
    condNodes.push(
      parseBooleanClause(
        raw,
        `${stageId}:cond:${i + 1}`,
        'condition-guard',
        condCites,
        stageId,
        calibratedConfidence,
      ),
    );
  }

  const incomingCondEdges = edges.filter((e) => e.to === stageId && e.kind === 'conditional' && e.condition);
  for (let i = 0; i < incomingCondEdges.length; i++) {
    const e = incomingCondEdges[i];
    const condText = e.condition?.trim();
    if (!condText || seenCond.has(condText.toLowerCase())) continue;
    seenCond.add(condText.toLowerCase());
    const cites = e.citations.length > 0 ? e.citations : condCites;
    condNodes.push(
      parseBooleanClause(
        condText,
        `${stageId}:edge-cond:${i + 1}`,
        'condition-guard',
        cites,
        stageId,
        calibratedConfidence,
      ),
    );
  }

  if (condNodes.length > 0) {
    rootChildren.push(
      condNodes.length === 1
        ? condNodes[0]
        : {
            kind: 'gate',
            nodeType: 'AND',
            id: `${stageId}:entry-conditions`,
            operator: 'AND',
            label: 'Entry Conditions & Branch Guards',
            children: condNodes,
          },
    );
  }

  // 3. Acceptance Criteria, Timing Windows, & Quantitative Thresholds
  const executionNodes: CriteriaTreeNode[] = [];
  const criteriaCites = stage.evidence.criteria?.length ? stage.evidence.criteria : stageCites;
  if (stage.row.criteria && stage.row.criteria.trim()) {
    const pieces = stage.row.criteria
      .split(/\n+|;\s+/u)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (let i = 0; i < pieces.length; i++) {
      executionNodes.push(
        parseBooleanClause(
          pieces[i],
          `${stageId}:crit:${i + 1}`,
          'acceptance-criterion',
          criteriaCites,
          stageId,
          calibratedConfidence,
        ),
      );
    }
  }

  // Extract quantitative thresholds from actions if not already represented in criteria
  const actionsCites = stage.evidence.actions?.length ? stage.evidence.actions : stageCites;
  if (stage.row.actions && stage.row.actions.trim()) {
    const existingRaws = new Set(
      executionNodes
        .flatMap(collectCriteriaLeaves)
        .map((l) => l.quantitative?.raw.toLowerCase())
        .filter((x): x is string => Boolean(x)),
    );
    const actionThresholds = extractQuantitativeThresholds(stage.row.actions);
    for (let i = 0; i < actionThresholds.length; i++) {
      const q = actionThresholds[i];
      if (existingRaws.has(q.raw.toLowerCase())) continue;
      existingRaws.add(q.raw.toLowerCase());
      executionNodes.push(
        makeLeaf({
          id: `${stageId}:act-thresh:${i + 1}`,
          stageId,
          label: `${q.parameter ?? q.dimension}: ${q.comparator} ${q.raw}`,
          category: q.dimension === 'time' ? 'timing-window' : 'quantitative-threshold',
          assertionStatus: 'PRESENT_MANDATORY',
          mandatory: true,
          quantitative: q,
          verbatimQuote: actionsCites[0]?.quote ?? stage.row.actions,
          citations: actionsCites,
          calibratedConfidence,
        }),
      );
    }
  }

  // Explicit stage duration window
  const durationCites = stage.evidence.duration?.length ? stage.evidence.duration : stageCites;
  if (stage.row.duration && stage.row.duration.trim()) {
    const durConstraints = extractQuantitativeThresholds(stage.row.duration);
    if (durConstraints.length > 0) {
      executionNodes.push(
        makeLeaf({
          id: `${stageId}:duration`,
          stageId,
          label: `Duration within ${stage.row.duration.trim()}`,
          category: 'timing-window',
          assertionStatus: 'PRESENT_MANDATORY',
          mandatory: true,
          quantitative: durConstraints[0],
          verbatimQuote: durationCites[0]?.quote ?? stage.row.duration,
          citations: durationCites,
          calibratedConfidence,
        }),
      );
    } else {
      executionNodes.push(
        makeLeaf({
          id: `${stageId}:duration`,
          stageId,
          label: `Duration: ${stage.row.duration.trim()}`,
          category: 'timing-window',
          assertionStatus: 'PRESENT_MANDATORY',
          mandatory: true,
          verbatimQuote: durationCites[0]?.quote ?? stage.row.duration,
          citations: durationCites,
          calibratedConfidence,
        }),
      );
    }
  }

  // Fallback verifiable action leaf when a stage has actions/title but no explicit criteria row
  if (executionNodes.length === 0) {
    const fallbackText = stage.row.actions.trim() || stage.title.trim();
    executionNodes.push(
      makeLeaf({
        id: `${stageId}:action-complete`,
        stageId,
        label: `Verify completion of "${fallbackText}"`,
        category: 'acceptance-criterion',
        assertionStatus: 'PRESENT_MANDATORY',
        mandatory: true,
        verbatimQuote: actionsCites[0]?.quote ?? fallbackText,
        citations: actionsCites,
        calibratedConfidence,
      }),
    );
  }

  rootChildren.push(
    executionNodes.length === 1
      ? executionNodes[0]
      : {
          kind: 'gate',
          nodeType: 'AND',
          id: `${stageId}:execution-criteria`,
          operator: 'AND',
          label: 'Acceptance Criteria & Thresholds',
          children: executionNodes,
        },
  );

  // 4. Prohibition Guards wrapped inside a deterministic NOT gate
  if (prohibitions.length > 0) {
    const prohibLeaves = prohibitions.map((p, idx) =>
      makeLeaf({
        id: p.id ?? `${stageId}:prohib:${idx + 1}`,
        stageId,
        label: p.label,
        category: 'prohibition-absent',
        assertionStatus: 'NEGATED_PROHIBITED',
        mandatory: true,
        verbatimQuote: p.verbatimQuote,
        citations: p.citations,
        calibratedConfidence: p.calibratedConfidence,
      }),
    );

    const innerProhib: CriteriaTreeNode =
      prohibLeaves.length === 1
        ? prohibLeaves[0]
        : {
            kind: 'gate',
            nodeType: 'OR',
            id: `${stageId}:prohib-any`,
            operator: 'OR',
            label: 'Any Prohibited Violation Triggered',
            children: prohibLeaves,
          };

    rootChildren.push({
      kind: 'gate',
      nodeType: 'NOT',
      id: `${stageId}:no-prohibitions`,
      operator: 'NOT',
      label: 'No Safety / Policy Prohibition Violated',
      children: [innerProhib],
    });
  }

  const root: CriteriaGateNode = {
    kind: 'gate',
    nodeType: 'AND',
    id: `${stageId}:root`,
    operator: 'AND',
    label: `Supervision Gate: ${stage.title}`,
    children: rootChildren,
  };

  const summary = summarizeCriteriaTree(root);
  return {
    stageId,
    stageTitle: stage.title,
    root,
    leafCount: summary.leafCount,
    mandatoryCount: summary.mandatoryCount,
    hasQuantitativeThresholds: summary.hasQuantitativeThresholds,
    hasProhibitionGuards: summary.hasProhibitionGuards,
  };
}

/**
 * Compile a deterministic Boolean Criteria Decision Tree from arbitrary
 * document clauses (works on unstructured policies, forms, or tabular specs
 * even when `ProcessGraph.stages` is empty!).
 */
export function buildCriteriaTreeFromClauses(options: {
  id: string;
  title: string;
  clauses: readonly PolicyCriteriaClauseInput[];
}): StageCriteriaTree {
  const { id, title, clauses } = options;
  const positiveNodes: CriteriaTreeNode[] = [];
  const prohibLeaves: CriteriaLeafNode[] = [];

  for (let i = 0; i < clauses.length; i++) {
    const clause = clauses[i];
    const trimmed = clause.text.trim();
    if (!trimmed) continue;
    const status = clause.assertionStatus ?? classifyAssertionText(trimmed).status;
    const nodeId = clause.id ?? `${id}:clause:${i + 1}`;

    if (status === 'NEGATED_PROHIBITED') {
      prohibLeaves.push(
        makeLeaf({
          id: nodeId,
          stageId: id,
          label: trimmed,
          category: 'prohibition-absent',
          assertionStatus: 'NEGATED_PROHIBITED',
          mandatory: true,
          verbatimQuote: clause.citations[0]?.quote ?? trimmed,
          citations: clause.citations,
          calibratedConfidence: clause.calibratedConfidence,
        }),
      );
    } else if (status !== 'HISTORICAL_CONTEXT') {
      positiveNodes.push(
        parseBooleanClause(
          trimmed,
          nodeId,
          clause.category ?? 'compliance-obligation',
          clause.citations,
          id,
          clause.calibratedConfidence,
        ),
      );
    }
  }

  const rootChildren: CriteriaTreeNode[] = [];
  if (positiveNodes.length > 0) {
    rootChildren.push(
      positiveNodes.length === 1
        ? positiveNodes[0]
        : {
            kind: 'gate',
            nodeType: 'AND',
            id: `${id}:obligations`,
            operator: 'AND',
            label: 'Mandatory Requirements & Thresholds',
            children: positiveNodes,
          },
    );
  }

  if (prohibLeaves.length > 0) {
    rootChildren.push({
      kind: 'gate',
      nodeType: 'NOT',
      id: `${id}:no-prohibitions`,
      operator: 'NOT',
      label: 'No Prohibition Violated',
      children: [
        prohibLeaves.length === 1
          ? prohibLeaves[0]
          : {
              kind: 'gate',
              nodeType: 'OR',
              id: `${id}:prohib-any`,
              operator: 'OR',
              label: 'Any Prohibited Condition Triggered',
              children: prohibLeaves,
            },
      ],
    });
  }

  const root: CriteriaGateNode = {
    kind: 'gate',
    nodeType: 'AND',
    id: `${id}:root`,
    operator: 'AND',
    label: `Compliance Gate: ${title}`,
    children: rootChildren,
  };

  const summary = summarizeCriteriaTree(root);
  return {
    stageId: id,
    stageTitle: title,
    root,
    leafCount: summary.leafCount,
    mandatoryCount: summary.mandatoryCount,
    hasQuantitativeThresholds: summary.hasQuantitativeThresholds,
    hasProhibitionGuards: summary.hasProhibitionGuards,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Kleene 3-Valued Tree Evaluator
// ---------------------------------------------------------------------------

/** Observation dictionary accepted by `evaluateCriteriaTree()`. */
export type CriteriaObservationMap = Readonly<
  Record<string, CriterionObservation | boolean | number | undefined>
>;

function normalizeObservation(
  raw: CriterionObservation | boolean | number | undefined,
): CriterionObservation | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean') return { met: raw };
  if (typeof raw === 'number') return { value: raw };
  return raw;
}

/**
 * Deterministically evaluate a Boolean Criteria Decision Tree against observed
 * evidence using Kleene 3-valued logic (`'met' | 'unmet' | 'insufficient_info'`).
 *
 * Semantics:
 * - `AND`: `'unmet'` if any child is `'unmet'`; `'met'` if all children are `'met'`; else `'insufficient_info'`.
 * - `OR`: `'met'` if any child is `'met'`; `'unmet'` if all children are `'unmet'`; else `'insufficient_info'`.
 * - `NOT`: inverts child (`'met'` -> `'unmet'`, `'unmet'` -> `'met'`, `'insufficient_info'` -> `'insufficient_info'`).
 *   With multiple children, evaluates `NOT(OR(children))` so triggering any prohibited child fails the gate.
 * - `SEQUENCE_BEFORE`: requires all children `'met'` in order; fails immediately if a later step
 *   is observed `'met'` before an earlier step or with an earlier `orderIndex`.
 * - `THRESHOLD`: converts numeric observation to canonical SI unit and evaluates comparator.
 */
export function evaluateCriteriaTree(
  node: CriteriaTreeNode,
  observations: CriteriaObservationMap = {},
): CriteriaEvaluationResult {
  const evaluatedLeaves: EvaluatedLeafResult[] = [];
  const failedGates: FailedGateRecord[] = [];
  const missingEvidence: MissingEvidenceRecord[] = [];
  const triggeredProhibitions: {
    leafId: string;
    label: string;
    reason: string;
    citations: Citation[];
    bbox?: readonly number[];
  }[] = [];

  const evalNode = (
    cur: CriteriaTreeNode,
    underNegation: boolean,
  ): { status: CriteriaEvaluationStatus; orderIndex?: number } => {
    if (cur.kind === 'leaf') {
      const obs = normalizeObservation(observations[cur.id]);
      let status: CriteriaEvaluationStatus = 'insufficient_info';
      let reason = 'No observation recorded.';

      if (obs !== undefined) {
        if (cur.quantitative && obs.value !== undefined) {
          const check = evaluateQuantitativeConstraint(cur.quantitative, obs.value, obs.unit);
          status = check.satisfied ? 'met' : 'unmet';
          reason = check.reason;
        } else if (obs.met !== undefined) {
          status = obs.met ? 'met' : 'unmet';
          reason = obs.note ?? (obs.met ? 'Observed as satisfied.' : 'Observed as not satisfied.');
        }
      }

      evaluatedLeaves.push({
        leafId: cur.id,
        label: cur.label,
        category: cur.category,
        status,
        reason,
        citations: cur.citations,
        ...(cur.bbox && { bbox: cur.bbox }),
        ...(obs && { observed: obs }),
      });

      if (status === 'insufficient_info') {
        missingEvidence.push({
          leafId: cur.id,
          label: cur.label,
          category: cur.category,
          mandatory: cur.mandatory,
          citations: cur.citations,
          ...(cur.bbox && { bbox: cur.bbox }),
        });
      } else if (status === 'unmet' && !underNegation) {
        failedGates.push({
          nodeId: cur.id,
          nodeType: cur.nodeType,
          label: cur.label,
          reason,
        });
      } else if (status === 'met' && (underNegation || cur.category === 'prohibition-absent')) {
        triggeredProhibitions.push({
          leafId: cur.id,
          label: cur.label,
          reason: `Prohibition violated: ${cur.label} (${reason})`,
          citations: cur.citations,
          ...(cur.bbox && { bbox: cur.bbox }),
        });
      }

      return { status, orderIndex: obs?.orderIndex };
    }

    // Composite Gate Evaluation
    if (cur.children.length === 0) {
      return { status: 'met' };
    }

    if (cur.operator === 'NOT') {
      const childResults = cur.children.map((ch) => evalNode(ch, !underNegation));
      // Combine multiple children inside NOT via OR (violating any prohibited child triggers NOT -> unmet)
      let innerStatus: CriteriaEvaluationStatus;
      if (childResults.some((r) => r.status === 'met')) {
        innerStatus = 'met';
      } else if (childResults.every((r) => r.status === 'unmet')) {
        innerStatus = 'unmet';
      } else {
        innerStatus = 'insufficient_info';
      }

      const status: CriteriaEvaluationStatus =
        innerStatus === 'met'
          ? 'unmet'
          : innerStatus === 'unmet'
            ? 'met'
            : 'insufficient_info';

      if (status === 'unmet' && !underNegation) {
        failedGates.push({
          nodeId: cur.id,
          nodeType: 'NOT',
          label: cur.label,
          reason: 'A prohibited or negated condition was triggered.',
        });
      }
      return { status };
    }

    if (cur.operator === 'AND') {
      const results = cur.children.map((ch) => evalNode(ch, underNegation));
      let status: CriteriaEvaluationStatus;
      if (results.some((r) => r.status === 'unmet')) {
        status = 'unmet';
      } else if (results.every((r) => r.status === 'met')) {
        status = 'met';
      } else {
        status = 'insufficient_info';
      }

      if (status === 'unmet' && !underNegation) {
        failedGates.push({
          nodeId: cur.id,
          nodeType: 'AND',
          label: cur.label,
          reason: 'One or more required AND branches failed.',
        });
      }
      const orderIndices = results
        .map((r) => r.orderIndex)
        .filter((v): v is number => v !== undefined);
      return {
        status,
        ...(orderIndices.length > 0 && { orderIndex: Math.max(...orderIndices) }),
      };
    }

    if (cur.operator === 'OR') {
      const results = cur.children.map((ch) => evalNode(ch, underNegation));
      let status: CriteriaEvaluationStatus;
      if (results.some((r) => r.status === 'met')) {
        status = 'met';
      } else if (results.every((r) => r.status === 'unmet')) {
        status = 'unmet';
      } else {
        status = 'insufficient_info';
      }

      if (status === 'unmet' && !underNegation) {
        failedGates.push({
          nodeId: cur.id,
          nodeType: 'OR',
          label: cur.label,
          reason: 'All alternative OR branches failed.',
        });
      }
      const metOrders = results
        .filter((r) => r.status === 'met' && r.orderIndex !== undefined)
        .map((r) => r.orderIndex!);
      return {
        status,
        ...(metOrders.length > 0 && { orderIndex: Math.min(...metOrders) }),
      };
    }

    // SEQUENCE_BEFORE: ordered sequence invariant
    const results = cur.children.map((ch) => evalNode(ch, underNegation));
    let sequenceViolationReason: string | undefined;

    for (let i = 0; i < results.length; i++) {
      for (let j = i + 1; j < results.length; j++) {
        const earlier = results[i];
        const later = results[j];
        if (later.status === 'met' && earlier.status !== 'met') {
          sequenceViolationReason = `Out-of-order execution: "${cur.children[j].label}" satisfied before "${cur.children[i].label}".`;
          break;
        }
        if (
          earlier.status === 'met' &&
          later.status === 'met' &&
          earlier.orderIndex !== undefined &&
          later.orderIndex !== undefined &&
          later.orderIndex < earlier.orderIndex
        ) {
          sequenceViolationReason = `Timestamp/order inversion: "${cur.children[j].label}" (order ${later.orderIndex}) preceded "${cur.children[i].label}" (order ${earlier.orderIndex}).`;
          break;
        }
      }
      if (sequenceViolationReason) break;
    }

    let status: CriteriaEvaluationStatus;
    if (sequenceViolationReason || results.some((r) => r.status === 'unmet')) {
      status = 'unmet';
    } else if (results.every((r) => r.status === 'met')) {
      status = 'met';
    } else {
      status = 'insufficient_info';
    }

    if (status === 'unmet' && !underNegation) {
      failedGates.push({
        nodeId: cur.id,
        nodeType: 'SEQUENCE_BEFORE',
        label: cur.label,
        reason: sequenceViolationReason ?? 'One or more ordered sequence steps failed.',
      });
    }

    const lastOrder = results[results.length - 1]?.orderIndex;
    return { status, ...(lastOrder !== undefined && { orderIndex: lastOrder }) };
  };

  const final = evalNode(node, false);

  return {
    satisfied: final.status,
    evaluatedLeaves,
    failedGates,
    missingEvidence,
    triggeredProhibitions,
  };
}
