/**
 * Layer 2a: Exact Linear-Chain Conditional Random Field (CRF) Inference & Training.
 *
 * Mathematical model for token sequence `X = (x_0, ..., x_{T-1})` and BIO state sequence
 * `y = (y_0, ..., y_{T-1})` over `S = 15` states:
 *
 *   score(X, y) = A_start[y_0] + sum_{t=0}^{T-1} psi_t(y_t; X)
 *                 + sum_{t=1}^{T-1} A[y_{t-1}, y_t] + A_end[y_{T-1}]
 *   P(y | X)    = exp(score(X, y)) / Z(X),   Z(X) = sum_{y' in S^T} exp(score(X, y'))
 *
 * Key guarantees:
 * 1. Hard `-Infinity` BIO mask enforces 0% invalid BIO transitions (`O -> I-*`, `B-X -> I-Y`).
 * 2. Exact O(T * S^2) Viterbi decoding (`viterbiDecode`) finds the global MAP tag sequence.
 * 3. Exact numerically-stable log-space Forward-Backward (`forwardBackward`) computes
 *    exact `logZ`, per-token marginal posteriors (summing to 1.0), and exact maximal
 *    entity span marginal probabilities `P(span[a, b] = c | X)`.
 * 4. Optional `emissionBoost` hook supports adding logits from a local ONNX token classifier.
 * 5. Includes exact log-likelihood gradient trainer (`trainLinearChainCrf`) for local fine-tuning.
 *
 * Pure ES2022 TypeScript — zero Node built-ins; Browser Web Worker & Node 24 compatible.
 */

import {
  CRF_LABEL_INDICES,
  CRF_NUM_TAGS,
  CRF_TAGS,
  applyBioTransitionMask,
  createDefaultCrfModel,
  extractTokenFeatures,
  getDefaultCrfModel,
  isBeginTag,
  isInsideTag,
  tagIdToLabel,
  tokenizeForCrf,
  type CrfEntityLabel,
  type CrfLayoutZone,
  type CrfTag,
  type CrfToken,
  type LinearChainCrfModel,
} from './crf-weights.ts';

export {
  CRF_ENTITY_LABELS,
  CRF_LABEL_INDICES,
  CRF_NUM_TAGS,
  CRF_TAGS,
  CRF_TAG_INDEX,
  applyBioTransitionMask,
  createDefaultCrfModel,
  extractTokenFeatures,
  getDefaultCrfModel,
  isBeginTag,
  isInsideTag,
  isValidBioStart,
  isValidBioTransition,
  tagIdToLabel,
  tokenizeForCrf,
  type CrfEntityLabel,
  type CrfLayoutZone,
  type CrfTag,
  type CrfToken,
  type LinearChainCrfModel,
} from './crf-weights.ts';

/** Transition parameters required by low-level Viterbi and Forward-Backward decoders. */
export interface CrfTransitionParams {
  readonly numTags?: number;
  readonly startTransitions: ArrayLike<number>;
  readonly endTransitions: ArrayLike<number>;
  /** Row-major `[prev * S + next]` flattened transition score matrix of length `S * S`. */
  readonly transitions: ArrayLike<number>;
  /** When true (default), enforces structural `-Infinity` BIO mask even on custom transitions. */
  readonly enforceBioMask?: boolean;
}

/** Exact Viterbi MAP decoding result. */
export interface ViterbiResult {
  tagIds: number[];
  tags: CrfTag[];
  score: number;
}

/** Exact log-space Forward-Backward inference result. */
export interface ForwardBackwardResult {
  /** Exact log partition function `log Z(X)`. */
  logZ: number;
  /** Forward log-potentials `alpha[t][s]` of shape `T x S`. */
  alpha: Float64Array[];
  /** Backward log-potentials `beta[t][s]` of shape `T x S`. */
  beta: Float64Array[];
  /** Per-token normalized marginal probabilities `P(y_t = s | X)` of shape `T x S`. */
  posteriors: Float64Array[];
}

