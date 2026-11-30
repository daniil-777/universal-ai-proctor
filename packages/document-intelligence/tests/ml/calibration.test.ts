import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHANNEL_CALIBRATORS,
  applyIsotonic,
  applyPlatt,
  calibrateConfidence,
  computeBrierScore,
  computeECE,
  fitIsotonicPava,
  fitPlattScaler,
  logit,
  mulberry32,
  routeHitlDecision,
  sigmoid,
  type CalibrationChannel,
} from '../../src/ml/index.ts';

test('sigmoid and logit are numerically stable and inverse on valid probabilities', () => {
  for (const p of [0.01, 0.25, 0.5, 0.85, 0.99]) {
    assert.ok(Math.abs(sigmoid(logit(p)) - p) < 1e-12);
  }
  assert.ok(Number.isFinite(sigmoid(1000)) && sigmoid(1000) <= 1);
  assert.ok(Number.isFinite(sigmoid(-1000)) && sigmoid(-1000) >= 0);
});

test('Platt scaling and PAVA isotonic calibration are monotonic and reduce Brier and ECE on miscalibrated scores', () => {
  // Generate systematically overconfident raw scores: raw = true^0.35
  const rng = mulberry32(999);
  const rawProbs: number[] = [];
  const rawLogits: number[] = [];
  const labels: number[] = [];

  for (let i = 0; i < 400; i++) {
    const trueP = 0.05 + 0.9 * (i / 399);
    const overconfP = Math.min(0.995, Math.pow(trueP, 0.35));
    const y = rng() < trueP ? 1 : 0;
    rawProbs.push(overconfP);
    rawLogits.push(logit(overconfP));
    labels.push(y);
  }

  const rawBrier = computeBrierScore(rawProbs, labels);
  const rawEce = computeECE(rawProbs, labels, 10).ece;

  // Platt scaling
  const platt = fitPlattScaler(rawLogits, labels);
  assert.equal(platt.converged, true);
  assert.ok(platt.a < 0, `Expected negative Platt slope a, got ${platt.a}`);
  const plattProbs = rawLogits.map((z) => applyPlatt(z, platt));
  for (let i = 1; i < plattProbs.length; i++) {
    assert.ok(plattProbs[i] >= plattProbs[i - 1] - 1e-12, 'Platt output must be monotonic');
  }
  const plattBrier = computeBrierScore(plattProbs, labels);
  const plattEce = computeECE(plattProbs, labels, 10).ece;
  assert.ok(plattBrier < rawBrier * 0.85, `Expected Platt Brier reduction (${plattBrier} vs ${rawBrier})`);
  assert.ok(plattEce < rawEce * 0.5, `Expected Platt ECE reduction (${plattEce} vs ${rawEce})`);

  // PAVA Isotonic regression
  const iso = fitIsotonicPava(rawProbs, labels);
  const isoProbs = rawProbs.map((s) => applyIsotonic(s, iso));
  for (let i = 1; i < isoProbs.length; i++) {
    assert.ok(isoProbs[i] >= isoProbs[i - 1] - 1e-12, 'PAVA Isotonic output must be monotonically non-decreasing');
  }
  const isoBrier = computeBrierScore(isoProbs, labels);
  const isoEce = computeECE(isoProbs, labels, 10).ece;
  assert.ok(isoBrier < rawBrier * 0.85, `Expected PAVA Brier reduction (${isoBrier} vs ${rawBrier})`);
  assert.ok(isoEce < rawEce * 0.5, `Expected PAVA ECE reduction (${isoEce} vs ${rawEce})`);
});

