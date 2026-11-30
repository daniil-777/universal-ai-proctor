/**
 * 2D Geometric Form Field Linker — Band-Indexed Core + Layer 1 Spatial k-NN Graph Augmentation.
 *
 * Implements a two-stage high-precision linking cascade:
 *   1. Stage 1 (primary local matcher): 48-band horizontal/stacked geometric nomination
 *      with strict ambiguity margin gating (`0.035` aligned / `0.012` stacked) and
 *      column-boundary label blocking.
 *   2. Stage 2 (Layer 1 Spatial Graph augmentation via `buildSpatialGraph` &
 *      `extractSpatialKeyValueLinks`): recovers distant right-aligned values (`dx > 0.28`
 *      with clear corridors), centered/boxed stacked pairs, and multi-line wrapped value
 *      continuations (`CONTINUATION` edges) while strictly honoring Stage 1 ambiguity
 *      refusals and caller label classification policies.
 *
 * Pure ES2022 with zero Node-only imports (safe in Web Workers and Node 24).
 */

import type { DocumentBlock } from '../collection.ts';
import {
  buildSpatialGraph,
  extractSpatialKeyValueLinks,
  type SpatialGraph,
} from '../layout/spatial-graph.ts';
import type { FieldLabel } from './labels.ts';

export type LabelType = FieldLabel | { kind: 'other'; method: 'printed-label' };
export type GeometricLink = {
  label: DocumentBlock;
  value: DocumentBlock;
  type: LabelType;
  layout: 'aligned' | 'stacked';
  /** Additional wrapped value continuation blocks linked directly below `value`. */
  continuationBlocks?: DocumentBlock[];
  /** Calibrated spatial graph confidence when augmented or refined by Layer 1 k-NN graph. */
  confidence?: number;
  /** Auditable spatial reason codes from the Layer 1 graph scorer. */
  reasonCodes?: string[];
};

type Placed = {
  block: DocumentBlock;
  left: number;
  top: number;
  right: number;
  bottom: number;
  type?: LabelType;
};
type Choice = { label: Placed; value: Placed; score: number; layout: GeometricLink['layout'] };

const bandSize = 48;
const band = (y: number) => Math.max(0, Math.min(bandSize - 1, Math.floor(y * bandSize)));
const centerY = (p: Placed) => (p.top + p.bottom) / 2;
const INLINE_KV_LIKE_RE = /^.{2,48}?\s*[:：=]\s*\S/u;
const MAX_CONTINUATION_LINES = 4;

/**
 * Resolve multi-line wrapped value continuations directly below a paired value block
 * using Layer 1 `SpatialGraph` `CONTINUATION` edges (same-column, clear corridor,
 * non-label, non-inline-KV blocks).
 */
function attachValueContinuations(
  pairs: GeometricLink[],
  graph: SpatialGraph,
  blockById: ReadonlyMap<string, DocumentBlock>,
  classifiedBlocks: ReadonlySet<DocumentBlock>,
  usedBlocks: Set<DocumentBlock>,
): void {
  const claimedContinuations = new Set<DocumentBlock>();
  for (const link of pairs) {
    const continuations: DocumentBlock[] = [];
    let currentId = link.value.id;

    for (let step = 0; step < MAX_CONTINUATION_LINES; step++) {
      const outgoing = graph.outgoingById.get(currentId) ?? [];
      const candidates = outgoing
        .filter((edge) => {
          if (edge.relation !== 'CONTINUATION' || edge.confidence < 0.62) return false;
          if (edge.geometry.interveningBlockCount > 0) return false;
          const target = blockById.get(edge.targetId);
          if (!target) return false;
          if (target.page !== link.value.page) return false;
          if (usedBlocks.has(target) || claimedContinuations.has(target)) return false;
          if (classifiedBlocks.has(target)) return false;
          const targetNode = graph.nodeById.get(edge.targetId);
          if (targetNode?.isLabelCandidate || targetNode?.isMetadataHeader || targetNode?.isCaptionCandidate) {
            return false;
          }
          if (INLINE_KV_LIKE_RE.test(target.text.trim())) return false;
          return true;
        })
        .sort((a, b) => b.logits.CONTINUATION - a.logits.CONTINUATION);

      if (candidates.length === 0) break;
      // Refuse ambiguous competing continuations.
      if (candidates.length >= 2 && candidates[0].logits.CONTINUATION - candidates[1].logits.CONTINUATION < 0.35) {
        break;
      }

      const nextBlock = blockById.get(candidates[0].targetId)!;
      continuations.push(nextBlock);
      claimedContinuations.add(nextBlock);
      usedBlocks.add(nextBlock);
      currentId = nextBlock.id;
    }

    if (continuations.length > 0) {
      link.continuationBlocks = continuations;
    }
  }
}