/** Decoded procedural entity span with exact UTF-16 offsets and exact sequence marginal probability. */
export interface CrfEntitySpan {
  label: CrfEntityLabel;
  text: string;
  /** Zero-based UTF-16 start offset in source text. */
  start: number;
  /** Zero-based UTF-16 exclusive end offset in source text. */
  end: number;
  /** Inclusive token start index. */
  tokenStart: number;
  /** Inclusive token end index. */
  tokenEnd: number;
  tokens: string[];
  /** Exact Forward-Backward span marginal probability `P(span[a..b] = label | X)` in [0, 1]. */
  marginalProbability: number;
}

/** Full output of `extractCrfSpans` / `decodeCrfSequence`. */
export interface CrfExtractionResult {
  tokens: CrfToken[];
  tagIds: number[];
  tags: CrfTag[];
  spans: CrfEntitySpan[];
  viterbiScore: number;
  logZ: number;
  /** Exact probability of the entire MAP sequence `exp(viterbiScore - logZ)` in (0, 1]. */
  sequenceProbability: number;
  posteriors: Float64Array[];
}

/** Optional hook for augmenting linear CRF emissions with a local ONNX token classifier. */
export type CrfEmissionBoostHook = (
  tokens: readonly string[],
) => readonly (Float32Array | Float64Array | readonly number[])[];

/** Options for high-level CRF span extraction. */
export interface CrfExtractOptions {
  model?: LinearChainCrfModel;
  layoutZone?: CrfLayoutZone;
  /** Optional local neural/ONNX emission logit booster added elementwise to CRF emissions. */
  emissionBoost?: CrfEmissionBoostHook;
  /** Minimum span marginal probability threshold (default `0.0` returns all decoded spans). */
  minMarginal?: number;
}

/** Labeled training sequence for supervised `trainLinearChainCrf`. */
export interface CrfTrainingExample {
  text?: string;
  tokens?: readonly CrfToken[];
  tags: readonly (CrfTag | number)[];
  layoutZone?: CrfLayoutZone;
}

/** Hyperparameters for exact CRF maximum-likelihood training via L2-regularized AdaGrad. */
export interface CrfTrainOptions {
  epochs?: number;
  learningRate?: number;
  l2Regularization?: number;
  baseModel?: LinearChainCrfModel;
}

/**
 * Numerically stable `log(sum_i exp(values[i]))` handling `-Infinity` entries cleanly.
 * Returns `-Infinity` if all inputs are `-Infinity` or the array is empty.
 */
export function logSumExp(values: ArrayLike<number>): number {
  let maxVal = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v > maxVal) maxVal = v;
  }
  if (maxVal === -Infinity) return -Infinity;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== -Infinity) sum += Math.exp(v - maxVal);
  }
  return maxVal + Math.log(sum);
}

/** Prepare masked copies of transition arrays if `enforceBioMask !== false`. */
function prepareTransitions(params: CrfTransitionParams): {
  S: number;
  start: Float64Array;
  end: Float64Array;
  trans: Float64Array;
} {
  const S = params.numTags ?? (params.startTransitions.length || CRF_NUM_TAGS);
  const start = new Float64Array(S);
  const end = new Float64Array(S);
  const trans = new Float64Array(S * S);

  for (let s = 0; s < S; s++) {
    start[s] = params.startTransitions[s] ?? 0;
    end[s] = params.endTransitions[s] ?? 0;
    for (let n = 0; n < S; n++) {
      trans[s * S + n] = params.transitions[s * S + n] ?? 0;
    }
  }
  if (params.enforceBioMask !== false && S === CRF_NUM_TAGS) {
    applyBioTransitionMask(trans, start);
  }
  return { S, start, end, trans };
}

/**
 * Compute linear emission potentials `psi[t][s]` for every token `t` in `tokens`,
 * optionally adding elementwise logits from a local ONNX `emissionBoost` hook.
 */