test('computeBrierScore and computeECE match exact hand-computed values', () => {
  // 4 samples in two bins: [0.1, 0.1] with labels [0, 0] -> gap 0.1; [0.9, 0.9] with labels [1, 0] -> acc 0.5, gap 0.4
  // Expected ECE = 0.5 * 0.1 + 0.5 * 0.4 = 0.25, MCE = 0.40
  const probs = [0.1, 0.1, 0.9, 0.9];
  const labels = [0, 0, 1, 0];
  const ece = computeECE(probs, labels, 10);
  assert.ok(Math.abs(ece.ece - 0.25) < 1e-6);
  assert.ok(Math.abs(ece.mce - 0.4) < 1e-6);

  // Expected Brier = (0.01 + 0.01 + 0.01 + 0.81) / 4 = 0.21
  const brier = computeBrierScore(probs, labels);
  assert.ok(Math.abs(brier - 0.21) < 1e-12);
});

test('channel calibrators dampen overconfident OCR/VLM channels and preserve exact additive Shapley logit sum', () => {
  const channels = Object.keys(DEFAULT_CHANNEL_CALIBRATORS) as CalibrationChannel[];
  assert.ok(channels.length >= 9);
  assert.ok(channels.includes('finding-entailment'));

  const nativeCal = calibrateConfidence(0.88, 'native-structured', { corroboratedSources: 2 });
  const tessCal = calibrateConfidence(0.88, 'ocr-tesseract', { ocrCer: 0.22, anomalyScore: 0.7 });
  const vlmCal = calibrateConfidence(0.88, 'vlm-proposal');
  assert.ok(nativeCal.calibratedProbability > tessCal.calibratedProbability);
  assert.ok(nativeCal.calibratedProbability > vlmCal.calibratedProbability);

  for (const res of [nativeCal, tessCal, vlmCal]) {
    const sum = res.attributions.reduce((acc, a) => acc + a.logOddsDelta, 0);
    assert.ok(
      Math.abs(res.priorLogit + sum - res.finalLogit) < 1e-11,
      `Calibrated Shapley additivity violated for ${res.channel}: ${res.priorLogit} + ${sum} !== ${res.finalLogit}`,
    );
  }
});

test('routeHitlDecision enforces Bayes thresholds, safety-critical priority > informational, hard overrides, and exact Shapley additivity', () => {
  // Procedural cutoffs: C_FA=5, C_FR=4, C_rev=1 -> tau_accept = 0.80, tau_reject = 0.25
  assert.equal(routeHitlDecision(0.92, 'procedural').route, 'auto-accept');
  assert.equal(routeHitlDecision(0.65, 'procedural').route, 'hitl-review');
  assert.equal(routeHitlDecision(0.12, 'procedural').route, 'abstain');

  // Same calibrated probability 0.85 across profiles:
  // safety-critical (tau_accept = 0.9167) -> hitl-review; procedural (0.80) -> auto-accept; informational (0.60) -> auto-accept
  const safety = routeHitlDecision(0.85, 'safety-critical');
  const procedural = routeHitlDecision(0.85, 'procedural');
  const informational = routeHitlDecision(0.85, 'informational');
  assert.equal(safety.route, 'hitl-review');
  assert.equal(procedural.route, 'auto-accept');
  assert.equal(informational.route, 'auto-accept');
  assert.ok(safety.priorityScore > procedural.priorityScore);
  assert.ok(procedural.priorityScore > informational.priorityScore);

  // Hard deterministic override forces HITL review even at p = 0.99
  const tess = calibrateConfidence(0.85, 'ocr-tesseract', { hasContradiction: true });
  const overridden = routeHitlDecision(0.99, 'procedural', {
    hasProhibitionCollision: true,
    priorLogit: tess.priorLogit,
    attributions: tess.attributions,
  });
  assert.equal(overridden.route, 'hitl-review');
  assert.equal(overridden.hardOverrideApplied, true);
  assert.equal(overridden.priority, 'critical');

  // Exact additive log-odds Shapley invariant across all decisions
  for (const dec of [safety, procedural, informational, overridden]) {
    const sum = dec.attributions.reduce((acc, a) => acc + a.logOddsDelta, 0);
    assert.ok(
      Math.abs(dec.priorLogit + sum - dec.finalLogit) < 1e-11,
      `HITL Shapley sum violated: ${dec.priorLogit} + ${sum} !== ${dec.finalLogit}`,
    );
  }
});
