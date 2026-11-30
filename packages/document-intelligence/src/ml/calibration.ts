/**
 * Layers 3 & 4 — Post-Hoc Probability Calibration (Platt Scaling + PAVA Isotonic),
 * Calibration Audit Metrics (Brier Score & ECE/MCE), Cost-Sensitive 3-Way HITL
 * Expected-Risk Router, and Exact Additive Log-Odds Shapley Feature Attributions.
 *
 * Pure ES2022 TypeScript — deterministic, zero Node built-ins, works identically
 * in Browser Web Workers and Node 24.
 */

/** Parametric Platt sigmoid parameters: P(y = 1 | z) = 1 / (1 + exp(a * z + b)). */
export interface PlattParams {
  readonly a: number;
  readonly b: number;
  readonly converged?: boolean;
  readonly iterations?: number;
}

/** Single monotonic block knot learned by Pool Adjacent Violators Algorithm (PAVA). */
export interface IsotonicKnot {
  readonly x: number;
  readonly minX: number;
  readonly maxX: number;
  readonly y: number;
  readonly weight: number;
}

/** Piecewise-linear monotonic isotonic regression calibrator. */
export interface IsotonicModel {
  readonly knots: IsotonicKnot[];
}

/** Ten supported extraction & scoring channels with shipped domain-calibrated priors. */
export type CalibrationChannel =
  | 'native-structured'
  | 'native-pdf'
  | 'ocr-tesseract'
  | 'ocr-ppocrv5'
  | 'ocr-trocr'
  | 'crf-span'
  | 'spatial-kv-link'
  | 'table-recovery'
  | 'vlm-proposal'
  | 'finding-entailment';

/** Domain risk profile controlling Bayes-optimal expected-cost cutoffs and queue priority. */
export type RiskProfile = 'safety-critical' | 'procedural' | 'informational';

/** Three-way Bayes-optimal decision routes. */
export type HitlRoute = 'auto-accept' | 'hitl-review' | 'abstain';

/** Human review urgency tier. */
export type HitlPriority = 'critical' | 'high' | 'medium' | 'low';

/** Asymmetric decision cost matrix for expected-risk routing. */
export interface CostMatrix {
  /** Cost of auto-accepting an incorrect extraction (C_FA). */
  readonly falseAcceptCost: number;
  /** Cost of auto-rejecting / abstaining on a valid extraction (C_FR). */
  readonly falseRejectCost: number;
  /** Cost of routing one item to Human-in-the-Loop review (C_review). */
  readonly humanReviewCost: number;
}

/** Single equal-width reliability diagram bin emitted by {@link computeECE}. */
export interface CalibrationBin {
  readonly binIndex: number;
  readonly lower: number;
  readonly upper: number;
  readonly count: number;
  readonly avgConfidence: number;
  readonly accuracy: number;
  readonly gap: number;
}

/** Expected Calibration Error (ECE) and Max Calibration Error (MCE) audit report. */
export interface EceResult {
  readonly ece: number;
  readonly mce: number;
  readonly totalSamples: number;
  readonly bins: CalibrationBin[];
}

/**
 * Exact additive log-odds Shapley attribution entry.
 * Satisfies the efficiency axiom:
 *   priorLogit + sum(attributions[k].logOddsDelta) === finalLogit === logit(calibratedProbability)
 */
export interface FeatureAttribution {
  readonly code: string;
  readonly label: string;
  /** Exact additive contribution in log-odds (Δ logit). */
  readonly logOddsDelta: number;
  readonly direction: 'positive' | 'negative' | 'neutral';
  readonly featureValue?: number | string;
}

/** Alias matching Layer 3/4 audit blueprint terminology. */
export type AttributionReason = FeatureAttribution;

/** Contextual reliability signals fused additively in log-odds space by {@link calibrateConfidence}. */
export interface ConfidenceCalibrationFeatures {
  /** Reference-free estimated page CER in [0, 1]. */
  readonly ocrCer?: number;
  /** Number of independent documents corroborating this claim/entity (>= 2 boosts confidence). */
  readonly corroboratedSources?: number;
  /** Exact CRF Forward-Backward span marginal probability in [0, 1]. */
  readonly crfMarginal?: number;
  /** Isolation Forest anomaly score in [0, 1] (>= 0.55 reduces confidence). */
  readonly anomalyScore?: number;
  readonly hasContradiction?: boolean;
  readonly hasArithmeticError?: boolean;
  readonly hasProhibitionCollision?: boolean;
  readonly isNative?: boolean;
}