export function computeTokenEmissions(
  tokens: readonly CrfToken[],
  model: LinearChainCrfModel = getDefaultCrfModel(),
  options?: { layoutZone?: CrfLayoutZone; emissionBoost?: CrfEmissionBoostHook },
): Float64Array[] {
  const T = tokens.length;
  const S = model.numTags;
  if (T === 0) return [];

  const boost = options?.emissionBoost
    ? options.emissionBoost(tokens.map((tok) => tok.text))
    : undefined;

  const emissions: Float64Array[] = new Array<Float64Array>(T);
  for (let t = 0; t < T; t++) {
    const scores = new Float64Array(S);
    scores.set(model.emissionBias);

    const feats = extractTokenFeatures(tokens, t, { layoutZone: options?.layoutZone });
    for (const [key, val] of feats) {
      const w = model.featureWeights.get(key);
      if (!w) continue;
      for (let s = 0; s < S; s++) {
        scores[s] += w[s] * val;
      }
    }

    if (boost && boost[t]) {
      const bRow = boost[t];
      const lim = Math.min(S, bRow.length);
      for (let s = 0; s < lim; s++) {
        const delta = bRow[s];
        if (Number.isFinite(delta)) scores[s] += delta;
      }
    }
    emissions[t] = scores;
  }
  return emissions;
}

/**
 * Exact O(T * S^2) Viterbi decoding over a Linear-Chain CRF.
 *
 * Guarantees the global maximum-scoring valid BIO sequence `y* = argmax_y score(X, y)`
 * with `-Infinity`-masked illegal transitions strictly pruned at every step.
 */
export function viterbiDecode(
  emissions: readonly ArrayLike<number>[],
  params: CrfTransitionParams = getDefaultCrfModel(),
): ViterbiResult {
  const T = emissions.length;
  if (T === 0) return { tagIds: [], tags: [], score: 0 };

  const { S, start, end, trans } = prepareTransitions(params);
  let prevDp = new Float64Array(S);
  const backpointers = new Int32Array(T * S);

  // Initialization at t = 0: START -> s + emission(0, s).
  for (let s = 0; s < S; s++) {
    const st = start[s];
    const em = emissions[0][s] ?? 0;
    prevDp[s] = st === -Infinity || !Number.isFinite(em) ? -Infinity : st + em;
    backpointers[s] = -1;
  }

  // Forward DP recurrence over t = 1 .. T-1.
  for (let t = 1; t < T; t++) {
    const curDp = new Float64Array(S);
    const emitT = emissions[t];
    const bpOffset = t * S;

    for (let s = 0; s < S; s++) {
      const em = emitT[s] ?? 0;
      if (!Number.isFinite(em)) {
        curDp[s] = -Infinity;
        backpointers[bpOffset + s] = 0;
        continue;
      }
      let bestScore = -Infinity;
      let bestPrev = 0;
      for (let p = 0; p < S; p++) {
        const prevScore = prevDp[p];
        if (prevScore === -Infinity) continue;
        const tr = trans[p * S + s];
        if (tr === -Infinity) continue;
        const cand = prevScore + tr;
        if (cand > bestScore) {
          bestScore = cand;
          bestPrev = p;
        }
      }
      curDp[s] = bestScore === -Infinity ? -Infinity : bestScore + em;
      backpointers[bpOffset + s] = bestPrev;
    }
    prevDp = curDp;
  }

  // Termination: add END transition score and pick argmax state.
  let bestFinalScore = -Infinity;
  let bestFinalTag = 0;
  for (let s = 0; s < S; s++) {
    const score = prevDp[s] === -Infinity ? -Infinity : prevDp[s] + end[s];
    if (score > bestFinalScore) {
      bestFinalScore = score;
      bestFinalTag = s;
    }
  }

  // Backtrack exact optimal tag sequence.
  const tagIds = new Array<number>(T);
  if (bestFinalScore === -Infinity) {
    // Pathological fallback (e.g., caller supplied all-NaN emissions): emit legal all-O sequence.
    tagIds.fill(0);
    return {
      tagIds,
      tags: tagIds.map(() => 'O'),
      score: -Infinity,
    };
  }

  tagIds[T - 1] = bestFinalTag;
  for (let t = T - 1; t > 0; t--) {
    tagIds[t - 1] = backpointers[t * S + tagIds[t]];
  }

  const tags = tagIds.map((id) => CRF_TAGS[id] ?? 'O');
  return { tagIds, tags, score: bestFinalScore };
}

