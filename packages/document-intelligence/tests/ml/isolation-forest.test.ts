import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IsolationForest,
  PAGE_FEATURE_BASELINE,
  STAGE_FEATURE_BASELINE,
  TABLE_FEATURE_BASELINE,
  anomalySeverity,
  averagePathLength,
  detectBundleAnomalies,
  gaussian,
  generateReferenceCloud,
  harmonic,
  mulberry32,
} from '../../src/ml/isolation-forest.ts';

const cleanPage = (): Record<string, number> =>
  Object.fromEntries(PAGE_FEATURE_BASELINE.map((spec) => [spec.name, spec.mean]));

const degradedPage = (): Record<string, number> => ({
  ...cleanPage(),
  estimatedCer: 0.28,
  ocrConfidenceDeficit: 0.45,
  p10ConfidenceDeficit: 0.7,
  oovGibberishRatio: 0.12,
});

test('mulberry32 is deterministic and uniform in [0, 1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  let sum = 0;
  for (let i = 0; i < 5000; i += 1) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
    sum += x;
  }
  assert.ok(Math.abs(sum / 5000 - 0.5) < 0.02);
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
});

test('gaussian has ~zero mean and unit variance', () => {
  const rng = mulberry32(7);
  let sum = 0;
  let sumSq = 0;
  const n = 20000;
  for (let i = 0; i < n; i += 1) {
    const z = gaussian(rng);
    assert.ok(Number.isFinite(z));
    sum += z;
    sumSq += z * z;
  }
  const mean = sum / n;
  assert.ok(Math.abs(mean) < 0.03);
  assert.ok(Math.abs(sumSq / n - mean * mean - 1) < 0.05);
});

test('harmonic and c(n) match Liu et al.', () => {
  assert.equal(harmonic(0), 0);
  assert.equal(harmonic(1), 1);
  assert.ok(Math.abs(harmonic(4) - 25 / 12) < 1e-12);
  let exact = 0;
  for (let i = 1; i <= 1000; i += 1) exact += 1 / i;
  assert.ok(Math.abs(harmonic(1000) - exact) < 1e-9);

  assert.equal(averagePathLength(0), 0);
  assert.equal(averagePathLength(1), 0);
  assert.equal(averagePathLength(2), 1);
  assert.ok(Math.abs(averagePathLength(3) - (2 * 1.5 - 4 / 3)) < 1e-12);
  assert.ok(Math.abs(averagePathLength(256) - (2 * harmonic(255) - (2 * 255) / 256)) < 1e-12);
  assert.ok(Math.abs(averagePathLength(256) - 10.249) < 1e-3);
  assert.equal(averagePathLength(Number.NaN), 0);
});

test('reference cloud is seeded, clamped and has the baseline dimensionality', () => {
  const a = generateReferenceCloud(PAGE_FEATURE_BASELINE, 48, 5);
  const b = generateReferenceCloud(PAGE_FEATURE_BASELINE, 48, 5);
  assert.deepEqual(a, b);
  assert.equal(a.length, 48);
  for (const row of a) {
    assert.equal(row.length, 10);
    row.forEach((v, j) => {
      const spec = PAGE_FEATURE_BASELINE[j];
      assert.ok(v >= (spec.min ?? -Infinity) && v <= (spec.max ?? Infinity));
    });
  }
  assert.deepEqual(generateReferenceCloud(PAGE_FEATURE_BASELINE, 0), []);
  assert.equal(STAGE_FEATURE_BASELINE.length, 10);
  assert.equal(TABLE_FEATURE_BASELINE.length, 8);
});