/** Output of {@link calibrateConfidence} with exact additive log-odds explanation. */
export interface CalibratedConfidenceResult {
  readonly rawScore: number;
  readonly channel: CalibrationChannel;
  readonly priorLogit: number;
  readonly channelBaseLogit: number;
  readonly finalLogit: number;
  readonly calibratedProbability: number;
  readonly attributions: FeatureAttribution[];
}

/** Optional audit context passed into {@link routeHitlDecision}. */
export interface HitlRoutingContext {
  readonly priorLogit?: number;
  readonly attributions?: readonly FeatureAttribution[];
  readonly hasHardOverride?: boolean;
  readonly overrideReasons?: readonly string[];
  readonly anomalyScore?: number;
  readonly hasContradiction?: boolean;
  readonly hasProhibitionCollision?: boolean;
  readonly hasArithmeticError?: boolean;
  readonly customCosts?: CostMatrix;
  readonly entityLabel?: string;
}

/** Cost-optimal 3-way routing decision with expected risk and additive Shapley reasons. */
export interface HitlDecision {
  readonly calibratedProbability: number;
  readonly riskProfile: RiskProfile;
  readonly route: HitlRoute;
  readonly priority: HitlPriority;
  /** Continuous risk-weighted priority score (higher = more urgent). */
  readonly priorityScore: number;
  readonly thresholds: {
    readonly accept: number;
    readonly reject: number;
  };
  readonly expectedRisk: {
    readonly autoAccept: number;
    readonly hitlReview: number;
    readonly abstain: number;
    readonly chosen: number;
  };
  readonly priorLogit: number;
  readonly finalLogit: number;
  /** Exact additive log-odds Shapley decomposition summing to (finalLogit - priorLogit). */
  readonly attributions: FeatureAttribution[];
  readonly hardOverrideApplied: boolean;
  readonly reasons: string[];
}

const PROB_EPS = 1e-6;

function clampProb(p: number): number {
  if (!Number.isFinite(p)) return 0.5;
  return p < PROB_EPS ? PROB_EPS : p > 1 - PROB_EPS ? 1 - PROB_EPS : p;
}

/** Log-odds transform logit(p) = ln(p / (1 - p)) with safe clamping. */
export function logit(p: number): number {
  const c = clampProb(p);
  return Math.log(c / (1 - c));
}

