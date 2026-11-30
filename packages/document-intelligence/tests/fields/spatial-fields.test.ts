import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocumentFields } from '../../src/fields/index.ts';
import type { DocumentBlock, DocumentSource } from '../../src/collection.ts';

function blk(
  id: string,
  text: string,
  bbox: [number, number, number, number],
  extra: Partial<DocumentBlock> = {},
): DocumentBlock {
  return {
    id,
    page: 1,
    kind: 'text',
    method: 'native',
    text,
    bbox,
    ...extra,
  };
}

function makeSource(blocks: DocumentBlock[], pages = 1): DocumentSource {
  return {
    id: 'spatial-form',
    name: 'form.pdf',
    bytes: 512,
    pages,
    blocks,
    warnings: [],
  };
}

describe('fields — Spatial k-NN Graph augmentation for distant values, multi-line values & headers', () => {
  it('recovers distant right-aligned values across a clear horizontal corridor without losing precision', () => {
    const src = makeSource([
      // Distant right-aligned form pairs (dx = 0.52 > Stage 1 0.28 cap)
      blk('k-batch', 'Batch code:', [0.05, 0.24, 0.20, 0.27]),
      blk('v-batch', 'BT-2026-881', [0.72, 0.24, 0.92, 0.27]),
      blk('k-op', 'Operator:', [0.05, 0.30, 0.18, 0.33]),
      blk('v-op', 'Dr. K. Lind', [0.72, 0.30, 0.92, 0.33]),
      // Ambiguous pair (two close values 012 & 013) MUST still be refused!
      blk('k-qty', 'Quantity', [0.05, 0.40, 0.18, 0.43]),
      blk('v-qty1', '012', [0.24, 0.40, 0.28, 0.43]),
      blk('v-qty2', '013', [0.27, 0.40, 0.31, 0.43]),
    ]);

    const { fields } = analyzeDocumentFields(src);
    assert.deepEqual(
      fields.map((f) => [f.kind, f.labelBlockId, f.valueBlockId, f.value, f.layout]),
      [
        ['identifier', 'k-batch', 'v-batch', 'BT-2026-881', 'aligned'],
        ['operator', 'k-op', 'v-op', 'Dr. K. Lind', 'aligned'],
      ],
    );
    assert.ok(fields.every((f) => f.confidence !== undefined && f.confidence >= 0.72));
  });

  it('merges multi-line wrapped form field values and records continuationBlockIds', () => {
    const src = makeSource([
      blk('k-obj', 'Objective:', [0.05, 0.20, 0.20, 0.23]),
      blk('v-obj1', 'Sterilize primary', [0.24, 0.20, 0.54, 0.23]),
      blk('v-obj2', 'titanium housing assembly', [0.24, 0.236, 0.58, 0.266]),
      blk('k-dur', 'Duration:', [0.05, 0.34, 0.20, 0.37]),
      blk('v-dur', '15 min', [0.24, 0.34, 0.38, 0.37]),
    ]);

    const { fields } = analyzeDocumentFields(src);
    const obj = fields.find((f) => f.labelBlockId === 'k-obj');
    assert.ok(obj);
    assert.equal(obj.valueBlockId, 'v-obj1');
    assert.equal(obj.value, 'Sterilize primary titanium housing assembly');
    assert.deepEqual(obj.continuationBlockIds, ['v-obj2']);

    const dur = fields.find((f) => f.labelBlockId === 'k-dur');
    assert.ok(dur);
    assert.equal(dur.value, '15 min');
    assert.equal(dur.continuationBlockIds, undefined);
  });

  it('exposes distant top-band headerLinks without polluting routine extracted fields', () => {
    const src = makeSource(
      [
        blk('hdr-batch', 'Batch ID: B-2026-994', [0.05, 0.05, 0.34, 0.08]),
        blk('hdr-proto', 'Protocol: SOP-12', [0.55, 0.05, 0.85, 0.08]),
        blk('s1', '1. Zero pressure transducer', [0.05, 0.34, 0.80, 0.37], { kind: 'list', stepNumber: 1 }),
        blk('s2', '2. Run 121 °C steam cycle', [0.05, 0.42, 0.80, 0.45], { kind: 'list', stepNumber: 2 }),
        blk('s3', '3. Verify indicator strip', [0.05, 0.30, 0.80, 0.33], { page: 2, kind: 'list', stepNumber: 3 }),
      ],
      2,
    );

    const analysis = analyzeDocumentFields(src);
    // Routine fields still contain only the two inline header key-value fields.
    assert.deepEqual(
      analysis.fields.map((f) => [f.label, f.value]),
      [
        ['Batch ID', 'B-2026-994'],
        ['Protocol', 'SOP-12'],
      ],
    );
    // Distant headerLinks bind both page-1 headers to all 3 steps across pages 1 and 2.
    const batchTargets = analysis.headerLinks
      .filter((l) => l.labelBlockId === 'hdr-batch')
      .map((l) => l.valueBlockId)
      .sort();
    assert.deepEqual(batchTargets, ['s1', 's2', 's3']);
    const protoTargets = analysis.headerLinks
      .filter((l) => l.labelBlockId === 'hdr-proto')
      .map((l) => l.valueBlockId)
      .sort();
    assert.deepEqual(protoTargets, ['s1', 's2', 's3']);
  });
});