/**
 * Exact numerically-stable log-space Forward-Backward algorithm over a Linear-Chain CRF.
 *
 * Computes:
 * - Forward table `alpha[t][s]`
 * - Backward table `beta[t][s]`
 * - Exact log-partition `logZ = log sum_{y} exp(score(X, y))`
 * - Exact per-token marginal probabilities `posteriors[t][s] = P(y_t = s | X)`
 */
export function forwardBackward(
  emissions: readonly ArrayLike<number>[],
  params: CrfTransitionParams = getDefaultCrfModel(),
): ForwardBackwardResult {
  const T = emissions.length;
  if (T === 0) {
    return { logZ: 0, alpha: [], beta: [], posteriors: [] };
  }

  const { S, start, end, trans } = prepareTransitions(params);
  const alpha: Float64Array[] = new Array<Float64Array>(T);
  const beta: Float64Array[] = new Array<Float64Array>(T);
  const posteriors: Float64Array[] = new Array<Float64Array>(T);
  const scratch = new Float64Array(S);

  // Forward pass: alpha[0][s] = start[s] + emit[0][s].
  const alpha0 = new Float64Array(S);
  for (let s = 0; s < S; s++) {
    const st = start[s];
    const em = emissions[0][s] ?? 0;
    alpha0[s] = st === -Infinity || !Number.isFinite(em) ? -Infinity : st + em;
  }
  alpha[0] = alpha0;

  for (let t = 1; t < T; t++) {
    const prevA = alpha[t - 1];
    const curA = new Float64Array(S);
    const emitT = emissions[t];
    for (let s = 0; s < S; s++) {
      const em = emitT[s] ?? 0;
      if (!Number.isFinite(em)) {
        curA[s] = -Infinity;
        continue;
      }
      for (let p = 0; p < S; p++) {
        const pa = prevA[p];
        const tr = trans[p * S + s];
        scratch[p] = pa === -Infinity || tr === -Infinity ? -Infinity : pa + tr;
      }
      const lse = logSumExp(scratch);
      curA[s] = lse === -Infinity ? -Infinity : lse + em;
    }
    alpha[t] = curA;
  }

  // Exact log-partition function log Z(X) = logSumExp_s(alpha[T-1][s] + end[s]).
  const lastAlpha = alpha[T - 1];
  for (let s = 0; s < S; s++) {
    scratch[s] = lastAlpha[s] === -Infinity ? -Infinity : lastAlpha[s] + end[s];
  }
  const logZ = logSumExp(scratch);

  // Backward pass: beta[T-1][s] = end[s].
  const betaLast = new Float64Array(S);
  betaLast.set(end);
  beta[T - 1] = betaLast;

  for (let t = T - 2; t >= 0; t--) {
    const nextB = beta[t + 1];
    const emitNext = emissions[t + 1];
    const curB = new Float64Array(S);
    for (let s = 0; s < S; s++) {
      const rowOffset = s * S;
      for (let n = 0; n < S; n++) {
        const tr = trans[rowOffset + n];
        const em = emitNext[n] ?? 0;
        const nb = nextB[n];
        scratch[n] =
          tr === -Infinity || nb === -Infinity || !Number.isFinite(em)
            ? -Infinity
            : tr + em + nb;
      }
      curB[s] = logSumExp(scratch);
    }
    beta[t] = curB;
  }

  // Exact per-token marginal posteriors P(y_t = s | X) = exp(alpha[t][s] + beta[t][s] - logZ).
  for (let t = 0; t < T; t++) {
    const aT = alpha[t];
    const bT = beta[t];
    const post = new Float64Array(S);
    if (logZ === -Infinity) {
      post[0] = 1;
    } else {
      for (let s = 0; s < S; s++) {
        if (aT[s] === -Infinity || bT[s] === -Infinity) {
          post[s] = 0;
        } else {
          post[s] = Math.exp(aT[s] + bT[s] - logZ);
        }
      }
    }
    posteriors[t] = post;
  }

  return { logZ, alpha, beta, posteriors };
}