/** Overflow-safe logistic sigmoid 1 / (1 + exp(-z)). */
export function sigmoid(z: number): number {
  if (z >= 35) return 1 - PROB_EPS;
  if (z <= -35) return PROB_EPS;
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

function toBinary(label: number | boolean): number {
  if (typeof label === 'boolean') return label ? 1 : 0;
  return label > 0.5 ? 1 : 0;
}

// ---------------------------------------------------------------------------
// 1. Platt Scaling (Platt 1999 + Lin, Lin & Weng 2007 Damped Newton-Raphson)
// ---------------------------------------------------------------------------

/** Evaluate Platt sigmoid P(y = 1 | z) = 1 / (1 + exp(a * z + b)) without overflow. */
export function applyPlatt(scoreOrLogit: number, params: Pick<PlattParams, 'a' | 'b'>): number {
  const fApB = params.a * scoreOrLogit + params.b;
  if (fApB >= 0) {
    const e = Math.exp(-fApB);
    return e / (1 + e);
  }
  return 1 / (1 + Math.exp(fApB));
}

/**
 * Fit a parametric Platt sigmoid calibrator via exact Lin-Lin-Weng (2007)
 * damped Newton-Raphson with Platt (1999) regularized target smoothing:
 *   t_+ = (N_+ + 1) / (N_+ + 2),   t_- = 1 / (N_- + 2)
 *
 * Minimizes the strictly convex regularized negative log-likelihood:
 *   F(a, b) = sum_i [ (t_i - 1) * (a*z_i + b) + ln(1 + exp(a*z_i + b)) ]
 */
export function fitPlattScaler(
  logits: readonly number[],
  labels: readonly (number | boolean)[],
): PlattParams {
  const n = Math.min(logits.length, labels.length);
  if (n === 0) return { a: -1, b: 0, converged: true, iterations: 0 };

  let prior1 = 0;
  let prior0 = 0;
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const y = toBinary(labels[i]);
    ys[i] = y;
    if (y === 1) prior1++;
    else prior0++;
  }

  // Platt (1999) smoothed targets prevent infinite slopes on separable finite sets.
  const hiTarget = (prior1 + 1) / (prior1 + 2);
  const loTarget = 1 / (prior0 + 2);
  const targets = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    targets[i] = ys[i] > 0.5 ? hiTarget : loTarget;
  }

  let a = 0;
  let b = Math.log((prior0 + 1) / (prior1 + 1));

  const maxIter = 100;
  const minStep = 1e-10;
  const sigma = 1e-12;
  const eps = 1e-7;

  const evalObj = (candA: number, candB: number): number => {
    let fval = 0;
    for (let i = 0; i < n; i++) {
      const fApB = logits[i] * candA + candB;
      if (fApB >= 0) {
        fval += targets[i] * fApB + Math.log(1 + Math.exp(-fApB));
      } else {
        fval += (targets[i] - 1) * fApB + Math.log(1 + Math.exp(fApB));
      }
    }
    return fval;
  };

  let fval = evalObj(a, b);
  let converged = false;
  let iter = 0;

  for (iter = 1; iter <= maxIter; iter++) {
    let h11 = sigma;
    let h22 = sigma;
    let h21 = 0;
    let g1 = 0;
    let g2 = 0;

    for (let i = 0; i < n; i++) {
      const fApB = logits[i] * a + b;
      const p = fApB >= 0 ? Math.exp(-fApB) / (1 + Math.exp(-fApB)) : 1 / (1 + Math.exp(fApB));
      const q = fApB >= 0 ? 1 / (1 + Math.exp(-fApB)) : Math.exp(fApB) / (1 + Math.exp(fApB));
      const d2 = p * q;
      h11 += logits[i] * logits[i] * d2;
      h22 += d2;
      h21 += logits[i] * d2;
      const d1 = targets[i] - p;
      g1 += logits[i] * d1;
      g2 += d1;
    }

    if (Math.abs(g1) < eps && Math.abs(g2) < eps) {
      converged = true;
      break;
    }

    const det = h11 * h22 - h21 * h21;
    if (Math.abs(det) < 1e-24) break;

    // Exact Newton direction solving H * [dA, dB]^T = -[g1, g2]^T
    const dA = -(h22 * g1 - h21 * g2) / det;
    const dB = -(-h21 * g1 + h11 * g2) / det;
    const gd = g1 * dA + g2 * dB;

    let stepSize = 1.0;
    let accepted = false;
    while (stepSize >= minStep) {
      const newA = a + stepSize * dA;
      const newB = b + stepSize * dB;
      const newF = evalObj(newA, newB);
      if (newF <= fval + 1e-4 * stepSize * gd) {
        a = newA;
        b = newB;
        fval = newF;
        accepted = true;
        break;
      }
      stepSize *= 0.5;
    }
    if (!accepted) break;
  }

  return { a, b, converged, iterations: iter };
}

// ---------------------------------------------------------------------------
// 2. Non-Parametric Isotonic Calibration via Pool Adjacent Violators (PAVA)
// ---------------------------------------------------------------------------

/**
 * Fit an exact O(n log n) monotonic non-decreasing isotonic regression calibrator
 * using the Pool Adjacent Violators Algorithm (PAVA).
 */
