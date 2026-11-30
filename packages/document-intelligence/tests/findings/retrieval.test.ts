import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { DocumentGuide } from '../../src/collection.ts';
import {
  createHybridRetrievalIndex,
  hybridRetrieve,
  hybridRetrieveAsync,
  type DenseEmbedder,
} from '../../src/findings/index.ts';

function makeGuide(blocks: { id: string; text: string; page?: number; kind?: string; method?: string; confidence?: number }[]): DocumentGuide {
  return {
    version: 1,
    sources: [
      {
        id: 'src-1',
        name: 'clinical-protocol.pdf',
        bytes: 4096,
        pages: 2,
        warnings: [],
        blocks: blocks.map((b) => ({
          id: b.id,
          page: b.page ?? 1,
          kind: b.kind ?? 'text',
          method: b.method ?? 'native',
          text: b.text,
          ...(b.confidence !== undefined && { confidence: b.confidence }),
          bbox: [0.1, 0.1, 0.9, 0.2],
        })),
      },
    ],
    graph: {
      stages: [],
      edges: [],
      issues: [],
      principles: [],
      principleEvidence: [],
      rows: [],
    },
  };
}

describe('Layer 5.1 — Hybrid Retrieval (BM25 + Dense + RRF k=60 + Polarity Reranker)', () => {
  it('ranks exact clinical/SOP alphanumeric codes (ICD-10 J18.9, SOP-42) above near-miss and fuzzy distractors', () => {
    const guide = makeGuide([
      {
        id: 'b1',
        text: 'General respiratory infection diagnosis overview and admission intake checklist for ward clinicians.',
      },
      {
        id: 'b2',
        text: 'Coding reference ICD-10 J18.1 applies to lobar pneumonia under protocol SOP-43.',
      },
      {
        id: 'b3',
        text: 'Coding reference ICD-10 J18.9 applies to unspecified pneumonia under procedure SOP-42.',
      },
      {
        id: 'b4',
        text: 'Coding reference ICD-11 J19.0 applies to archived respiratory drafts under SOP-41.',
      },
    ]);

    const index = createHybridRetrievalIndex(guide);
    const hits = hybridRetrieve(index, 'ICD-10 J18.9 SOP-42 pneumonia', { topK: 4 });

    assert.ok(hits.length >= 2);
    assert.equal(hits[0].passage.blockId, 'b3');
    assert.ok(hits[0].matchedCodes.some((c) => c.toUpperCase() === 'ICD-10'));
    assert.ok(hits[0].matchedCodes.some((c) => c.toUpperCase() === 'J18.9'));
    assert.ok(hits[0].matchedCodes.some((c) => c.toUpperCase() === 'SOP-42'));
    assert.ok(hits[0].finalScore > hits[1].finalScore);
  });

  it('recovers paraphrased passages via built-in dense subword and synonym-cluster channel', () => {
    const guide = makeGuide([
      {
        id: 'b1',
        text: 'Autoclaving metallic surgical apparatus at 121 °C eliminates microbial contamination.',
      },
      {
        id: 'b2',
        text: 'Financial reimbursement deductible schedule for outpatient billing claims.',
      },
      {
        id: 'b3',
        text: 'Archive completed shipping manifests at the end of the fiscal quarter.',
      },
    ]);

    const index = createHybridRetrievalIndex(guide);
    // Query uses synonyms ("sterilize", "equipment") that do not appear verbatim in b1
    const denseHits = index.search('sterilize equipment', { mode: 'dense', rerank: false, topK: 3 });

    assert.ok(denseHits.length >= 1);
    assert.equal(denseHits[0].passage.blockId, 'b1');
    assert.ok(denseHits[0].denseScore > 0);
  });

  it('computes exact Reciprocal Rank Fusion (RRF k=60) across BM25, dense, and graph channels', () => {
    const guide = makeGuide([
      { id: 'b1', text: 'Calibrate torque wrench to 2.0 N·m before fastening titanium screws.' },
      { id: 'b2', text: 'Record lot number and calibration timestamp on handover sheet.' },
      { id: 'b3', text: 'Inspect pressure manometer reading for baseline zero alignment.' },
    ]);

    const index = createHybridRetrievalIndex(guide);
    const hits = index.search('calibrate torque wrench 2.0 N·m', {
      rrfK: 60,
      rerank: false,
      mmrLambda: 1.0,
      topK: 3,
    });

    assert.ok(hits.length >= 1);
    const top = hits[0];
    assert.equal(top.passage.blockId, 'b1');
    assert.equal(top.bm25Rank, 1);
    assert.equal(top.denseRank, 1);
    const expectedRrf = 1 / (60 + 1) + 1 / (60 + 1);
    assert.ok(Math.abs(top.rrfScore - expectedRrf) < 1e-12);
  });

  it('enforces negation/polarity-aware pairwise reranking so prohibitions separate cleanly from positive steps', () => {
    const guide = makeGuide([
      {
        id: 'b1',
        text: 'DO NOT reuse the single-use cannula after surgical irrigation; discard immediately.',
      },
      {
        id: 'b2',
        text: 'Flush the sterile cannula with saline solution prior to insertion.',
      },
      {
        id: 'b3',
        text: 'Inspect cannula packaging seal for sterility indicator before use.',
      },
    ]);

    const index = createHybridRetrievalIndex(guide);

    // Positive operational query should penalize NEGATED_PROHIBITED passage b1
    const posHits = index.search('cannula sterile insertion saline', {
      expectedPolarity: 'positive',
      topK: 3,
    });
    assert.notEqual(posHits[0].passage.blockId, 'b1');
    const b1Pos = posHits.find((h) => h.passage.blockId === 'b1');
    if (b1Pos) {
      assert.equal(b1Pos.polarityAligned, false);
    }

    // Prohibition/hazard query should promote NEGATED_PROHIBITED passage b1 to rank #1
    const prohibHits = index.search('prohibited reuse cannula do not', {
      expectedPolarity: 'auto',
      topK: 3,
    });
    assert.equal(prohibHits[0].passage.blockId, 'b1');
    assert.equal(prohibHits[0].polarityAligned, true);
  });

  it('penalizes directional antonym contradictions during pairwise reranking', () => {
    const guide = makeGuide([
      { id: 'b1', text: 'Close the outlet valve counterclockwise to depressurize the chamber.' },
      { id: 'b2', text: 'Open the inlet valve clockwise to pressurize the chamber.' },
    ]);

    const index = createHybridRetrievalIndex(guide);
    const hits = index.search('Open inlet valve clockwise', { topK: 2, mmrLambda: 1.0 });

    assert.equal(hits[0].passage.blockId, 'b2');
    assert.equal(hits[0].polarityAligned, true);
    assert.equal(hits[1].passage.blockId, 'b1');
    assert.equal(hits[1].polarityAligned, false);
  });

  it('supports optional async DenseEmbedder hook and blends neural cosine vectors deterministically', async () => {
    const guide = makeGuide([
      { id: 'b1', text: 'Alpha chamber thermal ramp procedure.' },
      { id: 'b2', text: 'Beta sterile draping verification checklist.' },
    ]);

    let calls = 0;
    const mockEmbedder: DenseEmbedder = async (texts) => {
      calls++;
      return texts.map((t) => {
        if (/beta|drap|sterile/iu.test(t)) return new Float32Array([0, 1, 0, 0]);
        return new Float32Array([1, 0, 0, 0]);
      });
    };

    const index = createHybridRetrievalIndex(guide);
    const hits = await hybridRetrieveAsync(index, 'sterile draping', {
      embedder: mockEmbedder,
      topK: 2,
    });

    assert.ok(calls >= 2);
    assert.equal(hits[0].passage.blockId, 'b2');
    assert.ok(hits[0].denseScore > hits[1].denseScore);
  });

  it('applies MMR diversity selection to avoid near-duplicate results dominating top-K', () => {
    const guide = makeGuide([
      { id: 'b1', text: 'Maintain incubator temperature at 37 °C for 15 minutes during assay.' },
      { id: 'b2', text: 'Maintain incubator temperature at 37 °C for 15 minutes during assay check.' },
      { id: 'b3', text: 'Record operator badge ID and calibration certificate before starting assay.' },
    ]);

    const index = createHybridRetrievalIndex(guide);
    const diverse = index.search('incubator temperature 37 °C operator assay', {
      topK: 2,
      mmrLambda: 0.45,
    });

    assert.equal(diverse.length, 2);
    assert.equal(diverse[0].passage.blockId, 'b1');
    assert.equal(diverse[1].passage.blockId, 'b3');
  });

  it('supports Channel 3 entity/stage graph proximity boosting, source/stage filters, and BM25 ablation mode', () => {
    const guide = makeGuide([
      { id: 'b1', text: 'Inspect calibration seal on pressure gauge prior to procedure.' },
      { id: 'b2', text: 'Inspect calibration seal on pressure gauge and log device ID.' },
      { id: 'b3', text: 'Prepare sterile drapes and gowning supplies in anteroom.' },
    ]);

    const index = createHybridRetrievalIndex(guide, {
      ml: {
        entities: [
          {
            id: 'ent-gauge',
            type: 'TOOL_MATERIAL',
            canonicalName: 'Pressure Gauge',
            citations: [
              {
                sourceId: 'src-1',
                sourceName: 'clinical-protocol.pdf',
                page: 1,
                blockId: 'b2',
                line: 1,
                start: 0,
                end: 20,
                quote: 'Inspect calibration ',
                method: 'native',
              },
            ],
          },
        ],
      },
    });

    const graphHits = index.search('calibration seal pressure gauge', {
      boostEntityIds: ['ent-gauge'],
      rrfK: 60,
      rerank: false,
      mmrLambda: 1.0,
      topK: 3,
    });

    assert.equal(graphHits[0].passage.blockId, 'b2');
    assert.equal(graphHits[0].graphRank, 1);
    assert.ok(graphHits[0].graphScore > 0);

    // Pure BM25 ablation mode
    const bm25Only = index.search('drapes gowning anteroom', {
      mode: 'bm25',
      rerank: false,
      topK: 2,
    });
    assert.equal(bm25Only[0].passage.blockId, 'b3');
    assert.ok(bm25Only[0].bm25Score > 0);

    // Non-matching sourceIdFilter yields empty cleanly
    const empty = index.search('calibration', { sourceIdFilter: 'non-existent' });
    assert.equal(empty.length, 0);
  });

  it('handles OCR subword typos and canonical SI unit equivalence in pairwise reranking', () => {
    const guide = makeGuide([
      { id: 'b1', text: 'Hold thermal sterilization cycle for 2 minutes at 121 °C.' },
      { id: 'b2', text: 'Hold thermal sterilization cycle for 15 minutes at 121 °C.' },
      { id: 'b3', text: 'Verify sterilizat1on batch badge before unloading autoclave.' },
    ]);

    const index = createHybridRetrievalIndex(guide);

    // Query in seconds (120 s === 2 min) should rank b1 above conflicting 15 minutes (b2)
    const unitHits = index.search('thermal sterilization cycle 120 s 121 °C', {
      topK: 3,
      mmrLambda: 1.0,
    });
    assert.equal(unitHits[0].passage.blockId, 'b1');

    // Dense subword n-grams recover OCR-corrupted "sterilizat1on"
    const typoHits = index.search('sterilization batch badge autoclave', {
      topK: 3,
    });
    assert.equal(typoHits[0].passage.blockId, 'b3');
  });
});