test('IsolationForest is deterministic and separates outliers', () => {
  const rng = mulberry32(99);
  const X: number[][] = [];
  for (let i = 0; i < 120; i += 1) X.push([gaussian(rng), gaussian(rng), gaussian(rng)]);
  const probes = [[0, 0, 0], [8, 0, 0], [0, -7, 6]];
  // Isolation Forest scores relative to its training distribution: outliers must be part of the fit
  // (exactly what the hybrid reference ∪ bundle fit in detectBundleAnomalies does).
  X.push(probes[1], probes[2]);
  const f1 = new IsolationForest({ seed: 3, trees: 100, subsampleSize: 128 }).fit(X);
  const f2 = new IsolationForest({ seed: 3, trees: 100, subsampleSize: 128 }).fit(X);
  assert.deepEqual(f1.scoreSamples(probes), f2.scoreSamples(probes));
  const [inlier, outA, outB] = f1.scoreSamples(probes);
  assert.ok(inlier < 0.5, `inlier ${inlier}`);
  assert.ok(outA > 0.65 && outB > 0.65, `outliers ${outA} ${outB}`);
  assert.ok(f1.pathLength([0, 0, 0]) > f1.pathLength([8, 0, 0]));
  assert.equal(f1.sampleSize, 122);

  const imp = f1.localDiffi([8, 0, 0]);
  assert.ok(Math.abs(imp.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.equal(imp.indexOf(Math.max(...imp)), 0);
});

test('IsolationForest edge cases', () => {
  assert.throws(() => new IsolationForest().fit([]), RangeError);
  assert.throws(() => new IsolationForest().fit([[1, 2], [3]]), RangeError);
  assert.throws(() => new IsolationForest().score([1]), Error);
  const single = new IsolationForest().fit([[1, 2]]);
  assert.equal(single.score([5, 5]), 0.5);
  const constant = new IsolationForest().fit([[1, 1], [1, 1], [1, 1]]);
  assert.deepEqual(constant.localDiffi([1, 1]), [0.5, 0.5]);
  const withNaN = new IsolationForest({ seed: 1 }).fit([[0, Number.NaN], [1, 2], [2, 4], [3, 6]]);
  assert.ok(Number.isFinite(withNaN.score([Number.NaN, 1])));
  assert.throws(() => withNaN.score([1, 2, 3]), RangeError);
});

test('detectBundleAnomalies is deterministic across repeated runs', () => {
  const input = {
    pages: [
      { id: 'p1', page: 1, features: cleanPage() },
      { id: 'p2', page: 2, features: degradedPage() },
    ],
    tables: [{ id: 't1', features: { arithmeticErrorCount: 3 } }],
  };
  const a = detectBundleAnomalies(input);
  const b = detectBundleAnomalies(input);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.notDeepEqual(detectBundleAnomalies(input, { seed: 1 }).scores, a.scores);
});

test('clean page scores below degraded page', () => {
  const report = detectBundleAnomalies(
    {
      pages: [
        { id: 'clean', page: 1, features: cleanPage() },
        { id: 'bad', page: 2, features: degradedPage() },
      ],
    },
    { minSeverity: 'normal' },
  );
  const clean = report.scores.find((s) => s.targetId === 'clean');
  const bad = report.scores.find((s) => s.targetId === 'bad');
  assert.ok(clean && bad);
  assert.ok(clean.score < bad.score, `${clean.score} vs ${bad.score}`);
  assert.equal(clean.severity, 'normal');
  assert.equal(report.findings[0].targetId, 'bad');
});

test('1-page bundle with a degraded page is flagged with CER/confidence attribution', () => {
  const report = detectBundleAnomalies({ pages: [{ id: 'p3', page: 3, sourceId: 'sop.pdf', features: degradedPage() }] });
  assert.equal(report.findings.length, 1);
  const finding = report.findings[0];
  assert.ok(finding.severity === 'warning' || finding.severity === 'critical', `${finding.severity} ${finding.score}`);
  assert.ok(finding.score >= 0.65);
  assert.equal(finding.targetKind, 'page');
  assert.equal(finding.page, 3);
  assert.equal(finding.sourceId, 'sop.pdf');
  assert.ok(finding.attributions.length >= 1 && finding.attributions.length <= 3);
  const top = finding.attributions[0];
  assert.ok(['estimatedCer', 'ocrConfidenceDeficit', 'p10ConfidenceDeficit'].includes(top.feature), top.feature);
  assert.equal(top.direction, 'above_normal');
  assert.ok(top.zScore > 1.25);
  assert.match(finding.message, /^Page 3 \(sop\.pdf\) flagged \(anomaly 0\.\d\d\): /);
  for (let i = 1; i < finding.attributions.length; i += 1) {
    assert.ok(finding.attributions[i - 1].importance >= finding.attributions[i].importance);
  }
});

test('mismatched table attributes to arithmetic/unit errors', () => {
  const report = detectBundleAnomalies({
    tables: [
      { id: 'dosing', features: { arithmeticErrorCount: 3, unitMismatchCount: 2 } },
      { id: 'clean', features: {} },
    ],
  });
  const finding = report.findings.find((f) => f.targetId === 'dosing');
  assert.ok(finding, 'dosing table should be flagged (severity >= info)');
  assert.ok(finding.score >= 0.55, String(finding.score));
  assert.ok(['arithmeticErrorCount', 'unitMismatchCount'].includes(finding.attributions[0].feature));
  assert.equal(finding.attributions[0].direction, 'above_normal');
  assert.ok(!report.findings.some((f) => f.targetId === 'clean'));
});

test('anomalous stage and Local-DIFFI importances sum to 1', () => {
  const stage = {
    missingCriteriaFlag: 1,
    missingActionFlag: 1,
    citationSparsity: 0.9,
    unresolvedEdgeFlag: 1,
  };
  const report = detectBundleAnomalies({ stages: [{ id: 's7', features: stage }] }, { minSeverity: 'normal' });
  assert.equal(report.findings[0].targetKind, 'stage');
  assert.ok(report.findings[0].score >= 0.65);

  const reference = generateReferenceCloud(STAGE_FEATURE_BASELINE, 48, 11);
  const vector = STAGE_FEATURE_BASELINE.map((spec) => (spec.name in stage ? stage[spec.name as keyof typeof stage] : spec.mean));
  const forest = new IsolationForest({ seed: 11 }).fit([...reference, vector]);
  for (const imp of [forest.localDiffi(vector), forest.localDiffi(vector, STAGE_FEATURE_BASELINE)]) {
    assert.equal(imp.length, 10);
    assert.ok(Math.abs(imp.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    assert.ok(imp.every((v) => v >= 0));
  }
  // Gated importances only credit features that deviate (|z| > 1.25) from the baseline.
  const gated = forest.localDiffi(vector, STAGE_FEATURE_BASELINE);
  gated.forEach((v, j) => {
    if (!(STAGE_FEATURE_BASELINE[j].name in stage)) assert.equal(v, 0);
  });
  // All-normal vector → gating would zero everything → falls back to ungated, still sums to 1.
  const normal = STAGE_FEATURE_BASELINE.map((spec) => spec.mean);
  const fallback = forest.localDiffi(normal, STAGE_FEATURE_BASELINE);
  assert.ok(Math.abs(fallback.reduce((a, b) => a + b, 0) - 1) < 1e-12);
});

test('severity buckets and minSeverity filtering', () => {
  assert.equal(anomalySeverity(0.5), 'normal');
  assert.equal(anomalySeverity(0.6), 'info');
  assert.equal(anomalySeverity(0.7), 'warning');
  assert.equal(anomalySeverity(0.8), 'critical');
  assert.equal(anomalySeverity(Number.NaN), 'normal');
  const input = { pages: [{ id: 'c', features: cleanPage() }, { id: 'd', features: degradedPage() }] };
  const crit = detectBundleAnomalies(input, { minSeverity: 'critical' });
  assert.ok(crit.findings.every((f) => f.severity === 'critical'));
  assert.equal(crit.scores.length, 2);
  assert.deepEqual(detectBundleAnomalies({}), { findings: [], scores: [] });
});

test('array features and NaN imputation', () => {
  const vec = PAGE_FEATURE_BASELINE.map((s) => s.mean);
  vec[0] = Number.NaN;
  const report = detectBundleAnomalies({ pages: [{ id: 'a', features: vec.slice(0, 5) }] }, { minSeverity: 'normal' });
  assert.equal(report.scores.length, 1);
  assert.ok(Number.isFinite(report.scores[0].score));
  assert.equal(report.scores[0].severity, 'normal');
});

test('works on a 12-document bundle with one degraded page', () => {
  const pages = Array.from({ length: 12 }, (_, i) => ({
    id: `doc${i}-p1`,
    page: 1,
    sourceId: `doc${i}`,
    features: i === 7 ? degradedPage() : { ...cleanPage(), boxFragmentation: 0.1 + 0.005 * i },
  }));
  const report = detectBundleAnomalies({ pages });
  assert.equal(report.scores.length, 12);
  assert.equal(report.findings[0]?.targetId, 'doc7-p1');
  assert.ok(report.findings.every((f, i, arr) => i === 0 || arr[i - 1].score >= f.score));
});