export function fitIsotonicPava(
  scores: readonly number[],
  labels: readonly (number | boolean)[],
  weights?: readonly number[],
): IsotonicModel {
  const n = Math.min(scores.length, labels.length);
  if (n === 0) return { knots: [] };

  const samples: { x: number; y: number; w: number }[] = new Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = {
      x: scores[i],
      y: toBinary(labels[i]),
      w: weights && weights[i] !== undefined ? Math.max(1e-9, weights[i]) : 1,
    };
  }
  samples.sort((u, v) => u.x - v.x);

  // Merge exact score ties first so tied x values share one exact weighted average.
  interface PavaBlock {
    minX: number;
    maxX: number;
    sumXW: number;
    sumYW: number;
    weight: number;
  }

  const stack: PavaBlock[] = [];
  for (const s of samples) {
    const top = stack[stack.length - 1];
    if (top && Math.abs(top.maxX - s.x) <= 1e-12) {
      top.sumXW += s.x * s.w;
      top.sumYW += s.y * s.w;
      top.weight += s.w;
    } else {
      stack.push({
        minX: s.x,
        maxX: s.x,
        sumXW: s.x * s.w,
        sumYW: s.y * s.w,
        weight: s.w,
      });
    }

    // Pool adjacent violators whenever previous block mean > current block mean.
    while (stack.length >= 2) {
      const curr = stack[stack.length - 1];
      const prev = stack[stack.length - 2];
      if (prev.sumYW / prev.weight > curr.sumYW / curr.weight) {
        prev.maxX = curr.maxX;
        prev.sumXW += curr.sumXW;
        prev.sumYW += curr.sumYW;
        prev.weight += curr.weight;
        stack.pop();
      } else {
        break;
      }
    }
  }

  const knots: IsotonicKnot[] = stack.map((blk) => ({
    x: blk.sumXW / blk.weight,
    minX: blk.minX,
    maxX: blk.maxX,
    y: Math.min(1, Math.max(0, blk.sumYW / blk.weight)),
    weight: blk.weight,
  }));

  return { knots };
}

/**
 * Evaluate a fitted PAVA isotonic calibrator with monotonic piecewise-linear
 * interpolation between adjacent blocks and constant endpoint clamping.
 */
export function applyIsotonic(
  score: number,
  model: IsotonicModel | readonly IsotonicKnot[],
): number {
  const knots = Array.isArray(model) ? model : (model as IsotonicModel).knots;
  if (knots.length === 0) return Math.min(1, Math.max(0, score));
  if (score <= knots[0].maxX) return knots[0].y;
  const last = knots[knots.length - 1];
  if (score >= last.minX) return last.y;

  // Binary search for surrounding knots
  let lo = 0;
  let hi = knots.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (score < knots[mid].minX) hi = mid;
    else if (score > knots[mid].maxX) lo = mid;
    else return knots[mid].y;
  }

  const left = knots[lo];
  const right = knots[hi];
  if (score <= left.maxX) return left.y;
  if (score >= right.minX) return right.y;
  const span = right.minX - left.maxX;
  if (span <= 1e-12) return right.y;
  const t = (score - left.maxX) / span;
  return left.y + t * (right.y - left.y);
}

// ---------------------------------------------------------------------------
// 3. Calibration Audit Diagnostics (Brier Score & ECE / MCE)
// ---------------------------------------------------------------------------

/** Proper scoring rule Brier Score: (1/N) * sum((p_i - y_i)^2). Lower is better. */
export function computeBrierScore(
  probs: readonly number[],
  labels: readonly (number | boolean)[],
): number {
  const n = Math.min(probs.length, labels.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const diff = probs[i] - toBinary(labels[i]);
    sum += diff * diff;
  }
  return sum / n;
}

/**
 * Compute Expected Calibration Error (ECE) and Max Calibration Error (MCE)
 * over `bins` equal-width probability intervals (default 10 bins).
 */
