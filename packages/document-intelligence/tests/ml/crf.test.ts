import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CRF_NUM_TAGS,
  CRF_TAG_INDEX,
  CRF_TAGS,
  applyBioTransitionMask,
  computeSpanMarginal,
  computeTokenEmissions,
  decodeCrfSequence,
  extractCrfSpans,
  forwardBackward,
  isValidBioStart,
  isValidBioTransition,
  logSumExp,
  mulberry32,
  tokenizeForCrf,
  trainLinearChainCrf,
  viterbiDecode,
  type CrfTag,
} from '../../src/ml/index.ts';

function isValidBioSequence(tagIds: readonly number[]): boolean {
  if (tagIds.length === 0) return true;
  if (!isValidBioStart(tagIds[0])) return false;
  for (let i = 1; i < tagIds.length; i++) {
    if (!isValidBioTransition(tagIds[i - 1], tagIds[i])) return false;
  }
  return true;
}

test('hard structural BIO mask guarantees 0% invalid BIO transitions across 500 adversarial emission matrices', () => {
  const rng = mulberry32(0x1337beef);
  const S = CRF_NUM_TAGS;

  for (let trial = 0; trial < 500; trial++) {
    const T = 3 + (trial % 18);
    const emissions: Float64Array[] = [];
    for (let t = 0; t < T; t++) {
      const row = new Float64Array(S);
      for (let s = 0; s < S; s++) {
        // Inject extreme +80 spikes onto I-* tags to tempt illegal transitions
        const isInside = CRF_TAGS[s].startsWith('I-');
        row[s] = isInside && rng() < 0.35 ? 40 + rng() * 60 : (rng() - 0.5) * 20;
      }
      emissions.push(row);
    }

    // Even when a caller supplies unmasked positive transitions, viterbiDecode & forwardBackward
    // MUST enforce the -Infinity structural BIO mask by default.
    const adversarialParams = {
      numTags: S,
      transitions: new Float64Array(S * S).fill(5.0),
      startTransitions: new Float64Array(S).fill(5.0),
      endTransitions: new Float64Array(S).fill(1.0),
    };

    const decoded = viterbiDecode(emissions, adversarialParams);
    assert.equal(decoded.tags.length, T);
    assert.ok(
      isValidBioSequence(decoded.tagIds),
      `Invalid BIO sequence on trial ${trial}: ${decoded.tags.join(' ')}`,
    );

    const fb = forwardBackward(emissions, adversarialParams);
    assert.ok(Number.isFinite(fb.logZ));
    // At t = 0, every I-* state must have exact posterior probability 0.
    for (let s = 0; s < S; s++) {
      if (CRF_TAGS[s].startsWith('I-')) {
        assert.equal(fb.posteriors[0][s], 0);
      }
    }
  }
});

