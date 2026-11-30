/**
 * Document Field Extraction & Spatial Key-Value Analysis Engine.
 *
 * Combines explicit form controls (PDF widgets / HTML associations), structured
 * table schemas, inline `Key: Value` / receipt amount patterns, band-indexed
 * local box pairing (`linkBoxes`), and Layer 1 `SpatialGraph` augmentation:
 *   - Multi-line wrapped value continuations (`continuationBlockIds`)
 *   - Distant right-aligned & boxed stacked form pairs
 *   - Distant top-band page/section metadata header-to-line-item bindings
 *     (`FieldAnalysis.headerLinks` via `extractSpatialKeyValueLinks`)
 *
 * Pure ES2022 with zero Node-only imports (safe in Web Workers and Node 24).
 */

import { alignedAmounts, inlineAmount, isAmountLabel } from './receipt.ts';
import { linkBoxes, type LabelType } from './geometry.ts';
import type { DocumentBlock, DocumentSource } from '../collection.ts';
import { classifyFieldLabel, type FieldKind, type FieldLabel } from './labels.ts';
import {
  extractSpatialKeyValueLinks,
  type SpatialKeyValueLink,
} from '../layout/spatial-graph.ts';

export { classifyFieldLabel, trainFieldClassifier, fieldExamples } from './labels.ts';
export type { FieldKind, FieldLabel } from './labels.ts';
export type { GeometricLink, LabelType } from './geometry.ts';
export type { SpatialKeyValueLink } from '../layout/spatial-graph.ts';

export interface DocumentField {
  kind: FieldKind | 'other';
  label: string;
  value: string;
  sourceId: string;
  page: number;
  labelBlockId: string;
  valueBlockId: string;
  layout: 'inline' | 'table' | 'aligned' | 'stacked' | 'widget';
  method: FieldLabel['method'] | 'printed-label';
  reviewReason?: 'vertical-layout' | 'uncertain-ocr' | 'missing-label' | 'printed-on-form';
  /** Additional physical block IDs merged into `value` for multi-line wrapped form fields. */
  continuationBlockIds?: string[];
  /** Optional calibrated spatial graph confidence when paired via Layer 1 augmentation. */
  confidence?: number;
  /** Optional auditable spatial reason codes explaining geometric/graph pairing. */
  reasonCodes?: string[];
}

export interface FieldAnalysis {
  fields: DocumentField[];
  reviewCandidates: DocumentField[];
  /** Distant top-band metadata header links (`HEADER_TO_LINE_ITEM`) bound to downstream items. */
  headerLinks: SpatialKeyValueLink[];
}

type Classifier = (label: string) => FieldLabel | undefined;
const inline = /^(.{2,55}?)(?:\s*[:：=]\s*|\s*\.{3,}\s*)(\S.*)$/u;
const printed = { kind: 'other', method: 'printed-label' } as const;