export function computeECE(
  probs: readonly number[],
  labels: readonly (number | boolean)[],
  bins = 10,
): EceResult {
  const n = Math.min(probs.length, labels.length);
  const numBins = Math.max(1, Math.floor(bins));
  const counts = new Int32Array(numBins);
  const sumConf = new Float64Array(numBins);
  const sumAcc = new Float64Array(numBins);

  for (let i = 0; i < n; i++) {
    const p = Math.min(1, Math.max(0, probs[i]));
    const y = toBinary(labels[i]);
    const idx = Math.min(numBins - 1, Math.floor(p * numBins));
    counts[idx]++;
    sumConf[idx] += p;
    sumAcc[idx] += y;
  }

  let ece = 0;
  let mce = 0;
  const binReports: CalibrationBin[] = [];
  for (let m = 0; m < numBins; m++) {
    const count = counts[m];
    const avgConfidence = count > 0 ? sumConf[m] / count : 0;
    const accuracy = count > 0 ? sumAcc[m] / count : 0;
    const gap = count > 0 ? Math.abs(accuracy - avgConfidence) : 0;
    if (n > 0 && count > 0) {
      ece += (count / n) * gap;
      if (gap > mce) mce = gap;
    }
    binReports.push({
      binIndex: m,
      lower: Number((m / numBins).toFixed(4)),
      upper: Number(((m + 1) / numBins).toFixed(4)),
      count,
      avgConfidence: Number(avgConfidence.toFixed(6)),
      accuracy: Number(accuracy.toFixed(6)),
      gap: Number(gap.toFixed(6)),
    });
  }

  return {
    ece: Number(ece.toFixed(6)),
    mce: Number(mce.toFixed(6)),
    totalSamples: n,
    bins: binReports,
  };
}

// ---------------------------------------------------------------------------
// 4. Channel-Specific Calibrated Priors & Additive Log-Odds Confidence Engine
// ---------------------------------------------------------------------------

/**
 * Shipped conservative channel-specific Platt parameters `(a, b)` mapping raw
 * channel logit(score) -> calibrated probability via `applyPlatt(logit(raw), params)`.
 * Note: negative `a` preserves strict monotonicity (higher raw score -> higher probability).
 */
export const DEFAULT_CHANNEL_CALIBRATORS: Readonly<Record<CalibrationChannel, PlattParams>> =
  Object.freeze({
    'native-structured': { a: -1.15, b: -1.2 },
    'native-pdf': { a: -1.1, b: -0.8 },
    // Tesseract LSTM is empirically overconfident in the 0.70..0.92 range on noisy scans.
    'ocr-tesseract': { a: -0.85, b: 0.55 },
    'ocr-ppocrv5': { a: -1.0, b: 0.25 },
    // TrOCR on difficult/handwritten crops receives conservative damping unless corroborated.
    'ocr-trocr': { a: -0.9, b: 0.45 },
    // Exact CRF Forward-Backward marginals are already well-formed sequence posteriors.
    'crf-span': { a: -0.95, b: 0.1 },
    'spatial-kv-link': { a: -0.95, b: 0.2 },
    'table-recovery': { a: -0.95, b: 0.25 },
    // Lightweight local VLM proposals require strong corroboration before auto-accept.
    'vlm-proposal': { a: -0.75, b: 0.65 },
    // Local NLI / faithfulness entailment composite score calibration.
    'finding-entailment': { a: -1.0, b: 0.15 },
  });

/**
 * Map a raw extraction/model score from `channel` into a calibrated probability in (0, 1)
 * with exact additive log-odds Shapley feature attributions:
 *
 *   priorLogit (0.0) + sum(attributions.logOddsDelta) === finalLogit === logit(calibratedProbability)
 */