test('Viterbi and Forward-Backward match exact brute-force enumeration over all 15^3 BIO sequences', () => {
  const S = CRF_NUM_TAGS;
  const T = 3; // 15^3 = 3,375 total sequences
  const rng = mulberry32(0x42cafe);

  const emissions: Float64Array[] = Array.from({ length: T }, () => {
    const row = new Float64Array(S);
    for (let s = 0; s < S; s++) row[s] = (rng() - 0.5) * 4;
    return row;
  });

  const transitions = new Float64Array(S * S);
  const startTransitions = new Float64Array(S);
  const endTransitions = new Float64Array(S);
  for (let i = 0; i < S * S; i++) transitions[i] = (rng() - 0.5) * 2;
  for (let s = 0; s < S; s++) {
    startTransitions[s] = (rng() - 0.5) * 2;
    endTransitions[s] = (rng() - 0.5) * 2;
  }
  applyBioTransitionMask(transitions, startTransitions);

  const params = { numTags: S, transitions, startTransitions, endTransitions };

  let bruteBestScore = -Infinity;
  let bruteBestPath: number[] = [];
  const validScores: number[] = [];
  const validPaths: { path: number[]; score: number }[] = [];

  for (let s0 = 0; s0 < S; s0++) {
    if (!isValidBioStart(s0)) continue;
    for (let s1 = 0; s1 < S; s1++) {
      if (!isValidBioTransition(s0, s1)) continue;
      for (let s2 = 0; s2 < S; s2++) {
        if (!isValidBioTransition(s1, s2)) continue;
        const score =
          startTransitions[s0] +
          emissions[0][s0] +
          transitions[s0 * S + s1] +
          emissions[1][s1] +
          transitions[s1 * S + s2] +
          emissions[2][s2] +
          endTransitions[s2];
        validScores.push(score);
        validPaths.push({ path: [s0, s1, s2], score });
        if (score > bruteBestScore) {
          bruteBestScore = score;
          bruteBestPath = [s0, s1, s2];
        }
      }
    }
  }

  const bruteLogZ = logSumExp(validScores);

  // Exact Viterbi optimum matches brute-force argmax
  const vit = viterbiDecode(emissions, params);
  assert.deepEqual(vit.tagIds, bruteBestPath);
  assert.ok(Math.abs(vit.score - bruteBestScore) < 1e-10);

  // Exact Forward-Backward logZ and per-token posteriors match brute-force marginals
  const fb = forwardBackward(emissions, params);
  assert.ok(Math.abs(fb.logZ - bruteLogZ) < 1e-10);

  for (let t = 0; t < T; t++) {
    let rowSum = 0;
    for (let s = 0; s < S; s++) {
      rowSum += fb.posteriors[t][s];
      let bruteProb = 0;
      for (const item of validPaths) {
        if (item.path[t] === s) bruteProb += Math.exp(item.score - bruteLogZ);
      }
      assert.ok(
        Math.abs(fb.posteriors[t][s] - bruteProb) < 1e-10,
        `Token posterior mismatch at t=${t}, s=${s}`,
      );
    }
    assert.ok(Math.abs(rowSum - 1.0) < 1e-10, `Row ${t} posteriors summed to ${rowSum}`);
  }

  // Exact sequence-level span marginals match brute-force sum of paths with maximal span [a..b]
  const testSpans: [number, number, 'ACTION' | 'OBJECT_TOOL' | 'METRIC_TIME'][] = [
    [0, 0, 'ACTION'],
    [0, 1, 'OBJECT_TOOL'],
    [1, 2, 'METRIC_TIME'],
    [0, 2, 'OBJECT_TOOL'],
  ];
  for (const [a, b, label] of testSpans) {
    const bIdx = CRF_TAG_INDEX[`B-${label}`];
    const iIdx = CRF_TAG_INDEX[`I-${label}`];
    let bruteSpanProb = 0;
    for (const item of validPaths) {
      let ok = item.path[a] === bIdx;
      for (let t = a + 1; t <= b && ok; t++) {
        if (item.path[t] !== iIdx) ok = false;
      }
      if (ok && b + 1 < T && item.path[b + 1] === iIdx) ok = false;
      if (ok) bruteSpanProb += Math.exp(item.score - bruteLogZ);
    }
    const exactSpanProb = computeSpanMarginal(fb, emissions, label, a, b, params);
    assert.ok(
      Math.abs(exactSpanProb - bruteSpanProb) < 1e-10,
      `Span marginal mismatch for [${a}..${b}] ${label}: got ${exactSpanProb}, expected ${bruteSpanProb}`,
    );
  }
});