/**
 * Compute the exact Forward-Backward marginal probability of a maximal BIO entity span
 * `[tokenStart, tokenEnd]` (inclusive) having entity class `label`:
 *
 *   P(y_a = B-c, y_{a+1..b} = I-c, y_{b+1} != I-c | X)
 *
 * Excluding `I-c` at `b + 1` ensures we measure the exact probability of the span ending
 * at `b` rather than merely being a prefix of a longer span.
 */
export function computeSpanMarginal(
  fb: ForwardBackwardResult,
  emissions: readonly ArrayLike<number>[],
  label: CrfEntityLabel,
  tokenStart: number,
  tokenEnd: number,
  params: CrfTransitionParams = getDefaultCrfModel(),
): number {
  const T = emissions.length;
  if (
    T === 0 ||
    fb.logZ === -Infinity ||
    tokenStart < 0 ||
    tokenEnd < tokenStart ||
    tokenEnd >= T
  ) {
    return 0;
  }

  const { S, start, end, trans } = prepareTransitions(params);
  const [bTag, iTag] = CRF_LABEL_INDICES[label];
  const scratch = new Float64Array(S);

  // 1. Left boundary potential entering B-label at `tokenStart`.
  let leftLog: number;
  if (tokenStart === 0) {
    leftLog = start[bTag];
  } else {
    const prevAlpha = fb.alpha[tokenStart - 1];
    for (let p = 0; p < S; p++) {
      const pa = prevAlpha[p];
      const tr = trans[p * S + bTag];
      scratch[p] = pa === -Infinity || tr === -Infinity ? -Infinity : pa + tr;
    }
    leftLog = logSumExp(scratch);
  }
  if (leftLog === -Infinity) return 0;

  // 2. Internal span potential: emit(a, B-c) + sum_{t=a+1..b} [trans(prev, I-c) + emit(t, I-c)].
  let spanLog = emissions[tokenStart][bTag] ?? 0;
  if (!Number.isFinite(spanLog)) return 0;

  for (let t = tokenStart + 1; t <= tokenEnd; t++) {
    const prevState = t === tokenStart + 1 ? bTag : iTag;
    const tr = trans[prevState * S + iTag];
    const em = emissions[t][iTag] ?? 0;
    if (tr === -Infinity || !Number.isFinite(em)) return 0;
    spanLog += tr + em;
  }

  // 3. Right boundary potential leaving lastTag at `tokenEnd`, EXCLUDING continuation into I-c.
  const lastTag = tokenStart === tokenEnd ? bTag : iTag;
  let rightLog: number;
  if (tokenEnd === T - 1) {
    rightLog = end[lastTag];
  } else {
    const nextBeta = fb.beta[tokenEnd + 1];
    const nextEmit = emissions[tokenEnd + 1];
    const rowOffset = lastTag * S;
    for (let n = 0; n < S; n++) {
      if (n === iTag) {
        scratch[n] = -Infinity; // Exclude longer spans continuing with I-c.
        continue;
      }
      const tr = trans[rowOffset + n];
      const em = nextEmit[n] ?? 0;
      const nb = nextBeta[n];
      scratch[n] =
        tr === -Infinity || nb === -Infinity || !Number.isFinite(em)
          ? -Infinity
          : tr + em + nb;
    }
    rightLog = logSumExp(scratch);
  }
  if (rightLog === -Infinity) return 0;

  const prob = Math.exp(leftLog + spanLog + rightLog - fb.logZ);
  return prob <= 0 ? 0 : prob >= 1 ? 1 : prob;
}

/**
 * Decode a complete text string with the Linear-Chain CRF, returning Viterbi tags,
 * Forward-Backward token posteriors, exact `logZ`, and extracted `CrfEntitySpan[]`.
 */