export function calibrateConfidence(
  rawScore: number,
  channel: CalibrationChannel,
  features?: ConfidenceCalibrationFeatures,
): CalibratedConfidenceResult {
  const params = DEFAULT_CHANNEL_CALIBRATORS[channel];
  // Treat scores in [0, 1] as probabilities/confidences; clamp safely to [0.005, 0.995] before logit.
  const boundedRaw = Math.min(0.995, Math.max(0.005, Number.isFinite(rawScore) ? rawScore : 0.5));
  const rawLogit = logit(boundedRaw);
  const channelBaseLogit = -(params.a * rawLogit + params.b);

  const priorLogit = 0; // Neutral uninformative prior logit(0.5) = 0
  const attributions: FeatureAttribution[] = [
    {
      code: `CHANNEL_${channel.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
      label: `Calibrated ${channel} base score (${boundedRaw.toFixed(3)})`,
      logOddsDelta: channelBaseLogit,
      direction: channelBaseLogit > 0.05 ? 'positive' : channelBaseLogit < -0.05 ? 'negative' : 'neutral',
      featureValue: Number(boundedRaw.toFixed(4)),
    },
  ];

  let finalLogit = priorLogit + channelBaseLogit;

  if (features) {
    if (features.isNative) {
      const delta = 0.35;
      finalLogit += delta;
      attributions.push({
        code: 'NATIVE_EXTRACTION_BONUS',
        label: 'Native digital text origin (zero visual OCR noise)',
        logOddsDelta: delta,
        direction: 'positive',
        featureValue: 1,
      });
    }
    if (features.ocrCer !== undefined && Number.isFinite(features.ocrCer) && features.ocrCer > 0.05) {
      const delta = -4.2 * (features.ocrCer - 0.05);
      finalLogit += delta;
      attributions.push({
        code: 'PAGE_CER_RISK_PENALTY',
        label: `Estimated page CER (${(features.ocrCer * 100).toFixed(1)}%) lowers reliability`,
        logOddsDelta: delta,
        direction: 'negative',
        featureValue: Number(features.ocrCer.toFixed(4)),
      });
    }
    if (features.corroboratedSources !== undefined && features.corroboratedSources >= 2) {
      const extraSources = Math.min(4, features.corroboratedSources - 1);
      const delta = 0.55 * extraSources;
      finalLogit += delta;
      attributions.push({
        code: 'CROSS_DOC_CORROBORATION',
        label: `Corroborated across ${features.corroboratedSources} independent sources`,
        logOddsDelta: delta,
        direction: 'positive',
        featureValue: features.corroboratedSources,
      });
    }
    if (features.crfMarginal !== undefined && Number.isFinite(features.crfMarginal)) {
      const delta = 0.45 * (features.crfMarginal - 0.6);
      finalLogit += delta;
      attributions.push({
        code: 'CRF_SPAN_MARGINAL',
        label: `Sequence CRF span marginal (${features.crfMarginal.toFixed(3)})`,
        logOddsDelta: delta,
        direction: delta > 0.02 ? 'positive' : delta < -0.02 ? 'negative' : 'neutral',
        featureValue: Number(features.crfMarginal.toFixed(4)),
      });
    }
    if (features.anomalyScore !== undefined && Number.isFinite(features.anomalyScore) && features.anomalyScore > 0.55) {
      const delta = -5.5 * (features.anomalyScore - 0.55);
      finalLogit += delta;
      attributions.push({
        code: 'IFOREST_ANOMALY_PENALTY',
        label: `Isolation Forest structural/quality outlier (score ${features.anomalyScore.toFixed(2)})`,
        logOddsDelta: delta,
        direction: 'negative',
        featureValue: Number(features.anomalyScore.toFixed(4)),
      });
    }
    if (features.hasContradiction) {
      const delta = -1.8;
      finalLogit += delta;
      attributions.push({
        code: 'CROSS_DOC_CONTRADICTION',
        label: 'Cross-document quantitative or polarity contradiction detected',
        logOddsDelta: delta,
        direction: 'negative',
        featureValue: 1,
      });
    }
    if (features.hasArithmeticError) {
      const delta = -1.6;
      finalLogit += delta;
      attributions.push({
        code: 'TABLE_ARITHMETIC_MISMATCH',
        label: 'Deterministic table sum/total validation failed',
        logOddsDelta: delta,
        direction: 'negative',
        featureValue: 1,
      });
    }
    if (features.hasProhibitionCollision) {
      const delta = -2.2;
      finalLogit += delta;
      attributions.push({
        code: 'PROHIBITION_COLLISION',
        label: 'Active directive collides with a NEGATED_PROHIBITED safety rule',
        logOddsDelta: delta,
        direction: 'negative',
        featureValue: 1,
      });
    }
  }

  const calibratedProbability = sigmoid(finalLogit);

  return {
    rawScore,
    channel,
    priorLogit,
    channelBaseLogit,
    finalLogit,
    calibratedProbability,
    attributions,
  };
}

// ---------------------------------------------------------------------------
// 5. Cost-Sensitive 3-Way Expected-Risk HITL Escalation Router
// ---------------------------------------------------------------------------

/**
 * Default asymmetric cost matrices by risk profile:
 * - `safety-critical`: C_FA=12, C_FR=6, C_rev=1 -> tau_accept = 0.9167, tau_reject = 0.1667
 * - `procedural`:      C_FA=5,  C_FR=4, C_rev=1 -> tau_accept = 0.8000, tau_reject = 0.2500
 * - `informational`:   C_FA=2.5,C_FR=3, C_rev=1 -> tau_accept = 0.6000, tau_reject = 0.3333
 */
export const RISK_PROFILE_COSTS: Readonly<Record<RiskProfile, CostMatrix>> = Object.freeze({
  'safety-critical': { falseAcceptCost: 12.0, falseRejectCost: 6.0, humanReviewCost: 1.0 },
  procedural: { falseAcceptCost: 5.0, falseRejectCost: 4.0, humanReviewCost: 1.0 },
  informational: { falseAcceptCost: 2.5, falseRejectCost: 3.0, humanReviewCost: 1.0 },
});

/**
 * Bayes-optimal 3-way cost-sensitive HITL decision router with exact additive
 * log-odds Shapley reason codes.
 *
 * Expected costs given calibrated probability p = P(correct | x):
 *   E[Cost(auto-accept)] = (1 - p) * C_FA
 *   E[Cost(hitl-review)] = C_review
 *   E[Cost(abstain)]     = p * C_FR
 *
 * Exact cutoffs:
 *   tau_accept = 1 - C_review / C_FA
 *   tau_reject = C_review / C_FR
 *
 * Deterministic safety invariant: any hard validation failure (contradiction,
 * prohibition collision, arithmetic error, anomalyScore >= 0.65, or explicit
 * `hasHardOverride`) escalates unconditionally to `'hitl-review'`.
 */
export function routeHitlDecision(
  calibratedProb: number,
  riskProfile: RiskProfile,
  context: HitlRoutingContext = {},
): HitlDecision {
  const p = clampProb(calibratedProb);
  const costs = context.customCosts ?? RISK_PROFILE_COSTS[riskProfile];

  const tauAccept = Math.min(1, Math.max(0, 1 - costs.humanReviewCost / costs.falseAcceptCost));
  const tauReject = Math.min(1, Math.max(0, costs.humanReviewCost / costs.falseRejectCost));

  const riskAutoAccept = (1 - p) * costs.falseAcceptCost;
  const riskHitlReview = costs.humanReviewCost;
  const riskAbstain = p * costs.falseRejectCost;

  // Deterministic hard-override triggers
  const overrideReasons: string[] = [...(context.overrideReasons ?? [])];
  if (context.hasProhibitionCollision) overrideReasons.push('PROHIBITION_COLLISION_OVERRIDE');
  if (context.hasContradiction) overrideReasons.push('CROSS_DOC_CONTRADICTION_OVERRIDE');
  if (context.hasArithmeticError) overrideReasons.push('ARITHMETIC_MISMATCH_OVERRIDE');
  if (context.anomalyScore !== undefined && context.anomalyScore >= 0.65) {
    overrideReasons.push(`IFOREST_ANOMALY_OVERRIDE:${context.anomalyScore.toFixed(2)}`);
  }
  const hardOverrideApplied = Boolean(context.hasHardOverride) || overrideReasons.length > 0;

  let route: HitlRoute;
  if (hardOverrideApplied) {
    route = 'hitl-review';
  } else if (riskAutoAccept <= riskHitlReview && riskAutoAccept <= riskAbstain) {
    route = 'auto-accept';
  } else if (riskAbstain < riskHitlReview && riskAbstain < riskAutoAccept) {
    route = 'abstain';
  } else {
    route = 'hitl-review';
  }

  const chosenRisk =
    route === 'auto-accept'
      ? riskAutoAccept
      : route === 'abstain'
        ? riskAbstain
        : riskHitlReview;

  // Exact additive log-odds Shapley attribution ledger
  const priorLogit = context.priorLogit ?? 0;
  const finalLogit = logit(p);
  const targetDelta = finalLogit - priorLogit;
  const attributions: FeatureAttribution[] = [];

  if (context.attributions && context.attributions.length > 0) {
    let acc = 0;
    for (const attr of context.attributions) {
      attributions.push(attr);
      acc += attr.logOddsDelta;
    }
    const residual = targetDelta - acc;
    if (Math.abs(residual) > 1e-12) {
      attributions.push({
        code: 'CALIBRATION_RESIDUAL_SHIFT',
        label: 'Residual probability calibration shift',
        logOddsDelta: residual,
        direction: residual > 0 ? 'positive' : 'negative',
      });
    }
  } else {
    // Decompose into explicit contextual penalties + exact calibrated evidence signal
    let allocated = 0;
    if (context.hasProhibitionCollision) {
      const d = -1.5;
      allocated += d;
      attributions.push({
        code: 'PROHIBITION_COLLISION',
        label: 'Prohibition collision penalty',
        logOddsDelta: d,
        direction: 'negative',
        featureValue: 1,
      });
    }
    if (context.hasContradiction) {
      const d = -1.2;
      allocated += d;
      attributions.push({
        code: 'CROSS_DOC_CONTRADICTION',
        label: 'Cross-document contradiction penalty',
        logOddsDelta: d,
        direction: 'negative',
        featureValue: 1,
      });
    }
    if (context.hasArithmeticError) {
      const d = -1.0;
      allocated += d;
      attributions.push({
        code: 'TABLE_ARITHMETIC_MISMATCH',
        label: 'Table arithmetic mismatch penalty',
        logOddsDelta: d,
        direction: 'negative',
        featureValue: 1,
      });
    }
    if (context.anomalyScore !== undefined && context.anomalyScore > 0.55) {
      const d = -3.0 * (context.anomalyScore - 0.55);
      allocated += d;
      attributions.push({
        code: 'IFOREST_ANOMALY_PENALTY',
        label: `Isolation Forest outlier score (${context.anomalyScore.toFixed(2)})`,
        logOddsDelta: d,
        direction: 'negative',
        featureValue: Number(context.anomalyScore.toFixed(4)),
      });
    }
    const evidenceDelta = targetDelta - allocated;
    attributions.unshift({
      code: 'CALIBRATED_EVIDENCE_SIGNAL',
      label: `Calibrated evidence log-odds (${(p * 100).toFixed(1)}% probability)`,
      logOddsDelta: evidenceDelta,
      direction: evidenceDelta > 0.05 ? 'positive' : evidenceDelta < -0.05 ? 'negative' : 'neutral',
      featureValue: Number(p.toFixed(4)),
    });
  }

  // Risk-weighted continuous priority score ensures safety-critical > procedural > informational
  // at equal calibrated probabilities, plus override boost for deterministic failures.
  const profileBaseBoost =
    riskProfile === 'safety-critical' ? 2.0 : riskProfile === 'procedural' ? 0.75 : 0.0;
  const overrideBonus = hardOverrideApplied ? 4.0 : 0.0;
  const priorityScore = Number((riskAutoAccept + profileBaseBoost + overrideBonus).toFixed(4));

  let priority: HitlPriority;
  if (
    context.hasProhibitionCollision ||
    (riskProfile === 'safety-critical' && (hardOverrideApplied || p < tauAccept)) ||
    priorityScore >= 6.0
  ) {
    priority = 'critical';
  } else if (hardOverrideApplied || priorityScore >= 2.5 || (route === 'hitl-review' && riskProfile === 'procedural')) {
    priority = 'high';
  } else if (route !== 'auto-accept' || priorityScore >= 1.0) {
    priority = 'medium';
  } else {
    priority = 'low';
  }

  const reasons: string[] = [
    ...overrideReasons,
    `ROUTE_${route.toUpperCase().replace(/-/g, '_')}`,
    `PROFILE_${riskProfile.toUpperCase().replace(/-/g, '_')}`,
    `P_CAL=${p.toFixed(4)}`,
    `TAU_ACCEPT=${tauAccept.toFixed(4)}`,
    `TAU_REJECT=${tauReject.toFixed(4)}`,
  ];

  return {
    calibratedProbability: Number(p.toFixed(6)),
    riskProfile,
    route,
    priority,
    priorityScore,
    thresholds: {
      accept: Number(tauAccept.toFixed(4)),
      reject: Number(tauReject.toFixed(4)),
    },
    expectedRisk: {
      autoAccept: Number(riskAutoAccept.toFixed(4)),
      hitlReview: Number(riskHitlReview.toFixed(4)),
      abstain: Number(riskAbstain.toFixed(4)),
      chosen: Number(chosenRisk.toFixed(4)),
    },
    priorLogit,
    finalLogit,
    attributions,
    hardOverrideApplied,
    reasons,
  };
}
