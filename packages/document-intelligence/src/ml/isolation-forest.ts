/**
 * Seeded Isolation Forest + Local-DIFFI root-cause attribution (blueprint Stage 6 / Layer 2.4).
 *
 * Zero-dependency, deterministic, pure-math implementation of:
 *
 * - **Isolation Forest** (Liu, Ting & Zhou, 2008). Each isolation tree recursively partitions a
 *   random subsample of size ψ by picking a random (non-constant) feature `q` and a split value
 *   `p ~ U[min_q, max_q]` of the node's samples. Anomalies are "few and different", so they are
 *   isolated close to the root. The anomaly score of a point `x` is
 *
 *       s(x, ψ) = 2^( −E[h(x)] / c(ψ) )
 *
 *   where `h(x)` is the path length in one tree (edges traversed + the `c(size)` adjustment for the
 *   unresolved samples left in the reached leaf), `E[·]` the mean over trees and `c(n)` the average
 *   path length of an unsuccessful BST search. `s → 1` means anomalous, `s ≈ 0.5` unremarkable and
 *   `s < 0.5` a dense inlier.
 *
 * - **Local-DIFFI** (Carletti, Terzi & Susto, "Interpretable Anomaly Detection with DIFFI: Depth-based
 *   Isolation Forest Feature Importance"). While `x` descends tree `t` (path length `L_t`), every
 *   split node at depth `d` that tests feature `j` contributes `(1 / L_t) · (1 / (d + 1)) · λ`
 *   (λ = local induced-imbalance coefficient, see {@link IsolationForest.localDiffi}) to the
 *   importance of `j`: features that isolate the point *early* and *quickly* receive the most
 *   credit. Contributions are averaged over trees, optionally gated by the robust deviation
 *   `|z_j| > 1.25` w.r.t. a healthy baseline (so that splits on perfectly normal features that merely
 *   happened to lie on the path are not blamed) and normalised to sum to 1.
 *
 * - **Hybrid cold-start prior.** Fitting a forest on a single page (or three stages) cannot tell
 *   "all degraded" from "all clean". {@link detectBundleAnomalies} therefore fits each granularity on
 *   a seeded *healthy reference cloud* (generated from {@link FeatureBaseline} profiles) ∪ the bundle's
 *   own vectors, which works for 1 target as well as for 12-document bundles.
 *
 * Determinism: all randomness flows from {@link mulberry32}; the same seed + the same data always
 * yield bit-identical trees, scores and attributions.
 *
 * @module ml/isolation-forest
 */

/* ------------------------------------------------------------------------------------------------
 * PRNG & special functions
 * ---------------------------------------------------------------------------------------------- */

/** Euler–Mascheroni constant γ. */
const EULER_GAMMA = 0.5772156649015329;

/** Default seed shared by the forest and the reference-cloud generator. */
const DEFAULT_SEED = 0xc0e7e515;

/**
 * Mulberry32 — a tiny, fast 32-bit PRNG with good statistical quality for simulation purposes.
 *
 * @param seed Any number; it is coerced to an unsigned 32-bit integer (`NaN`/`±Infinity` → 0).
 * @returns A generator of uniform floats in `[0, 1)` (never exactly 1).
 */