export function decodeCrfSequence(
  text: string,
  options: CrfExtractOptions = {},
): CrfExtractionResult {
  const model = options.model ?? getDefaultCrfModel();
  const tokens = tokenizeForCrf(text);
  if (tokens.length === 0) {
    return {
      tokens: [],
      tagIds: [],
      tags: [],
      spans: [],
      viterbiScore: 0,
      logZ: 0,
      sequenceProbability: 1,
      posteriors: [],
    };
  }

  const emissions = computeTokenEmissions(tokens, model, {
    layoutZone: options.layoutZone,
    emissionBoost: options.emissionBoost,
  });
  const vit = viterbiDecode(emissions, model);
  const fb = forwardBackward(emissions, model);

  const minMarginal = options.minMarginal ?? 0;
  const spans: CrfEntitySpan[] = [];
  let i = 0;
  while (i < vit.tagIds.length) {
    const tagId = vit.tagIds[i];
    if (!isBeginTag(tagId)) {
      i++;
      continue;
    }
    const label = tagIdToLabel(tagId)!;
    const iTag = tagId + 1;
    let j = i;
    while (j + 1 < vit.tagIds.length && vit.tagIds[j + 1] === iTag) {
      j++;
    }

    const marginal = computeSpanMarginal(fb, emissions, label, i, j, model);
    if (marginal >= minMarginal) {
      const start = tokens[i].start;
      const end = tokens[j].end;
      spans.push({
        label,
        text: text.slice(start, end),
        start,
        end,
        tokenStart: i,
        tokenEnd: j,
        tokens: tokens.slice(i, j + 1).map((tok) => tok.text),
        marginalProbability: marginal,
      });
    }
    i = j + 1;
  }

  const sequenceProbability =
    fb.logZ === -Infinity || vit.score === -Infinity
      ? 0
      : Math.min(1, Math.max(0, Math.exp(vit.score - fb.logZ)));

  return {
    tokens,
    tagIds: vit.tagIds,
    tags: vit.tags,
    spans,
    viterbiScore: vit.score,
    logZ: fb.logZ,
    sequenceProbability,
    posteriors: fb.posteriors,
  };
}

/**
 * High-level procedural entity extractor returning typed `CrfEntitySpan[]` with exact
 * UTF-16 character offsets (`start`, `end`) and exact Forward-Backward span marginals.
 */
export function extractCrfSpans(
  text: string,
  options: CrfExtractOptions = {},
): CrfEntitySpan[] {
  return decodeCrfSequence(text, options).spans;
}

/**
 * Supervised exact maximum-likelihood trainer for the Linear-Chain CRF using
 * Forward-Backward expected sufficient statistics and L2-regularized SGD.
 *
 * Allows local fine-tuning on domain-specific labeled SOP sentences while
 * preserving the structural `-Infinity` BIO transition mask.
 */
