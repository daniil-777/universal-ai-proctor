import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpatialGraph,
  extractSpatialKeyValueLinks,
  type SpatialBlockLike,
} from '../../src/layout/index.ts';

function blk(
  id: string,
  text: string,
  bbox: [number, number, number, number],
  extra: Partial<SpatialBlockLike> = {},
): SpatialBlockLike {
  return { id, page: 1, kind: 'text', method: 'native', text, bbox, ...extra };
}

describe('spatial-graph — quadrant k-NN graph, 15-dim edges, KV & distant header binding', () => {
  it('constructs quadrant-balanced k-NN graph with exact 15-dim relative geometry vectors', () => {
    const blocks: SpatialBlockLike[] = [
      blk('l1', 'Operator:', [0.05, 0.15, 0.18, 0.18]),
      blk('v1', 'Dr. Elena Rostova', [0.22, 0.15, 0.44, 0.18]),
      blk('l2', 'Date:', [0.05, 0.21, 0.14, 0.24]),
      blk('v2', '2026-11-29', [0.22, 0.21, 0.36, 0.24]),
      blk('cap', 'Figure 1: Thermal probe', [0.05, 0.42, 0.35, 0.45], { kind: 'caption' }),
      blk('fig', 'Thermal probe schematic diagram', [0.05, 0.47, 0.38, 0.65], { kind: 'diagram' }),
    ];

    const graph = buildSpatialGraph(blocks, { k: 8 });
    assert.equal(graph.nodes.length, 6);
    assert.ok(graph.edges.length > 0);

    for (const edge of graph.edges) {
      assert.equal(edge.edgeVector.length, 15);
      assert.ok(edge.edgeVector.every(Number.isFinite));
      assert.ok(edge.attentionScore > 0 && edge.attentionScore <= 1);
      assert.ok(edge.confidence >= 0 && edge.confidence <= 1);
    }

    const capEdge = graph.edges.find((e) => e.sourceId === 'cap' && e.targetId === 'fig');
    assert.ok(capEdge);
    assert.equal(capEdge.relation, 'CAPTION_TO_FIGURE');
  });

  it('extracts adjacent right-aligned KV and stacked boxed KV pairs cleanly', () => {
    const blocks: SpatialBlockLike[] = [
      // Adjacent same-row KV
      blk('k-op', 'Operator:', [0.06, 0.30, 0.18, 0.33]),
      blk('v-op', 'A. Lindqvist', [0.22, 0.30, 0.40, 0.33]),
      // Distant right-aligned KV (clear horizontal corridor)
      blk('k-amt', 'Invoice Total:', [0.06, 0.38, 0.22, 0.41]),
      blk('v-amt', '$1,480.00', [0.78, 0.38, 0.92, 0.41]),
      // Stacked boxed form KV (label above value)
      blk('k-lot', 'Lot number', [0.06, 0.50, 0.22, 0.525]),
      blk('v-lot', 'LOT-8821-B', [0.06, 0.538, 0.24, 0.563]),
    ];

    const links = extractSpatialKeyValueLinks(blocks);
    const kvLinks = links.filter((l) => l.relation === 'KEY_VALUE');

    const op = kvLinks.find((l) => l.labelBlockId === 'k-op');
    assert.ok(op);
    assert.equal(op.valueBlockId, 'v-op');
    assert.equal(op.layout, 'aligned');
    assert.ok(op.confidence >= 0.7);
    assert.ok(op.reasonCodes.length > 0);

    const amt = kvLinks.find((l) => l.labelBlockId === 'k-amt');
    assert.ok(amt);
    assert.equal(amt.valueBlockId, 'v-amt');
    assert.equal(amt.layout, 'aligned');

    const lot = kvLinks.find((l) => l.labelBlockId === 'k-lot');
    assert.ok(lot);
    assert.equal(lot.valueBlockId, 'v-lot');
    assert.equal(lot.layout, 'stacked');
  });

  it('binds distant page-header Batch ID and Protocol to multiple line items via HEADER_TO_LINE_ITEM', () => {
    const blocks: SpatialBlockLike[] = [
      // Top metadata header band (y1 <= 0.24)
      blk('hdr-batch', 'Batch ID: B-2026-994', [0.05, 0.05, 0.34, 0.08]),
      blk('hdr-proto', 'Protocol: SOP-12', [0.55, 0.05, 0.85, 0.08]),

      // Distant body line items on page 1
      blk('item-1', 'Step 1: Calibrate pressure gauge to 0.0 kPa', [0.05, 0.36, 0.80, 0.39], { kind: 'list', stepNumber: 1 }),
      blk('item-2', 'Step 2: Hold chamber at 121 °C for 15 min', [0.05, 0.44, 0.80, 0.47], { kind: 'list', stepNumber: 2 }),
      blk('item-3', 'Step 3: Log indicator strip outcome', [0.05, 0.52, 0.80, 0.55], { kind: 'list', stepNumber: 3 }),

      // Continuation page line item receiving cross-page propagated header anchors
      blk('p2-item-4', 'Step 4: Seal sterile pouch and label', [0.05, 0.30, 0.80, 0.33], { page: 2, kind: 'list', stepNumber: 4 }),
    ];

    const links = extractSpatialKeyValueLinks(blocks);
    const headerLinks = links.filter((l) => l.relation === 'HEADER_TO_LINE_ITEM');

    const batchTargets = headerLinks
      .filter((l) => l.labelBlockId === 'hdr-batch')
      .map((l) => l.valueBlockId)
      .sort();
    assert.deepEqual(batchTargets, ['item-1', 'item-2', 'item-3', 'p2-item-4']);

    const protoTargets = headerLinks
      .filter((l) => l.labelBlockId === 'hdr-proto')
      .map((l) => l.valueBlockId)
      .sort();
    assert.deepEqual(protoTargets, ['item-1', 'item-2', 'item-3', 'p2-item-4']);

    for (const hl of headerLinks) {
      assert.equal(hl.layout, 'distant-header');
      assert.ok(hl.confidence >= 0.7);
      assert.ok(hl.attentionScore > 0.5);
    }
  });

  it('prevents cross-column interference in a 2-column form via intervening-block corridors', () => {
    const blocks: SpatialBlockLike[] = [
      // Left column form pairs
      blk('l-k1', 'Batch code:', [0.05, 0.30, 0.20, 0.33]),
      blk('l-v1', 'BT-401', [0.23, 0.30, 0.42, 0.33]),
      blk('l-k2', 'Operator:', [0.05, 0.36, 0.20, 0.39]),
      blk('l-v2', 'M. Weber', [0.23, 0.36, 0.42, 0.39]),
      blk('l-k3', 'Duration:', [0.05, 0.42, 0.20, 0.45]),
      blk('l-v3', '45 min', [0.23, 0.42, 0.42, 0.45]),

      // Right column form pairs on the EXACT same horizontal bands
      blk('r-k1', 'Station:', [0.54, 0.30, 0.66, 0.33]),
      blk('r-v1', 'BAY-03', [0.70, 0.30, 0.88, 0.33]),
      blk('r-k2', 'Date:', [0.54, 0.36, 0.66, 0.39]),
      blk('r-v2', '2026-11-29', [0.70, 0.36, 0.88, 0.39]),
      blk('r-k3', 'Quantity:', [0.54, 0.42, 0.66, 0.45]),
      blk('r-v3', '12 units', [0.70, 0.42, 0.88, 0.45]),
    ];

    const links = extractSpatialKeyValueLinks(blocks);
    const kvMap = new Map(
      links.filter((l) => l.relation === 'KEY_VALUE').map((l) => [l.labelBlockId, l.valueBlockId]),
    );

    assert.equal(kvMap.get('l-k1'), 'l-v1');
    assert.equal(kvMap.get('l-k2'), 'l-v2');
    assert.equal(kvMap.get('l-k3'), 'l-v3');
    assert.equal(kvMap.get('r-k1'), 'r-v1');
    assert.equal(kvMap.get('r-k2'), 'r-v2');
    assert.equal(kvMap.get('r-k3'), 'r-v3');
  });

  it('propagates split top-band KV headers and hash headers while ignoring bare decorative titles', () => {
    const blocks: SpatialBlockLike[] = [
      // Bare decorative title matching keyword "Protocol" with NO value — must NOT spam header links
      blk('title-bare', 'Sterilization Protocol', [0.30, 0.02, 0.70, 0.05], { kind: 'heading' }),
      // Split KV metadata header in top band: label + value
      blk('hdr-lot-k', 'Lot number:', [0.05, 0.08, 0.19, 0.11]),
      blk('hdr-lot-v', 'LOT-774', [0.22, 0.08, 0.36, 0.11]),
      // Inline hash header without colon (Blueprint: "Batch #402")
      blk('hdr-batch-hash', 'Batch #402', [0.58, 0.08, 0.80, 0.11]),
      // Body line items
      blk('li-1', 'Step 1: Verify autoclave pressure', [0.05, 0.34, 0.80, 0.37], { kind: 'list', stepNumber: 1 }),
      blk('li-2', 'Step 2: Record cycle temperature', [0.05, 0.42, 0.80, 0.45], { kind: 'list', stepNumber: 2 }),
    ];

    const links = extractSpatialKeyValueLinks(blocks);
    const headerLinks = links.filter((l) => l.relation === 'HEADER_TO_LINE_ITEM');

    // Split KV header propagates with resolved value
    const lotLinks = headerLinks.filter((l) => l.labelBlockId === 'hdr-lot-k');
    assert.equal(lotLinks.length, 2);
    assert.ok(lotLinks.every((l) => l.labelText.includes('LOT-774')));

    // Inline hash header ("Batch #402") propagates to both line items
    const batchLinks = headerLinks.filter((l) => l.labelBlockId === 'hdr-batch-hash');
    assert.equal(batchLinks.length, 2);
    assert.ok(batchLinks.every((l) => l.labelText.includes('#402')));

    // Bare decorative heading without value emits zero header-to-line-item links
    assert.equal(headerLinks.filter((l) => l.labelBlockId === 'title-bare').length, 0);
  });
});