test('extractCrfSpans extracts actions, actors, tools, timings, conditions, hazards, and criteria from SOP prose', () => {
  const sop =
    'The scrub nurse must sterilize the optical probe at 121 °C for 15 ± 2 min before insertion. ' +
    'If the seal is broken, do not reuse the disposable catheter; high voltage hazard. ' +
    'The QA inspector tightens the 10mm torque wrench to 25 Nm and confirms LED turns solid green with zero leakage.';

  const result = decodeCrfSequence(sop);
  assert.ok(isValidBioSequence(result.tagIds));
  assert.ok(result.sequenceProbability > 0 && result.sequenceProbability <= 1.000001);

  const spans = extractCrfSpans(sop);
  assert.ok(spans.length >= 8, `Expected rich span extraction, got ${spans.length}`);

  // Verify exact UTF-16 offset provenance and normalized posteriors
  for (const row of result.posteriors) {
    const sum = row.reduce((acc, p) => acc + p, 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-6);
  }
  for (const span of spans) {
    assert.equal(sop.slice(span.start, span.end), span.text);
    assert.ok(span.marginalProbability > 0 && span.marginalProbability <= 1.000001);
    assert.ok(span.tokens.length >= 1);
  }

  const byLabel = (label: string) =>
    spans.filter((s) => s.label === label).map((s) => s.text.toLowerCase());

  assert.ok(byLabel('ACTOR').some((t) => t.includes('scrub nurse')), `ACTORs: ${byLabel('ACTOR').join(', ')}`);
  assert.ok(byLabel('ACTOR').some((t) => t.includes('qa inspector')), `ACTORs: ${byLabel('ACTOR').join(', ')}`);
  assert.ok(byLabel('ACTION').some((t) => t.includes('sterilize')), `ACTIONs: ${byLabel('ACTION').join(', ')}`);
  assert.ok(byLabel('ACTION').some((t) => t.includes('tightens')), `ACTIONs: ${byLabel('ACTION').join(', ')}`);
  assert.ok(byLabel('OBJECT_TOOL').some((t) => t.includes('optical probe')), `TOOLs: ${byLabel('OBJECT_TOOL').join(', ')}`);
  assert.ok(byLabel('OBJECT_TOOL').some((t) => t.includes('torque wrench')), `TOOLs: ${byLabel('OBJECT_TOOL').join(', ')}`);
  assert.ok(byLabel('METRIC_TIME').some((t) => t.includes('121 °c')), `METRICs: ${byLabel('METRIC_TIME').join(', ')}`);
  assert.ok(byLabel('METRIC_TIME').some((t) => t.includes('15 ± 2 min')), `METRICs: ${byLabel('METRIC_TIME').join(', ')}`);
  assert.ok(byLabel('METRIC_TIME').some((t) => t.includes('25 nm')), `METRICs: ${byLabel('METRIC_TIME').join(', ')}`);
  assert.ok(byLabel('CONDITION').some((t) => t.includes('if') || t.includes('before')), `CONDITIONs: ${byLabel('CONDITION').join(', ')}`);
  assert.ok(byLabel('HAZARD_PROHIBITION').some((t) => t.includes('do not reuse')), `HAZARDs: ${byLabel('HAZARD_PROHIBITION').join(', ')}`);
  assert.ok(byLabel('CRITERION').some((t) => t.includes('led') || t.includes('zero leakage')), `CRITERIONs: ${byLabel('CRITERION').join(', ')}`);
});

test('emissionBoost ONNX hook and online trainLinearChainCrf work cleanly while keeping BIO invariants', () => {
  const sentence = 'Inspect the Widget-X99 chamber.';
  const tokens = tokenizeForCrf(sentence);
  const boostHook = (rawTokens: readonly string[]) =>
    rawTokens.map((tok) => {
      const boost = new Float32Array(CRF_NUM_TAGS);
      if (tok === 'Widget-X99') boost[CRF_TAG_INDEX['B-OBJECT_TOOL']] = 6.0;
      return boost;
    });

  const emissions = computeTokenEmissions(tokens, undefined, { emissionBoost: boostHook });
  const fb = forwardBackward(emissions);
  for (const row of fb.posteriors) {
    const sum = row.reduce((acc, p) => acc + p, 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-6);
  }

  const boostedSpans = extractCrfSpans(sentence, { emissionBoost: boostHook });
  assert.ok(boostedSpans.some((s) => s.label === 'OBJECT_TOOL' && s.text.includes('Widget-X99')));

  // Fine-tune on a custom actor token and verify it learns the new lexical entity
  const goldTags: CrfTag[] = ['B-ACTOR', 'B-ACTION', 'B-OBJECT_TOOL'];
  const trainedModel = trainLinearChainCrf(
    [{ text: 'Zorblax verifies probe', tags: goldTags }],
    { epochs: 25, learningRate: 0.3 },
  );
  const customSpans = extractCrfSpans('Zorblax verifies probe', { model: trainedModel });
  assert.ok(customSpans.some((s) => s.label === 'ACTOR' && s.text === 'Zorblax'));
});