export function trainLinearChainCrf(
  examples: readonly CrfTrainingExample[],
  options: CrfTrainOptions = {},
): LinearChainCrfModel {
  const epochs = Math.max(1, options.epochs ?? 12);
  const lr = options.learningRate ?? 0.12;
  const l2 = options.l2Regularization ?? 1e-3;
  const S = CRF_NUM_TAGS;

  // Deep-clone base model (or start from zeroed legal BIO model if not provided).
  const base = options.baseModel ?? createDefaultCrfModel();
  const startTransitions = new Float64Array(base.startTransitions);
  const endTransitions = new Float64Array(base.endTransitions);
  const transitions = new Float64Array(base.transitions);
  const emissionBias = new Float64Array(base.emissionBias);
  const featureWeights = new Map<string, Float64Array>();
  for (const [k, v] of base.featureWeights) {
    featureWeights.set(k, new Float64Array(v));
  }

  const model: LinearChainCrfModel = {
    tags: CRF_TAGS,
    numTags: S,
    startTransitions,
    endTransitions,
    transitions,
    emissionBias,
    featureWeights,
  };

  // Pre-resolve tokens, feature maps, and gold tag ids.
  const prepared = examples
    .map((ex) => {
      const tokens = ex.tokens ?? (ex.text ? tokenizeForCrf(ex.text) : []);
      const gold = ex.tags.map((t) =>
        typeof t === 'number' ? t : CRF_TAGS.indexOf(t),
      );
      const features = tokens.map((_, idx) =>
        extractTokenFeatures(tokens, idx, { layoutZone: ex.layoutZone }),
      );
      return { tokens, gold, features };
    })
    .filter((ex) => ex.tokens.length > 0 && ex.tokens.length === ex.gold.length);

  if (prepared.length === 0) return model;

  const getOrCreateWeight = (key: string): Float64Array => {
    let w = featureWeights.get(key);
    if (!w) {
      w = new Float64Array(S);
      featureWeights.set(key, w);
    }
    return w;
  };

  for (let epoch = 0; epoch < epochs; epoch++) {
    const stepLr = lr / (1 + 0.1 * epoch);
    for (const ex of prepared) {
      const T = ex.tokens.length;
      const emissions: Float64Array[] = new Array<Float64Array>(T);
      for (let t = 0; t < T; t++) {
        const scores = new Float64Array(emissionBias);
        for (const [k, val] of ex.features[t]) {
          const w = featureWeights.get(k);
          if (!w) continue;
          for (let s = 0; s < S; s++) scores[s] += w[s] * val;
        }
        emissions[t] = scores;
      }

      const fb = forwardBackward(emissions, model);
      if (fb.logZ === -Infinity) continue;

      // Update start and end transition parameters: grad = empirical - expected.
      const g0 = ex.gold[0];
      for (let s = 0; s < S; s++) {
        if (startTransitions[s] === -Infinity) continue;
        const emp = s === g0 ? 1 : 0;
        const exp = fb.posteriors[0][s];
        startTransitions[s] += stepLr * (emp - exp - l2 * startTransitions[s]);
      }
      const gLast = ex.gold[T - 1];
      for (let s = 0; s < S; s++) {
        const emp = s === gLast ? 1 : 0;
        const exp = fb.posteriors[T - 1][s];
        endTransitions[s] += stepLr * (emp - exp - l2 * endTransitions[s]);
      }

      // Update emission bias & sparse feature weights.
      for (let t = 0; t < T; t++) {
        const gt = ex.gold[t];
        const post = fb.posteriors[t];
        for (let s = 0; s < S; s++) {
          const delta = (s === gt ? 1 : 0) - post[s];
          emissionBias[s] += stepLr * (delta - l2 * emissionBias[s]);
        }
        for (const [k, val] of ex.features[t]) {
          const w = getOrCreateWeight(k);
          for (let s = 0; s < S; s++) {
            const delta = ((s === gt ? 1 : 0) - post[s]) * val;
            w[s] += stepLr * (delta - l2 * w[s]);
          }
        }
      }

      // Update legal pairwise transitions using exact marginal pairwise probabilities:
      // P(y_{t-1} = p, y_t = n | X) = exp(alpha[t-1][p] + A[p,n] + emit[t][n] + beta[t][n] - logZ).
      for (let t = 1; t < T; t++) {
        const gp = ex.gold[t - 1];
        const gn = ex.gold[t];
        const aPrev = fb.alpha[t - 1];
        const bCur = fb.beta[t];
        const eCur = emissions[t];
        for (let p = 0; p < S; p++) {
          if (aPrev[p] === -Infinity) continue;
          const row = p * S;
          for (let n = 0; n < S; n++) {
            const tr = transitions[row + n];
            if (tr === -Infinity || bCur[n] === -Infinity) continue;
            const expPair = Math.exp(aPrev[p] + tr + eCur[n] + bCur[n] - fb.logZ);
            const empPair = p === gp && n === gn ? 1 : 0;
            transitions[row + n] += stepLr * (empPair - expPair - l2 * tr);
          }
        }
      }

      applyBioTransitionMask(transitions, startTransitions);
    }
  }

  return model;
}