function looksLikeLabel(text: string) {
  return (
    text.length <= 54 &&
    text.trim().split(/\s+/u).length <= 6 &&
    /^\p{L}[\p{L}\p{N}\s\-()/’'.,&#%]+[?:：]?$/u.test(text.trim())
  );
}

/**
 * Analyze routine fields, review candidates, and distant top-band header bindings
 * across a `DocumentSource`.
 *
 * Raw values retain punctuation, leading zeroes, and units. OCR pairing requires
 * aligned boxes on the same page with confidence `>= 0.65`, while ambiguous neighbors
 * remain unassigned. Multi-line wrapped values and distant page-header bindings
 * leverage Layer 1's k-NN `SpatialGraph` without diluting field precision.
 */
export function analyzeDocumentFields(
  source: DocumentSource,
  options: { page?: number; classify?: Classifier; includePrintedLabels?: boolean } = {},
): FieldAnalysis {
  const { page, classify = classifyFieldLabel, includePrintedLabels = true } = options;
  const fields: DocumentField[] = [];
  const reviewCandidates: DocumentField[] = [];
  // In a designed PDF form, footnotes and printed examples often resemble filled
  // values. The template identifies the actual saved controls across all its pages.
  const hasPdfControls = source.blocks.some(
    (b) => b.formField && (b.formField.origin === 'pdf' || (!b.formField.origin && /\.pdf$/iu.test(source.name))),
  );
  const pages = new Map<number, DocumentBlock[]>();
  const eligiblePositioned: DocumentBlock[] = [];
  for (const block of source.blocks) {
    if (page !== undefined && block.page !== page) continue;
    if (block.method === 'ocr' && (block.confidence ?? 0) < 0.65) continue;
    if (!pages.has(block.page)) pages.set(block.page, []);
    pages.get(block.page)!.push(block);
    if (block.bbox && block.bbox.length === 4 && block.bbox.every(Number.isFinite)) {
      eligiblePositioned.push(block);
    }
  }
  type Detected = LabelType | undefined;
  // Values repeat across dense forms and record tables. Scope the memo to this call
  // so operator-specific classifier configuration and source lifetimes stay isolated.
  const labels = new Map<string, FieldLabel | undefined>();
  function lookup(label: string) {
    if (!labels.has(label)) labels.set(label, classify(label));
    return labels.get(label);
  }
  const recognize = (label: string, explicit: boolean): Detected =>
    lookup(label) ?? (includePrintedLabels && explicit && looksLikeLabel(label) ? printed : undefined);

  function pair(
    label: string,
    value: string,
    a: DocumentBlock,
    b: DocumentBlock,
    layout: DocumentField['layout'],
    type: Detected = lookup(label),
    extra?: {
      continuationBlocks?: DocumentBlock[];
      confidence?: number;
      reasonCodes?: string[];
    },
  ) {
    if (!type || !value.trim()) return;
    const continuations = extra?.continuationBlocks ?? [];
    const participating = [a, b, ...continuations];
    const uncertain = participating.some((block) => block.method === 'ocr' && (block.confidence ?? 0) < 0.8);
    let reviewReason: DocumentField['reviewReason'];
    if (a.formField?.labelSource === 'machine-id') reviewReason = 'missing-label';
    else if (hasPdfControls && layout !== 'widget' && b.method !== 'operator') reviewReason = 'printed-on-form';
    else if (uncertain) reviewReason = 'uncertain-ocr';
    else if (layout === 'stacked') reviewReason = 'vertical-layout';
    const target = reviewReason ? reviewCandidates : fields;
    const fullValue = continuations.length
      ? [value.trim(), ...continuations.map((c) => c.text.trim())].filter(Boolean).join(' ')
      : value.trim();
    target.push({
      ...type,
      label: label.trim(),
      value: fullValue,
      layout,
      sourceId: source.id,
      page: a.page,
      labelBlockId: a.id,
      valueBlockId: b.id,
      ...(reviewReason && { reviewReason }),
      ...(continuations.length > 0 && { continuationBlockIds: continuations.map((c) => c.id) }),
      ...(extra?.confidence !== undefined && { confidence: extra.confidence }),
      ...(extra?.reasonCodes && extra.reasonCodes.length > 0 && { reasonCodes: extra.reasonCodes }),
    });
  }

  for (const blocks of pages.values()) {
    let header: { block: DocumentBlock; labels: readonly string[]; kinds: (FieldLabel | undefined)[] } | undefined;
    const loose: DocumentBlock[] = [];
    for (const block of blocks) {
      if (block.formField) {
        const { label, value } = block.formField;
        pair(label, value, block, block, 'widget', lookup(label) ?? (includePrintedLabels ? printed : undefined));
        header = undefined;
        continue;
      }
      const cells = block.cells;
      if (cells && cells.length >= 2) {
        const kinds = cells.map(lookup);
        if (kinds.filter(Boolean).length >= 2 && kinds.filter(Boolean).length / cells.length >= 0.6) {
          header = { block, labels: cells, kinds };
          continue;
        }
        if (header && cells.length === header.labels.length) {
          const schema = header;
          cells.forEach((value, i) => {
            if (schema.kinds[i]) pair(schema.labels[i], value, schema.block, block, 'table', schema.kinds[i]);
          });
        } else if (cells.length === 2) pair(cells[0], cells[1], block, block, 'table', kinds[0]);
        continue;
      }
      header = undefined;
      const amount = includePrintedLabels && inlineAmount(block.text);
      if (amount) {
        pair(amount.label, amount.value, block, block, 'inline', printed);
        continue;
      }
      const match = inline.exec(block.text.trim());
      if (match && !/^(?:https?|file|mailto|ftp)$/iu.test(match[1].trim())) {
        pair(match[1], match[2], block, block, 'inline', recognize(match[1], true));
        continue;
      }
      if (block.bbox) loose.push(block);
    }
    const linkedAmounts = includePrintedLabels ? alignedAmounts(loose) : [];
    const used = new Set<DocumentBlock>(linkedAmounts.flatMap(({ label, value }) => [label, value]));
    for (const { label, value } of linkedAmounts) pair(label.text, value.text, label, value, 'aligned', printed);
    const remaining = loose.filter((b) => !used.has(b) && !(includePrintedLabels && isAmountLabel(b.text)));
    for (const { label, value, type, layout, continuationBlocks, confidence, reasonCodes } of linkBoxes(
      remaining,
      (text) => recognize(text, /[?:：]\s*$/u.test(text)),
    )) {
      pair(label.text, value.text, label, value, layout, type, {
        continuationBlocks,
        confidence,
        reasonCodes,
      });
    }
  }

  // Extract distant top-band metadata header bindings (e.g. Batch ID / Lot / Protocol -> steps/items).
  const headerLinks =
    eligiblePositioned.length >= 2
      ? extractSpatialKeyValueLinks(eligiblePositioned, {
          propagateHeadersAcrossPages: page === undefined,
          minLinkConfidence: 0.65,
        }).filter((link) => link.relation === 'HEADER_TO_LINE_ITEM')
      : [];

  return { fields, reviewCandidates, headerLinks };
}

/**
 * Extract routine fields. `analyzeDocumentFields` also returns vertically adjacent
 * label/value review candidates and distant `headerLinks` for source review.
 * A candidate never becomes a stage.
 */
export function extractDocumentFields(
  source: DocumentSource,
  page?: number,
  classify: Classifier = classifyFieldLabel,
  includePrintedLabels = true,
): DocumentField[] {
  return analyzeDocumentFields(source, { page, classify, includePrintedLabels }).fields;
}