export function mulberry32(seed: number): () => number {
  let state = (Number.isFinite(seed) ? seed : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Standard normal deviate via the Box–Muller transform.
 *
 * Draws two uniforms `u1 ∈ (0, 1]` (using `1 − rng()` so `ln(u1)` is finite) and `u2 ∈ [0, 1)` and
 * returns `√(−2 ln u1) · cos(2π u2)`. The sine partner is discarded so every call consumes exactly
 * two draws, which keeps sequences reproducible and easy to reason about.
 */
export function gaussian(rng: () => number): number {
  const u1 = 1 - rng();
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Harmonic number `H(k) = Σ_{i=1..k} 1/i`.
 *
 * - `k ≤ 0` or non-finite → 0.
 * - Integer `k ≤ 256` → exact summation.
 * - Otherwise the asymptotic expansion `ln k + γ + 1/(2k) − 1/(12k²) + 1/(120k⁴)` (error < 1e-15
 *   for k > 256; also provides a smooth extension to non-integer `k`).
 */
export function harmonic(k: number): number {
  if (!Number.isFinite(k) || k <= 0) return 0;
  if (Number.isInteger(k) && k <= 256) {
    let sum = 0;
    for (let i = 1; i <= k; i += 1) sum += 1 / i;
    return sum;
  }
  const k2 = k * k;
  return Math.log(k) + EULER_GAMMA + 1 / (2 * k) - 1 / (12 * k2) + 1 / (120 * k2 * k2);
}

/**
 * Average path length of an unsuccessful search in a binary search tree of `n` nodes — the
 * normaliser `c(n)` of Liu et al.:
 *
 *     c(n) = 0                         if n ≤ 1
 *     c(n) = 1                         if n = 2
 *     c(n) = 2 H(n − 1) − 2 (n − 1)/n  otherwise
 *
 * Non-finite `n` → 0.
 */
export function averagePathLength(n: number): number {
  if (!Number.isFinite(n) || n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * harmonic(n - 1) - (2 * (n - 1)) / n;
}

/* ------------------------------------------------------------------------------------------------
 * Feature baselines & reference cloud
 * ---------------------------------------------------------------------------------------------- */

/**
 * Healthy profile of one feature dimension.
 *
 * - `mean`  — typical value on clean inputs (also used to impute missing / non-finite values).
 * - `scale` — robust spread (≈ σ) used for the deviation `z = (x − mean) / max(scale, ε)`.
 * - `min`/`max` — optional physical bounds; reference samples are clamped into them.
 */
export interface FeatureBaseline {
  name: string;
  mean: number;
  scale: number;
  min?: number;
  max?: number;
}

/**
 * Page-level quality vector (10 dims). All "deficit"/"ratio"/"risk" features are oriented so that
 * larger = worse, bounded in `[0, 1]` (font-height CV in `[0, 2]`).
 */
export const PAGE_FEATURE_BASELINE: readonly FeatureBaseline[] = Object.freeze([
  { name: 'estimatedCer', mean: 0.03, scale: 0.02, min: 0, max: 1 },
  { name: 'ocrConfidenceDeficit', mean: 0.08, scale: 0.05, min: 0, max: 1 },
  { name: 'p10ConfidenceDeficit', mean: 0.18, scale: 0.08, min: 0, max: 1 },
  { name: 'oovGibberishRatio', mean: 0.04, scale: 0.03, min: 0, max: 1 },
  { name: 'nonAlnumNoiseRatio', mean: 0.03, scale: 0.02, min: 0, max: 1 },
  { name: 'boxFragmentation', mean: 0.12, scale: 0.06, min: 0, max: 1 },
  { name: 'emptyPageRisk', mean: 0.03, scale: 0.03, min: 0, max: 1 },
  { name: 'bboxOverlapRatio', mean: 0.02, scale: 0.02, min: 0, max: 1 },
  { name: 'fontHeightCV', mean: 0.25, scale: 0.1, min: 0, max: 2 },
  { name: 'warningCountNorm', mean: 0.03, scale: 0.05, min: 0, max: 1 },
].map((entry) => Object.freeze(entry)));

/** Stage-level structural vector (10 dims). Flags are `0|1`, counts are raw non-negative counts. */
export const STAGE_FEATURE_BASELINE: readonly FeatureBaseline[] = Object.freeze([
  { name: 'citationConfidenceDeficit', mean: 0.12, scale: 0.06, min: 0, max: 1 },
  { name: 'citationSparsity', mean: 0.15, scale: 0.1, min: 0, max: 1 },
  { name: 'missingCriteriaFlag', mean: 0.1, scale: 0.2, min: 0, max: 1 },
  { name: 'missingActionFlag', mean: 0.03, scale: 0.1, min: 0, max: 1 },
  { name: 'fieldConflictCount', mean: 0.05, scale: 0.2, min: 0, max: 20 },
  { name: 'prohibitionOverlapFlag', mean: 0.02, scale: 0.08, min: 0, max: 1 },
  { name: 'unresolvedEdgeFlag', mean: 0.05, scale: 0.12, min: 0, max: 1 },
  { name: 'extremeDurationFlag', mean: 0.02, scale: 0.08, min: 0, max: 1 },
  { name: 'cycleParticipationFlag', mean: 0.01, scale: 0.06, min: 0, max: 1 },
  { name: 'reviewReasonCount', mean: 0.4, scale: 0.5, min: 0, max: 20 },
].map((entry) => Object.freeze(entry)));

/** Table-level consistency vector (8 dims). */
export const TABLE_FEATURE_BASELINE: readonly FeatureBaseline[] = Object.freeze([
  { name: 'emptyCellRatio', mean: 0.08, scale: 0.06, min: 0, max: 1 },
  { name: 'colWidthJitter', mean: 0.1, scale: 0.06, min: 0, max: 1 },
  { name: 'arithmeticErrorCount', mean: 0.02, scale: 0.1, min: 0, max: 50 },
  { name: 'unitMismatchCount', mean: 0.02, scale: 0.1, min: 0, max: 50 },
  { name: 'rangeViolationCount', mean: 0.03, scale: 0.12, min: 0, max: 50 },
  { name: 'mergedCellRatio', mean: 0.05, scale: 0.05, min: 0, max: 1 },
  { name: 'ocrCellFraction', mean: 0.15, scale: 0.2, min: 0, max: 1 },
  { name: 'headerMissingFlag', mean: 0.03, scale: 0.1, min: 0, max: 1 },
].map((entry) => Object.freeze(entry)));

/**
 * Seeded healthy reference cloud: `n` rows where feature `j` is `mean_j + scale_j · N(0, 1)`,
 * clamped into `[min_j, max_j]` when bounds are given. Row-major draw order (row by row, feature by
 * feature), so the cloud is reproducible for a given `(baseline, n, seed)`.
 *
 * Edge cases: `n ≤ 0` / non-finite → `[]`; non-integer `n` is floored; an empty baseline yields rows
 * of length 0; non-finite `mean`/`scale` are treated as 0.
 */
export function generateReferenceCloud(
  baseline: readonly FeatureBaseline[],
  n = 48,
  seed: number = DEFAULT_SEED,
): number[][] {
  const count = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  const rng = mulberry32(seed);
  const rows: number[][] = [];
  for (let i = 0; i < count; i += 1) {
    const row: number[] = new Array<number>(baseline.length);
    for (let j = 0; j < baseline.length; j += 1) {
      const spec = baseline[j];
      const mean = Number.isFinite(spec.mean) ? spec.mean : 0;
      const scale = Number.isFinite(spec.scale) ? Math.abs(spec.scale) : 0;
      let value = mean + scale * gaussian(rng);
      if (spec.min !== undefined && Number.isFinite(spec.min) && value < spec.min) value = spec.min;
      if (spec.max !== undefined && Number.isFinite(spec.max) && value > spec.max) value = spec.max;
      row[j] = value;
    }
    rows.push(row);
  }
  return rows;
}

/* ------------------------------------------------------------------------------------------------
 * Isolation Forest
 * ---------------------------------------------------------------------------------------------- */

/** Hyper-parameters of {@link IsolationForest}. */
export interface IsolationForestOptions {
  /** Number of isolation trees `T` (default 64, min 1). */
  trees?: number;
  /** Subsample size ψ per tree, drawn without replacement; capped at the training size (default 64). */
  subsampleSize?: number;
  /** PRNG seed (default `0xC0E7E515`). */
  seed?: number;
  /** Height limit; defaults to `⌈log₂ ψ⌉` (Liu et al.). */
  maxDepth?: number;
}

/** Flat tree node; `feature === -1` marks a leaf holding `size` unresolved training samples. */
interface IsolationNode {
  feature: number;
  threshold: number;
  left: number;
  right: number;
  size: number;
}

type IsolationTree = IsolationNode[];

const MIN_SCALE = 1e-9;
const DIFFI_Z_GATE = 1.25;

/**
 * Deterministic Isolation Forest (Liu et al., 2008).
 *
 * Usage: `new IsolationForest({ seed }).fit(X).score(x)`.
 *
 * Edge cases:
 * - `fit([])` and ragged rows throw `RangeError`; querying before `fit` throws `Error`.
 * - Non-finite training values are imputed with the column mean of the finite values (0 if none);
 *   non-finite query values are imputed with the same training column means.
 * - Constant features are never chosen for a split; a node whose features are all constant becomes
 *   a leaf (its `c(size)` adjustment still applies).
 * - With ψ ≤ 1 (a single training row) `c(ψ) = 0`; `score` then returns the neutral 0.5.
 */
export class IsolationForest {
  readonly trees: number;
  readonly subsampleSize: number;
  readonly seed: number;
  private readonly maxDepthOption: number | undefined;

  private forest: IsolationTree[] = [];
  private dims = 0;
  private psi = 0;
  private normaliser = 0;
  private columnMeans: number[] = [];
  private fitted = false;

  constructor(options: IsolationForestOptions = {}) {
    this.trees = positiveInt(options.trees, 64);
    this.subsampleSize = positiveInt(options.subsampleSize, 64);
    this.seed = Number.isFinite(options.seed) ? (options.seed as number) : DEFAULT_SEED;
    this.maxDepthOption =
      options.maxDepth !== undefined && Number.isFinite(options.maxDepth) && options.maxDepth >= 0
        ? Math.floor(options.maxDepth)
        : undefined;
  }

  /** Effective subsample size ψ used by the last `fit` (0 before fitting). */
  get sampleSize(): number {
    return this.psi;
  }

  /** Dimensionality learned by the last `fit` (0 before fitting). */
  get dimensions(): number {
    return this.dims;
  }

  /**
   * Builds `T` isolation trees, each on a fresh subsample (partial Fisher–Yates, without
   * replacement) of size `ψ = min(subsampleSize, |X|)`.
   */
  fit(X: readonly (readonly number[])[]): this {
    if (X.length === 0) throw new RangeError('IsolationForest.fit: training set is empty');
    const dims = X[0].length;
    for (const row of X) {
      if (row.length !== dims) throw new RangeError('IsolationForest.fit: rows have inconsistent dimensionality');
    }
    const means = new Array<number>(dims).fill(0);
    for (let j = 0; j < dims; j += 1) {
      let sum = 0;
      let count = 0;
      for (const row of X) {
        if (Number.isFinite(row[j])) {
          sum += row[j];
          count += 1;
        }
      }
      means[j] = count > 0 ? sum / count : 0;
    }
    this.columnMeans = means;
    this.dims = dims;
    const data = X.map((row) => this.sanitize(row));

    const psi = Math.min(this.subsampleSize, data.length);
    const maxDepth = this.maxDepthOption ?? (psi > 1 ? Math.ceil(Math.log2(psi)) : 0);
    const rng = mulberry32(this.seed);
    const indices = data.map((_, i) => i);
    const forest: IsolationTree[] = [];
    for (let t = 0; t < this.trees; t += 1) {
      // Partial Fisher–Yates: the first ψ positions become a uniform subsample without replacement.
      for (let i = 0; i < psi; i += 1) {
        const k = i + Math.floor(rng() * (indices.length - i));
        const tmp = indices[i];
        indices[i] = indices[k];
        indices[k] = tmp;
      }
      const sample = indices.slice(0, psi);
      const nodes: IsolationTree = [];
      buildNode(nodes, data, sample, 0, maxDepth, dims, rng);
      forest.push(nodes);
    }
    this.forest = forest;
    this.psi = psi;
    this.normaliser = averagePathLength(psi);
    this.fitted = true;
    return this;
  }

  /** Mean path length `E[h(x)]` over all trees, including the `c(leafSize)` leaf adjustment. */
  pathLength(x: readonly number[]): number {
    const point = this.prepare(x);
    let total = 0;
    for (const tree of this.forest) total += traverse(tree, point, null);
    return total / this.forest.length;
  }

  /** Anomaly score `s(x) = 2^(−E[h(x)] / c(ψ))` ∈ (0, 1]; 0.5 when `c(ψ) = 0`. */
  score(x: readonly number[]): number {
    const meanPath = this.pathLength(x);
    if (this.normaliser <= 0) return 0.5;
    return Math.pow(2, -meanPath / this.normaliser);
  }

  /** Vectorised {@link score}. */
  scoreSamples(X: readonly (readonly number[])[]): number[] {
    return X.map((row) => this.score(row));
  }

  /**
   * Local-DIFFI feature importances for one point (blueprint 6.2).
   *
   * For every tree `t` with path length `L_t = depth + c(leafSize)` (floored at 1 to avoid division
   * by zero), each split node `v` on feature `j` at depth `d` adds `(1/L_t) · (1/(d+1)) · λ_v`, where
   * `λ_v = n_away / n_v` is the local induced-imbalance coefficient (DIFFI's IIC, specialised to the
   * point): the share of the node's training samples routed to the child `x` does *not* enter.
   * Splits that peel the bulk away from `x` get full credit, splits where `x` travels with almost
   * everyone get almost none, and useless splits (empty sibling) get exactly 0. Raw importances are
   * averaged over trees. If `baseline` is supplied, features with `|z_j| ≤ 1.25`
   * (`z_j = (x_j − mean_j) / max(scale_j, ε)`) are gated to 0 — unless that would zero out every
   * feature, in which case the ungated importances are used. The result is normalised to sum to 1;
   * if no split was ever taken (all features constant) a uniform vector is returned. Baseline entries
   * beyond the dimensionality are ignored; missing entries leave that feature ungated.
   */
  localDiffi(x: readonly number[], baseline?: readonly FeatureBaseline[]): number[] {
    const point = this.prepare(x);
    const raw = new Array<number>(this.dims).fill(0);
    const splits: number[] = [];
    for (const tree of this.forest) {
      splits.length = 0;
      const pathLength = Math.max(traverse(tree, point, splits), 1);
      for (let s = 0; s < splits.length; s += 3) {
        const feature = splits[s];
        const depth = splits[s + 1];
        const imbalance = splits[s + 2];
        raw[feature] += (1 / pathLength) * (1 / (depth + 1)) * imbalance;
      }
    }
    for (let j = 0; j < raw.length; j += 1) raw[j] /= this.forest.length;

    let importances = raw;
    if (baseline && baseline.length > 0) {
      const gated = raw.map((value, j) => {
        const spec = baseline[j];
        if (!spec) return value;
        return Math.abs(zScore(point[j], spec)) > DIFFI_Z_GATE ? value : 0;
      });
      if (gated.some((value) => value > 0)) importances = gated;
    }
    const total = importances.reduce((acc, value) => acc + value, 0);
    if (!(total > 0)) return this.dims > 0 ? new Array<number>(this.dims).fill(1 / this.dims) : [];
    return importances.map((value) => value / total);
  }

  private prepare(x: readonly number[]): number[] {
    if (!this.fitted) throw new Error('IsolationForest: call fit() before scoring');
    if (x.length !== this.dims) {
      throw new RangeError(`IsolationForest: expected ${this.dims} features, received ${x.length}`);
    }
    return this.sanitize(x);
  }

  private sanitize(row: readonly number[]): number[] {
    const out = new Array<number>(this.dims);
    for (let j = 0; j < this.dims; j += 1) out[j] = Number.isFinite(row[j]) ? row[j] : this.columnMeans[j];
    return out;
  }
}

function positiveInt(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
}

function zScore(value: number, spec: FeatureBaseline): number {
  const mean = Number.isFinite(spec.mean) ? spec.mean : 0;
  const scale = Number.isFinite(spec.scale) ? Math.max(Math.abs(spec.scale), MIN_SCALE) : 1;
  return (value - mean) / scale;
}

/** Recursively grows one isolation tree; returns the index of the created node. */
function buildNode(
  nodes: IsolationTree,
  data: readonly number[][],
  sample: readonly number[],
  depth: number,
  maxDepth: number,
  dims: number,
  rng: () => number,
): number {
  const index = nodes.length;
  nodes.push({ feature: -1, threshold: 0, left: -1, right: -1, size: sample.length });
  if (depth >= maxDepth || sample.length <= 1) return index;

  const candidates: number[] = [];
  const lows: number[] = [];
  const highs: number[] = [];
  for (let j = 0; j < dims; j += 1) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of sample) {
      const v = data[i][j];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi > lo) {
      candidates.push(j);
      lows.push(lo);
      highs.push(hi);
    }
  }
  if (candidates.length === 0) return index;

  const pick = Math.floor(rng() * candidates.length);
  const feature = candidates[pick];
  const lo = lows[pick];
  const threshold = lo + rng() * (highs[pick] - lo);
  const leftSample: number[] = [];
  const rightSample: number[] = [];
  for (const i of sample) (data[i][feature] < threshold ? leftSample : rightSample).push(i);

  const node = nodes[index];
  node.feature = feature;
  node.threshold = threshold;
  node.left = buildNode(nodes, data, leftSample, depth + 1, maxDepth, dims, rng);
  node.right = buildNode(nodes, data, rightSample, depth + 1, maxDepth, dims, rng);
  return index;
}

/**
 * Walks `point` down `tree`; returns `depth + c(leafSize)`. When `splits` is given, the
 * `(feature, depth)` pairs of every traversed split node are appended to it (flat pairs).
 */
function traverse(tree: IsolationTree, point: readonly number[], splits: number[] | null): number {
  let node = tree[0];
  let depth = 0;
  while (node.feature !== -1) {
    const goLeft = point[node.feature] < node.threshold;
    const next = tree[goLeft ? node.left : node.right];
    if (splits) {
      // Local induced-imbalance coefficient: share of the node's samples split away from x.
      const away = tree[goLeft ? node.right : node.left].size;
      splits.push(node.feature, depth, node.size > 0 ? away / node.size : 0);
    }
    node = next;
    depth += 1;
  }
  return depth + averagePathLength(node.size);
}

/* ------------------------------------------------------------------------------------------------
 * Bundle-level anomaly detection
 * ---------------------------------------------------------------------------------------------- */

/** Severity buckets: `s < 0.55` normal, `< 0.65` info, `< 0.75` warning, else critical. */
export type AnomalySeverity = 'normal' | 'info' | 'warning' | 'critical';

const SEVERITY_RANK: Readonly<Record<AnomalySeverity, number>> = { normal: 0, info: 1, warning: 2, critical: 3 };

/** Maps an anomaly score to its {@link AnomalySeverity}. Non-finite scores are 'normal'. */
export function anomalySeverity(score: number): AnomalySeverity {
  if (!(score >= 0.55)) return 'normal';
  if (score < 0.65) return 'info';
  if (score < 0.75) return 'warning';
  return 'critical';
}

/** One Local-DIFFI root-cause attribution. */
export interface DiffiAttribution {
  feature: string;
  index: number;
  /** Normalised Local-DIFFI importance (all features of one target sum to 1). */
  importance: number;
  /** `(value − mean) / scale` against the healthy baseline. */
  zScore: number;
  value: number;
  direction: 'above_normal' | 'below_normal';
  message: string;
}

/** A page / stage / table to score. Record features are keyed by baseline names; missing → baseline mean. */
export interface AnomalyTarget {
  id: string;
  sourceId?: string;
  page?: number;
  features: readonly number[] | Readonly<Record<string, number>>;
}

export interface AnomalyFinding {
  targetKind: 'page' | 'stage' | 'table';
  targetId: string;
  sourceId?: string;
  page?: number;
  score: number;
  severity: AnomalySeverity;
  /** Top-3 Local-DIFFI attributions (importance > 0), highest first. */
  attributions: DiffiAttribution[];
  message: string;
}

export interface BundleAnomalyInput {
  pages?: readonly AnomalyTarget[];
  stages?: readonly AnomalyTarget[];
  tables?: readonly AnomalyTarget[];
}

export interface BundleAnomalyOptions {
  seed?: number;
  /** Trees per granularity (default 100). */
  trees?: number;
  /** Healthy reference cloud size per granularity (default 48). */
  referenceSize?: number;
  /** Minimum severity to report as a finding (default 'info'). */
  minSeverity?: AnomalySeverity;
}

export interface BundleAnomalyScore {
  targetKind: AnomalyFinding['targetKind'];
  targetId: string;
  score: number;
  severity: AnomalySeverity;
}

export interface BundleAnomalyReport {
  /** Targets with severity ≥ `minSeverity`, sorted by score desc (ties: kind, then id). */
  findings: AnomalyFinding[];
  /** Every scored target in input order (pages, stages, tables). */
  scores: BundleAnomalyScore[];
}

const KIND_ORDER: Readonly<Record<AnomalyFinding['targetKind'], number>> = { page: 0, stage: 1, table: 2 };

/**
 * Hybrid Isolation-Forest anomaly scan over a document bundle.
 *
 * For each granularity with at least one target, a forest (ψ = min(128, |ref| + |bundle|),
 * `trees` default 100) is fitted on the seeded healthy reference cloud ∪ the bundle vectors; every
 * bundle target is scored and explained with baseline-gated Local-DIFFI. Works for a single page as
 * well as for large bundles. Deterministic for a fixed seed.
 *
 * Vector conversion: array features are truncated / padded with the baseline mean to the baseline
 * dimensionality; record features use baseline names (unknown keys ignored, missing → mean);
 * non-finite values → baseline mean.
 */
export function detectBundleAnomalies(
  input: BundleAnomalyInput,
  options: BundleAnomalyOptions = {},
): BundleAnomalyReport {
  const seed = Number.isFinite(options.seed) ? (options.seed as number) >>> 0 : DEFAULT_SEED;
  const trees = positiveInt(options.trees, 100);
  const referenceSize =
    options.referenceSize !== undefined && Number.isFinite(options.referenceSize) && options.referenceSize >= 0
      ? Math.floor(options.referenceSize)
      : 48;
  const minRank = SEVERITY_RANK[options.minSeverity ?? 'info'];

  const groups: [AnomalyFinding['targetKind'], readonly AnomalyTarget[] | undefined, readonly FeatureBaseline[], number][] = [
    ['page', input.pages, PAGE_FEATURE_BASELINE, 0x9e3779b1],
    ['stage', input.stages, STAGE_FEATURE_BASELINE, 0x85ebca77],
    ['table', input.tables, TABLE_FEATURE_BASELINE, 0xc2b2ae3d],
  ];

  const findings: AnomalyFinding[] = [];
  const scores: BundleAnomalyScore[] = [];
  for (const [kind, targets, baseline, salt] of groups) {
    if (!targets || targets.length === 0) continue;
    const vectors = targets.map((target) => toVector(target.features, baseline));
    const reference = generateReferenceCloud(baseline, referenceSize, (seed ^ salt) >>> 0);
    const training = reference.concat(vectors);
    const forest = new IsolationForest({
      trees,
      subsampleSize: Math.min(128, training.length),
      seed: (seed + salt) >>> 0,
    }).fit(training);

    targets.forEach((target, t) => {
      const vector = vectors[t];
      const score = forest.score(vector);
      const severity = anomalySeverity(score);
      scores.push({ targetKind: kind, targetId: target.id, score, severity });
      if (SEVERITY_RANK[severity] < minRank) return;
      const importances = forest.localDiffi(vector, baseline);
      const attributions = importances
        .map((importance, index) => ({ importance, index }))
        .filter((entry) => entry.importance > 0)
        .sort((a, b) => b.importance - a.importance || a.index - b.index)
        .slice(0, 3)
        .map(({ importance, index }) => buildAttribution(baseline[index], index, vector[index], importance));
      const finding: AnomalyFinding = {
        targetKind: kind,
        targetId: target.id,
        score,
        severity,
        attributions,
        message: buildFindingMessage(kind, target, score, attributions),
      };
      if (target.sourceId !== undefined) finding.sourceId = target.sourceId;
      if (target.page !== undefined) finding.page = target.page;
      findings.push(finding);
    });
  }

  findings.sort(
    (a, b) =>
      b.score - a.score ||
      KIND_ORDER[a.targetKind] - KIND_ORDER[b.targetKind] ||
      (a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0),
  );
  return { findings, scores };
}

function toVector(
  features: readonly number[] | Readonly<Record<string, number>>,
  baseline: readonly FeatureBaseline[],
): number[] {
  const isArray = Array.isArray(features);
  return baseline.map((spec, j) => {
    const raw = isArray
      ? (features as readonly number[])[j]
      : Object.prototype.hasOwnProperty.call(features, spec.name)
        ? (features as Readonly<Record<string, number>>)[spec.name]
        : undefined;
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : spec.mean;
  });
}

function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function buildAttribution(spec: FeatureBaseline, index: number, value: number, importance: number): DiffiAttribution {
  const z = zScore(value, spec);
  const direction = value >= spec.mean ? 'above_normal' : 'below_normal';
  const sign = z >= 0 ? '+' : '';
  return {
    feature: spec.name,
    index,
    importance,
    zScore: z,
    value,
    direction,
    message: `${spec.name} ${direction === 'above_normal' ? 'above' : 'below'} healthy range: ${formatValue(value)} vs ~${formatValue(spec.mean)} (z=${sign}${z.toFixed(1)}, ${Math.round(importance * 100)}% of anomaly)`,
  };
}

function buildFindingMessage(
  kind: AnomalyFinding['targetKind'],
  target: AnomalyTarget,
  score: number,
  attributions: readonly DiffiAttribution[],
): string {
  const label =
    kind === 'page' ? `Page ${target.page ?? target.id}` : kind === 'stage' ? `Stage ${target.id}` : `Table ${target.id}`;
  const source = target.sourceId !== undefined ? ` (${target.sourceId})` : '';
  const causes = attributions.length
    ? attributions
        .map((a) => `${a.feature}=${formatValue(a.value)} (${Math.round(a.importance * 100)}%)`)
        .join(', ')
    : 'no dominant feature';
  return `${label}${source} flagged (anomaly ${score.toFixed(2)}): ${causes}`;
}