/**
 * Pair printed form labels with their geometric values.
 *
 * Each label nominates at most one value, resolving competing nominations by geometry
 * so reader emission order never assigns a distant label to a nearer label's answer.
 * Unpaired distant right-aligned or boxed-stacked pairs and multi-line wrapped values
 * are augmented via Layer 1's k-NN `SpatialGraph` while strictly respecting Stage 1
 * ambiguity refusals.
 */
export function linkBoxes(
  blocks: DocumentBlock[],
  classify: (text: string) => LabelType | undefined,
): GeometricLink[] {
  const bands: Placed[][] = Array.from({ length: bandSize }, () => []);
  const labels: Placed[] = [];
  const validBlocks: DocumentBlock[] = [];
  const blockById = new Map<string, DocumentBlock>();
  const classifiedTypeByBlock = new Map<DocumentBlock, LabelType>();
  const classifiedBlocks = new Set<DocumentBlock>();

  for (const block of blocks) {
    const box = block.bbox;
    if (!box || box.length !== 4 || !box.every(Number.isFinite)) continue;
    const [left, top, right, bottom] = box;
    if (right <= left || bottom <= top) continue;
    const type = classify(block.text);
    const item: Placed = { block, left, top, right, bottom, type };
    bands[band(centerY(item))].push(item);
    validBlocks.push(block);
    blockById.set(block.id, block);
    if (type) {
      labels.push(item);
      classifiedTypeByBlock.set(block, type);
      classifiedBlocks.add(block);
    }
  }

  // Stage 1: Primary local band-indexed matcher with strict ambiguity margin gating.
  const nominations = new Map<Placed, Choice[]>();
  const ambiguousLabels = new Set<DocumentBlock>();
  const ambiguousValues = new Set<DocumentBlock>();

  for (const label of labels) {
    const k = band(centerY(label));
    let candidates: Choice[] = [];
    let nextLabelLeft = Infinity;
    for (let row = Math.max(0, k - 1); row <= Math.min(bandSize - 1, k + 1); row++) {
      for (const value of bands[row]) {
        const dx = value.left - label.right;
        const overlap = Math.min(label.bottom, value.bottom) - Math.max(label.top, value.top);
        if (dx < -0.004 || dx > 0.28 || overlap < 0.55 * Math.min(label.bottom - label.top, value.bottom - value.top))
          continue;
        if (value.type) {
          if (value !== label) nextLabelLeft = Math.min(nextLabelLeft, value.left);
          continue;
        }
        candidates.push({ label, value, score: dx + 0.5 * Math.abs(centerY(value) - centerY(label)), layout: 'aligned' });
      }
    }
    // A printed label between the two boxes is a column boundary.
    candidates = candidates.filter((choice) => choice.value.left < nextLabelLeft);
    // A label printed above its answer is common in boxed forms. Reserve this
    // fallback for a narrow, left-aligned column directly underneath the label.
    if (!candidates.length) {
      const height = label.bottom - label.top;
      const limit = Math.min(0.045, Math.max(0.014, height * 1.4));
      for (let row = band(label.bottom); row <= band(label.bottom + limit + height); row++) {
        for (const value of bands[row]) {
          if (value.type) continue;
          const gap = value.top - label.bottom,
            indent = Math.abs(value.left - label.left);
          if (
            gap < -0.002 ||
            gap > limit ||
            indent > Math.min(0.022, Math.max(0.009, height)) ||
            value.left >= label.right ||
            value.right <= label.left ||
            value.bottom - value.top > height * 2.2
          )
            continue;
          candidates.push({ label, value, score: gap + indent + 0.025, layout: 'stacked' });
        }
      }
    }
    candidates.sort((a, b) => a.score - b.score);
    const [first, second] = candidates;
    if (!first) continue;
    const margin = first.layout === 'aligned' ? 0.035 : 0.012;
    if (second && second.score - first.score < margin) {
      // Record explicit ambiguity refusal so Stage 2 never overrides a refused pair.
      ambiguousLabels.add(label.block);
      ambiguousValues.add(first.value.block);
      ambiguousValues.add(second.value.block);
      continue;
    }
    if (!nominations.has(first.value)) nominations.set(first.value, []);
    nominations.get(first.value)!.push(first);
  }

  const pairs: GeometricLink[] = [];
  const usedLabels = new Set<DocumentBlock>();
  const usedValues = new Set<DocumentBlock>();

  for (const nominated of nominations.values()) {
    // A tentative stacked pair never displaces direct same-line evidence.
    const aligned = nominated.filter((choice) => choice.layout === 'aligned');
    const choices = aligned.length ? aligned : nominated;
    choices.sort((a, b) => a.score - b.score);
    const [first, second] = choices;
    if (second && second.score - first.score < 0.012) {
      ambiguousValues.add(first.value.block);
      continue;
    }
    pairs.push({
      label: first.label.block,
      value: first.value.block,
      type: first.label.type!,
      layout: first.layout,
    });
    usedLabels.add(first.label.block);
    usedValues.add(first.value.block);
  }

  // Stage 2: Layer 1 Spatial k-NN Graph augmentation for distant right-aligned values,
  // boxed centered stacked pairs, and multi-line wrapped value continuations.
  if (validBlocks.length >= 2 && labels.length > 0) {
    const graph = buildSpatialGraph(validBlocks, {
      propagateHeadersAcrossPages: false,
      minLinkConfidence: 0.72,
    });

    const graphLinks = extractSpatialKeyValueLinks(validBlocks, {
      propagateHeadersAcrossPages: false,
      minLinkConfidence: 0.72,
    });

    for (const gl of graphLinks) {
      if (gl.relation !== 'KEY_VALUE') continue;
      if (gl.layout !== 'aligned' && gl.layout !== 'stacked') continue;
      if (gl.page !== gl.targetPage) continue;

      const labelBlock = blockById.get(gl.labelBlockId);
      const valueBlock = blockById.get(gl.valueBlockId);
      if (!labelBlock || !valueBlock || labelBlock === valueBlock) continue;

      // Never overwrite Stage 1 assignments or Stage 1 ambiguity refusals.
      if (
        usedLabels.has(labelBlock) ||
        usedValues.has(valueBlock) ||
        ambiguousLabels.has(labelBlock) ||
        ambiguousValues.has(valueBlock)
      ) {
        continue;
      }

      // Honor the caller's exact label classifier policy (including printed-label gating).
      const labelType = classifiedTypeByBlock.get(labelBlock);
      if (!labelType || classifiedBlocks.has(valueBlock)) continue;

      // Require clear corridor + unambiguous outgoing/incoming spatial graph margin.
      const outEdges = (graph.outgoingById.get(gl.labelBlockId) ?? []).filter(
        (e) => e.relation === 'KEY_VALUE' || e.logits.KEY_VALUE > 0.5,
      );
      outEdges.sort((a, b) => b.logits.KEY_VALUE - a.logits.KEY_VALUE);
      const winningEdge = outEdges.find((e) => e.targetId === gl.valueBlockId);
      if (!winningEdge || winningEdge.geometry.interveningBlockCount > 0) continue;
      if (
        outEdges.length >= 2 &&
        outEdges[0].targetId === gl.valueBlockId &&
        outEdges[0].logits.KEY_VALUE - outEdges[1].logits.KEY_VALUE < 0.55
      ) {
        continue;
      }

      const inEdges = (graph.incomingById.get(gl.valueBlockId) ?? []).filter(
        (e) => e.relation === 'KEY_VALUE' || e.logits.KEY_VALUE > 0.5,
      );
      inEdges.sort((a, b) => b.logits.KEY_VALUE - a.logits.KEY_VALUE);
      if (
        inEdges.length >= 2 &&
        inEdges[0].sourceId === gl.labelBlockId &&
        inEdges[0].logits.KEY_VALUE - inEdges[1].logits.KEY_VALUE < 0.55
      ) {
        continue;
      }

      pairs.push({
        label: labelBlock,
        value: valueBlock,
        type: labelType,
        layout: gl.layout,
        confidence: gl.confidence,
        reasonCodes: gl.reasonCodes,
      });
      usedLabels.add(labelBlock);
      usedValues.add(valueBlock);
    }

    // Stage 3: Attach multi-line wrapped value continuations directly below paired values.
    const usedBlocks = new Set<DocumentBlock>([...usedLabels, ...usedValues]);
    attachValueContinuations(pairs, graph, blockById, classifiedBlocks, usedBlocks);
  }

  return pairs;
}
