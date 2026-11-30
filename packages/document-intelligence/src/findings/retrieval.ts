/**
 * Layer 5.1 — Grounded Hybrid Retrieval Engine.
 *
 * Implements a zero-dependency, browser- and Node-24-compatible multi-channel
 * retrieval stack over document passages:
 *  1. Sparse Okapi BM25 (k1 = 1.5, b = 0.75) preserving exact alphanumeric IDs,
 *     SOP/policy codes, dosages, canonical units, and negation tokens.
 *  2. Dense/Semantic channel combining L2-normalized IDF-weighted character
 *     3-5-gram, subword, and multilingual synonym-cluster dense vectors
 *     (plus an optional async `DenseEmbedder` hook for local ONNX models such
 *     as `all-MiniLM-L6-v2`).
 *  3. Optional Entity/Stage graph proximity channel.
 *  4. Reciprocal Rank Fusion (RRF, k = 60): `RRF(d) = sum_m w_m / (60 + rank_m(d))`.
 *  5. Pairwise Cross-Scorer Reranker over top-K candidates incorporating exact
 *     phrase proximity, alphanumeric code match, canonical numeric/unit match,
 *     and strict negation/polarity sensitivity so prohibitions are never
 *     confused with positive executable steps.
 *  6. Maximal Marginal Relevance (MMR) deduplication for multi-document briefs.
 *
 * Pure ES2022 — zero Node built-ins, byte-deterministic.
 */

import type { Citation, ProcessGraph } from '../workflow/index.js';
import type { DocumentBlock, DocumentGuide, DocumentSource } from '../collection.ts';
import type {
  AssertionStatus,
  DenseEmbedder,
  ExternalMlContext,
  QuantitativeConstraint,
} from './types.ts';
import {
  areQuantitiesEquivalent,
  clamp,
  classifyAssertionText,
  extractAlphanumericCodes,
  extractContentTokens,
  extractQuantitativeThresholds,
  findAntonymConflicts,
  fnv1a32,
  lookupSynonymCluster,
  charNgrams,
  simpleStem,
  splitBlockWithOffsets,
  tokenizePreservingCodes,
} from './nlp-utils.ts';

// ---------------------------------------------------------------------------
// Public Retrieval Types
// ---------------------------------------------------------------------------

/** Atomic indexed evidence unit backed by an exact UTF-16 Citation. */
export interface EvidencePassage {
  id: string;
  sourceId: string;
  sourceName: string;
  page: number;
  blockId: string;
  kind: string;
  method: string;
  role?: string;
  confidence?: number;
  bbox?: readonly number[];
  text: string;
  citation: Citation;
  assertionStatus: AssertionStatus;
  conditionGuard?: string;
  codes: string[];
  quantities: QuantitativeConstraint[];
  stageIds: string[];
  entityIds: string[];
  structuralAuthority: number;
}

/** Configuration options for building the Hybrid Retrieval Index. */
export interface BuildIndexOptions {
  /** Dense projection vector dimensionality (default: 384). */
  denseDims?: number;
  /** BM25 term-frequency saturation parameter (default: 1.5). */
  bm25K1?: number;
  /** BM25 document-length normalization parameter (default: 0.75). */
  bm25B?: number;
  /** Optional Layer 2-4 ML enrichments (assertions & canonical entity links). */
  ml?: ExternalMlContext;
  /** Optional externally provided ProcessGraph when indexing raw sources. */
  graph?: ProcessGraph;
}

/** Query-time retrieval configuration. */
export interface HybridSearchOptions {
  /** Maximum number of final passages to return (default: 8). */
  topK?: number;
  /** Candidate pool depth entering the pairwise cross-scorer reranker (default: 24). */
  rerankTopK?: number;
  /** Reciprocal Rank Fusion constant k (default: 60). */
  rrfK?: number;
  /** Retrieval ablation mode (default: 'hybrid'). */
  mode?: 'hybrid' | 'bm25' | 'dense';
  /** Enable pairwise cross-scorer reranking over top candidates (default: true). */
  rerank?: boolean;
  /** MMR diversity trade-off lambda in (0, 1]; set to 1 to disable MMR (default: 0.85). */
  mmrLambda?: number;
  /** Expected polarity intent; 'auto' infers prohibition vs positive intent from query. */
  expectedPolarity?: 'auto' | 'positive' | 'prohibition' | 'any';
  /** Restrict search to passages linked to a specific stage ID. */
  stageIdFilter?: string;
  /** Restrict search to a specific document source ID. */
  sourceIdFilter?: string;
  /** Boost passages linked to these canonical entity IDs via Channel 3. */
  boostEntityIds?: readonly string[];
  /** Boost passages linked to these stage IDs via Channel 3. */
  boostStageIds?: readonly string[];
  /** Optional local ONNX bi-encoder hook for async semantic search. */
  embedder?: DenseEmbedder;
}

/** Scored retrieval hit with full per-channel transparency. */
export interface RetrievedEvidence {
  passage: EvidencePassage;
  bm25Score: number;
  denseScore: number;
  graphScore: number;
  rrfScore: number;
  rerankScore: number;
  finalScore: number;
  bm25Rank?: number;
  denseRank?: number;
  graphRank?: number;
  matchedCodes: string[];
  polarityAligned: boolean;
}

/** Public alias for a hybrid retrieval hit. */
export type HybridSearchHit = RetrievedEvidence;

// ---------------------------------------------------------------------------
// Internal Indexing Structures
// ---------------------------------------------------------------------------

interface IndexedDocEntry {
  passage: EvidencePassage;
  tokens: string[];
  tokenSet: Set<string>;
  tf: Map<string, number>;
  length: number;
  denseVec: Float32Array;
  neuralVec?: Float32Array;
  codeSet: Set<string>;
  stemSet: Set<string>;
}

const DEFAULT_DENSE_DIMS = 384;
const DEFAULT_BM25_K1 = 1.5;
const DEFAULT_BM25_B = 0.75;
const DEFAULT_RRF_K = 60;

/** Prohibition/hazard intent detection for automatic query polarity routing. */
const PROHIBITION_QUERY_RE =
  /\b(?:do\s+not|don['’]t|never|must\s+not|shall\s+not|avoid|prohibit(?:ed|ion|ions)?|forbid(?:den)?|contraindicat(?:ed|ion|ions)?|ban(?:ned)?|hazard(?:s)?|warning(?:s)?|caution|danger|stop[- ]work|not\s+permitted|not\s+allowed|single[- ]use|no\s+reuse|verboten|interdit|prohibido)\b/iu;

function computeStructuralAuthority(block: DocumentBlock): number {
  if (block.method === 'operator') return 1.0;
  if (block.method === 'native' || !block.method) {
    if (block.formField || block.cells?.length || block.kind === 'table' || block.kind === 'heading') {
      return 1.0;
    }
    return 0.95;
  }
  // OCR path: calibrate gently from raw recognizer confidence
  const conf = block.confidence ?? 0.75;
  return clamp(0.45 + 0.45 * conf, 0.45, 0.92);
}

/** L2-normalize a Float32Array in place and return its original norm. */
function l2NormalizeInPlace(vec: Float32Array): number {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 1e-12) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i++) {
      vec[i] *= inv;
    }
  }
  return norm;
}

/** Cosine similarity between two L2-normalized Float32Arrays. */
function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/** Extract dense subword + word-stem + synonym-cluster feature map for a text. */
function extractDenseFeatures(text: string): Map<string, number> {
  const features = new Map<string, number>();
  const add = (key: string, weight: number) => {
    features.set(key, (features.get(key) ?? 0) + weight);
  };

  // 1. Character 3-5-grams (morphological & OCR-typo resilience)
  for (const gram of charNgrams(text, 3, 5)) {
    add('g:' + gram, 1.0);
  }

  // 2. Stemmed content words & multilingual synonym cluster embeddings
  const contentTokens = extractContentTokens(text);
  for (const tok of contentTokens) {
    const stem = simpleStem(tok);
    if (stem.length >= 2) {
      add('s:' + stem, 1.8);
    }
    const cluster = lookupSynonymCluster(tok);
    if (cluster !== undefined) {
      // Strong semantic cluster weight so paraphrases ("autoclaving" <-> "sterilize") align tightly
      add('c:' + cluster, 3.2);
    }
  }

  return features;
}

/** Project weighted sparse features into an L2-normalized dense Float32Array via signed FNV-1a hashing. */
function projectToDenseVector(
  featureCounts: Map<string, number>,
  featureIdf: Map<string, number>,
  defaultIdf: number,
  dims: number,
): Float32Array {
  const vec = new Float32Array(dims);
  for (const [feat, rawWeight] of featureCounts) {
    const idf = featureIdf.get(feat) ?? defaultIdf;
    // Sublinear TF damping prevents repetitive words from drowning out semantic breadth
    const tf = 1 + Math.log(Math.max(1, rawWeight));
    const w = tf * idf;
    // Dual-hash projection reduces hash collision variance
    const h1 = fnv1a32(feat);
    const idx1 = h1 % dims;
    const sign1 = (fnv1a32('+' + feat) & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * w;

    const h2 = fnv1a32('#' + feat);
    const idx2 = h2 % dims;
    const sign2 = (h2 & 1) === 0 ? 1 : -1;
    vec[idx2] += sign2 * w * 0.5;
  }
  l2NormalizeInPlace(vec);
  return vec;
}

/** Determine whether a token looks like a high-specificity code or numeric+unit expression. */
function isHighSpecificityToken(tok: string): boolean {
  if (/[a-z]/i.test(tok) && /\d/.test(tok) && tok.length >= 3) return true;
  if (/\d/.test(tok) && /(?:°|%|ml|mg|kg|mm|cm|kpa|mpa|bar|psi|min|sec|hr|rpm|hz|nm|usd|eur|chf)/i.test(tok)) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// HybridEvidenceIndex Implementation
// ---------------------------------------------------------------------------

/**
 * Multi-channel Hybrid Retrieval Index over document blocks and passages.
 * Supports synchronous deterministic retrieval (`search`) and optional async
 * ONNX neural bi-encoder retrieval (`searchAsync` / `attachEmbeddings`).
 */
export class HybridEvidenceIndex {
  readonly passages: readonly EvidencePassage[];
  private readonly entries: IndexedDocEntry[];
  private readonly bm25Df: Map<string, number>;
  private readonly denseFeatureIdf: Map<string, number>;
  private readonly defaultDenseIdf: number;
  private readonly avgDocLen: number;
  private readonly denseDims: number;
  private readonly bm25K1: number;
  private readonly bm25B: number;
  private readonly externalEmbedderCache = new Map<string, Float32Array>();

  constructor(passages: readonly EvidencePassage[], options: BuildIndexOptions = {}) {
    this.passages = passages;
    this.denseDims = options.denseDims ?? DEFAULT_DENSE_DIMS;
    this.bm25K1 = options.bm25K1 ?? DEFAULT_BM25_K1;
    this.bm25B = options.bm25B ?? DEFAULT_BM25_B;
    this.bm25Df = new Map<string, number>();

    const N = passages.length;
    const rawEntries: {
      passage: EvidencePassage;
      tokens: string[];
      tokenSet: Set<string>;
      tf: Map<string, number>;
      denseFeatures: Map<string, number>;
    }[] = [];

    const denseDf = new Map<string, number>();
    let totalLen = 0;

    for (const passage of passages) {
      const tokens = tokenizePreservingCodes(passage.text);
      const tf = new Map<string, number>();
      for (const t of tokens) {
        tf.set(t, (tf.get(t) ?? 0) + 1);
      }
      const tokenSet = new Set(tf.keys());
      for (const t of tokenSet) {
        this.bm25Df.set(t, (this.bm25Df.get(t) ?? 0) + 1);
      }

      const denseFeatures = extractDenseFeatures(passage.text);
      for (const feat of denseFeatures.keys()) {
        denseDf.set(feat, (denseDf.get(feat) ?? 0) + 1);
      }

      totalLen += tokens.length;
      rawEntries.push({ passage, tokens, tokenSet, tf, denseFeatures });
    }

    this.avgDocLen = N > 0 ? Math.max(1, totalLen / N) : 1;
    this.denseFeatureIdf = new Map<string, number>();
    for (const [feat, df] of denseDf) {
      // Smooth IDF over subword/synonym feature space
      this.denseFeatureIdf.set(feat, Math.log((N + 1) / (df + 0.5)) + 1.0);
    }
    this.defaultDenseIdf = Math.log((N + 1) / 0.5) + 1.0;

    this.entries = rawEntries.map((raw) => {
      const denseVec = projectToDenseVector(
        raw.denseFeatures,
        this.denseFeatureIdf,
        this.defaultDenseIdf,
        this.denseDims,
      );
      const codeSet = new Set(raw.passage.codes.map((c) => c.toUpperCase()));
      const stemSet = new Set(
        extractContentTokens(raw.passage.text).map((t) => simpleStem(t)),
      );
      return {
        passage: raw.passage,
        tokens: raw.tokens,
        tokenSet: raw.tokenSet,
        tf: raw.tf,
        length: raw.tokens.length,
        denseVec,
        codeSet,
        stemSet,
      };
    });
  }

  /** Number of indexed passages. */
  get size(): number {
    return this.entries.length;
  }

  /**
   * Optional async hook to precompute neural bi-encoder embeddings (e.g. local
   * ONNX `all-MiniLM-L6-v2`) for all passages in this index.
   */
  async attachEmbeddings(embedder: DenseEmbedder): Promise<void> {
    if (this.entries.length === 0) return;
    const texts = this.entries.map((e) => e.passage.text);
    const vectors = await embedder(texts);
    for (let i = 0; i < this.entries.length && i < vectors.length; i++) {
      const copy = new Float32Array(vectors[i]);
      l2NormalizeInPlace(copy);
      this.entries[i].neuralVec = copy;
    }
  }

  /**
   * Synchronous deterministic hybrid retrieval combining Okapi BM25, dense
   * subword/synonym cosine similarity, optional graph proximity, RRF (k = 60),
   * pairwise cross-scorer reranking, and MMR diversity selection.
   */
  search(query: string, options: HybridSearchOptions = {}): RetrievedEvidence[] {
    return this.executeSearch(query, options, undefined);
  }

  /**
   * Async hybrid retrieval supporting an optional local ONNX `DenseEmbedder`.
   * Falls back cleanly to the built-in deterministic dense channel if no
   * embedder is provided.
   */
  async searchAsync(
    query: string,
    options: HybridSearchOptions = {},
  ): Promise<RetrievedEvidence[]> {
    let queryNeuralVec: Float32Array | undefined;
    if (options.embedder && this.entries.length > 0) {
      if (!this.entries[0].neuralVec) {
        await this.attachEmbeddings(options.embedder);
      }
      const cached = this.externalEmbedderCache.get(query);
      if (cached) {
        queryNeuralVec = cached;
      } else {
        const [rawVec] = await options.embedder([query]);
        if (rawVec) {
          const normVec = new Float32Array(rawVec);
          l2NormalizeInPlace(normVec);
          this.externalEmbedderCache.set(query, normVec);
          queryNeuralVec = normVec;
        }
      }
    }
    return this.executeSearch(query, options, queryNeuralVec);
  }

  private executeSearch(
    query: string,
    options: HybridSearchOptions,
    queryNeuralVec: Float32Array | undefined,
  ): RetrievedEvidence[] {
    const trimmed = query.trim();
    if (!trimmed || this.entries.length === 0) return [];

    const topK = Math.max(1, options.topK ?? 8);
    const rerankTopK = Math.max(topK, options.rerankTopK ?? 24);
    const rrfK = options.rrfK ?? DEFAULT_RRF_K;
    const mode = options.mode ?? 'hybrid';
    const enableRerank = options.rerank ?? true;
    const mmrLambda = clamp(options.mmrLambda ?? 0.85, 0.05, 1.0);

    // Filter candidate indices deterministically
    const candidateIndices: number[] = [];
    for (let i = 0; i < this.entries.length; i++) {
      const p = this.entries[i].passage;
      if (options.sourceIdFilter && p.sourceId !== options.sourceIdFilter) continue;
      if (options.stageIdFilter && !p.stageIds.includes(options.stageIdFilter)) continue;
      candidateIndices.push(i);
    }
    if (candidateIndices.length === 0) return [];

    // Prepare query representations
    const qTokens = tokenizePreservingCodes(trimmed);
    const qUniqueTokens = [...new Set(qTokens)];
    const qContentTokens = extractContentTokens(trimmed);
    const qCodes = extractAlphanumericCodes(trimmed);
    const qCodeSet = new Set(qCodes.map((c) => c.toUpperCase()));
    const qQuantities = extractQuantitativeThresholds(trimmed);
    const qDenseFeatures = extractDenseFeatures(trimmed);
    const qDenseVec = projectToDenseVector(
      qDenseFeatures,
      this.denseFeatureIdf,
      this.defaultDenseIdf,
      this.denseDims,
    );

    const N = this.entries.length;
    const boostEntities = options.boostEntityIds ? new Set(options.boostEntityIds) : undefined;
    const boostStages = options.boostStageIds ? new Set(options.boostStageIds) : undefined;

    // 1. Score Channel A (Okapi BM25), Channel B (Dense Cosine), Channel C (Graph Proximity)
    const bm25Scores = new Float64Array(candidateIndices.length);
    const denseScores = new Float64Array(candidateIndices.length);
    const graphScores = new Float64Array(candidateIndices.length);

    for (let ci = 0; ci < candidateIndices.length; ci++) {
      const entry = this.entries[candidateIndices[ci]];

      // Channel A: Okapi BM25 (k1 = 1.5, b = 0.75) with exact code/unit weighting
      let bm25 = 0;
      const dlNorm = 1 - this.bm25B + this.bm25B * (entry.length / this.avgDocLen);
      for (const qt of qUniqueTokens) {
        const tf = entry.tf.get(qt) ?? 0;
        if (tf <= 0) continue;
        const df = this.bm25Df.get(qt) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const specWeight = isHighSpecificityToken(qt) ? 1.65 : 1.0;
        bm25 += specWeight * idf * ((tf * (this.bm25K1 + 1)) / (tf + this.bm25K1 * dlNorm));
      }
      // Explicit exact alphanumeric code match boost
      if (qCodeSet.size > 0) {
        let matched = 0;
        for (const qc of qCodeSet) {
          if (entry.codeSet.has(qc)) matched++;
        }
        if (matched > 0) {
          bm25 *= 1 + 0.35 * (matched / qCodeSet.size);
        }
      }
      bm25Scores[ci] = bm25;

      // Channel B: Dense L2-normalized cosine similarity (subword + synonym + optional neural)
      const builtInCos = Math.max(0, dotProduct(qDenseVec, entry.denseVec));
      if (queryNeuralVec && entry.neuralVec) {
        const neuralCos = Math.max(0, dotProduct(queryNeuralVec, entry.neuralVec));
        denseScores[ci] = 0.65 * neuralCos + 0.35 * builtInCos;
      } else {
        denseScores[ci] = builtInCos;
      }

      // Channel C: Entity / Stage graph proximity
      let gScore = 0;
      if (boostEntities && boostEntities.size > 0 && entry.passage.entityIds.length > 0) {
        let hits = 0;
        for (const eid of entry.passage.entityIds) {
          if (boostEntities.has(eid)) hits++;
        }
        gScore += hits / Math.max(1, boostEntities.size);
      }
      if (boostStages && boostStages.size > 0 && entry.passage.stageIds.length > 0) {
        let hits = 0;
        for (const sid of entry.passage.stageIds) {
          if (boostStages.has(sid)) hits++;
        }
        gScore += hits / Math.max(1, boostStages.size);
      }
      graphScores[ci] = gScore;
    }

    // 2. Compute deterministic 1-based channel ranks
    const bm25Order = candidateIndices
      .map((_, ci) => ci)
      .filter((ci) => bm25Scores[ci] > 0)
      .sort((a, b) => bm25Scores[b] - bm25Scores[a] || a - b);

    const denseOrder = candidateIndices
      .map((_, ci) => ci)
      .filter((ci) => denseScores[ci] > 1e-6)
      .sort((a, b) => denseScores[b] - denseScores[a] || a - b);

    const graphOrder = candidateIndices
      .map((_, ci) => ci)
      .filter((ci) => graphScores[ci] > 0)
      .sort((a, b) => graphScores[b] - graphScores[a] || a - b);

    const bm25RankMap = new Map<number, number>();
    bm25Order.forEach((ci, idx) => bm25RankMap.set(ci, idx + 1));
    const denseRankMap = new Map<number, number>();
    denseOrder.forEach((ci, idx) => denseRankMap.set(ci, idx + 1));
    const graphRankMap = new Map<number, number>();
    graphOrder.forEach((ci, idx) => graphRankMap.set(ci, idx + 1));

    // 3. Fuse via Reciprocal Rank Fusion (RRF, k = 60) or single-channel mode
    const scoredCandidates: {
      ci: number;
      entry: IndexedDocEntry;
      bm25Score: number;
      denseScore: number;
      graphScore: number;
      rrfScore: number;
      bm25Rank?: number;
      denseRank?: number;
      graphRank?: number;
    }[] = [];

    for (let ci = 0; ci < candidateIndices.length; ci++) {
      const bm25Rank = bm25RankMap.get(ci);
      const denseRank = denseRankMap.get(ci);
      const graphRank = graphRankMap.get(ci);

      let fused = 0;
      if (mode === 'bm25') {
        if (bm25Rank === undefined) continue;
        fused = bm25Scores[ci];
      } else if (mode === 'dense') {
        if (denseRank === undefined) continue;
        fused = denseScores[ci];
      } else {
        if (bm25Rank === undefined && denseRank === undefined && graphRank === undefined) {
          continue;
        }
        if (bm25Rank !== undefined) fused += 1.0 / (rrfK + bm25Rank);
        if (denseRank !== undefined) fused += 1.0 / (rrfK + denseRank);
        if (graphRank !== undefined) fused += 0.5 / (rrfK + graphRank);
      }

      scoredCandidates.push({
        ci,
        entry: this.entries[candidateIndices[ci]],
        bm25Score: bm25Scores[ci],
        denseScore: denseScores[ci],
        graphScore: graphScores[ci],
        rrfScore: fused,
        bm25Rank,
        denseRank,
        graphRank,
      });
    }

    if (scoredCandidates.length === 0) return [];

    scoredCandidates.sort(
      (a, b) =>
        b.rrfScore - a.rrfScore ||
        b.bm25Score - a.bm25Score ||
        b.denseScore - a.denseScore ||
        a.entry.passage.id.localeCompare(b.entry.passage.id),
    );

    // 4. Pairwise Cross-Scorer Reranker over top-K candidates
    const pool = scoredCandidates.slice(0, rerankTopK);
    const maxRrf = Math.max(1e-9, pool[0].rrfScore);
    const resolvedPolarity = this.resolveQueryPolarity(trimmed, options.expectedPolarity ?? 'auto');

    const reranked: RetrievedEvidence[] = pool.map((cand) => {
      const matchedCodes = qCodes.filter((c) => cand.entry.codeSet.has(c.toUpperCase()));
      const { score: crossScore, polarityAligned } = this.scorePairwiseInteraction(
        trimmed,
        qContentTokens,
        qCodes,
        qQuantities,
        cand.entry,
        resolvedPolarity,
      );

      const normRrf = cand.rrfScore / maxRrf;
      const finalScore = enableRerank
        ? 0.55 * normRrf + 0.45 * crossScore
        : cand.rrfScore;

      return {
        passage: cand.entry.passage,
        bm25Score: cand.bm25Score,
        denseScore: cand.denseScore,
        graphScore: cand.graphScore,
        rrfScore: cand.rrfScore,
        rerankScore: crossScore,
        finalScore,
        ...(cand.bm25Rank !== undefined && { bm25Rank: cand.bm25Rank }),
        ...(cand.denseRank !== undefined && { denseRank: cand.denseRank }),
        ...(cand.graphRank !== undefined && { graphRank: cand.graphRank }),
        matchedCodes,
        polarityAligned,
      };
    });

    reranked.sort(
      (a, b) =>
        b.finalScore - a.finalScore ||
        b.rrfScore - a.rrfScore ||
        a.passage.id.localeCompare(b.passage.id),
    );

    if (mmrLambda >= 0.999 || reranked.length <= 1 || topK === 1) {
      return reranked.slice(0, topK);
    }

    // 5. Maximal Marginal Relevance (MMR) deduplication for diverse multi-doc coverage
    return this.selectWithMmr(reranked, topK, mmrLambda);
  }

  private resolveQueryPolarity(
    query: string,
    mode: 'auto' | 'positive' | 'prohibition' | 'any',
  ): 'positive' | 'prohibition' | 'any' {
    if (mode !== 'auto') return mode;
    if (PROHIBITION_QUERY_RE.test(query)) return 'prohibition';
    const assessment = classifyAssertionText(query);
    if (assessment.status === 'NEGATED_PROHIBITED') return 'prohibition';
    return 'positive';
  }

  /**
   * Pairwise Cross-Scorer over `(query, candidate)` combining:
   * - Exact phrase & tight token proximity window
   * - Alphanumeric code conservation (penalizing near-miss code mismatches like `ISO-13485` vs `ISO-13486`)
   * - Canonical quantitative/unit match vs contradiction
   * - Strict negation/polarity alignment
   * - Antonym conflict penalty
   * - Structural authority weight
   */
  private scorePairwiseInteraction(
    query: string,
    qContentTokens: readonly string[],
    qCodes: readonly string[],
    qQuantities: readonly QuantitativeConstraint[],
    entry: IndexedDocEntry,
    expectedPolarity: 'positive' | 'prohibition' | 'any',
  ): { score: number; polarityAligned: boolean } {
    const passageText = entry.passage.text;
    const pLower = passageText.toLowerCase();
    const qLower = query.toLowerCase();

    // A. Content token coverage & exact contiguous phrase proximity
    let exactPhraseBonus = 0;
    if (qLower.length >= 6 && pLower.includes(qLower)) {
      exactPhraseBonus = 0.25;
    }

    let proximityScore = 0;
    if (qContentTokens.length > 0) {
      const positions: number[] = [];
      let matchedTerms = 0;
      for (const qt of qContentTokens) {
        const stem = simpleStem(qt);
        let idx = entry.tokens.indexOf(qt);
        if (idx < 0 && entry.stemSet.has(stem)) {
          // Find approximate position of stemmed match
          idx = entry.tokens.findIndex((t) => simpleStem(t) === stem);
        }
        if (idx >= 0) {
          matchedTerms++;
          positions.push(idx);
        }
      }
      const coverage = matchedTerms / qContentTokens.length;
      let compactness = 0;
      if (positions.length >= 2) {
        positions.sort((a, b) => a - b);
        const span = positions[positions.length - 1] - positions[0] + 1;
        compactness = Math.min(1, positions.length / Math.max(positions.length, span));
      } else if (positions.length === 1) {
        compactness = 0.5;
      }
      proximityScore = 0.28 * coverage + 0.14 * compactness;
    }

    // B. Exact alphanumeric code match vs near-miss mismatch
    let codeScore = 0;
    if (qCodes.length > 0) {
      let exactHits = 0;
      let prefixNearMiss = 0;
      for (const qc of qCodes) {
        const upper = qc.toUpperCase();
        if (entry.codeSet.has(upper)) {
          exactHits++;
        } else {
          // Detect code from same prefix family (e.g. LOT-402-A vs LOT-402-B)
          const prefix = upper.replace(/[0-9A-Z]+$/u, '');
          if (prefix.length >= 3 && [...entry.codeSet].some((ec) => ec.startsWith(prefix))) {
            prefixNearMiss++;
          }
        }
      }
      codeScore = 0.35 * (exactHits / qCodes.length) - 0.25 * (prefixNearMiss / qCodes.length);
    }

    // C. Canonical quantitative/unit match vs same-dimension mismatch
    let numericScore = 0;
    if (qQuantities.length > 0) {
      let matches = 0;
      let conflicts = 0;
      for (const qq of qQuantities) {
        const exact = entry.passage.quantities.some((pq) => areQuantitiesEquivalent(qq, pq));
        if (exact) {
          matches++;
        } else if (
          qq.dimension !== 'generic' &&
          entry.passage.quantities.some((pq) => pq.dimension === qq.dimension)
        ) {
          conflicts++;
        }
      }
      numericScore = 0.28 * (matches / qQuantities.length) - 0.22 * (conflicts / qQuantities.length);
    }

    // D. Polarity / negation sensitivity
    const isPassageProhibited = entry.passage.assertionStatus === 'NEGATED_PROHIBITED';
    let polarityScore = 0;
    let polarityAligned = true;

    if (expectedPolarity === 'prohibition') {
      if (isPassageProhibited) {
        polarityScore = 0.35;
        polarityAligned = true;
      } else {
        polarityScore = -0.25;
        polarityAligned = false;
      }
    } else if (expectedPolarity === 'positive') {
      if (isPassageProhibited) {
        // Strong penalty so prohibitions never impersonate positive instructions
        polarityScore = -0.55;
        polarityAligned = false;
      } else if (entry.passage.assertionStatus === 'HISTORICAL_CONTEXT') {
        polarityScore = -0.18;
      } else {
        polarityScore = 0.12;
      }
    }

    // E. Directional antonym conflict penalty (e.g. "open valve" vs "close valve")
    const antonymConflicts = findAntonymConflicts(query, passageText);
    const antonymPenalty = antonymConflicts.length > 0 ? -0.25 * Math.min(2, antonymConflicts.length) : 0;
    if (antonymConflicts.length > 0) {
      polarityAligned = false;
    }

    // F. Structural authority (native structured > native prose > noisy OCR)
    const authorityBoost = 0.12 * entry.passage.structuralAuthority;

    const total =
      exactPhraseBonus +
      proximityScore +
      codeScore +
      numericScore +
      polarityScore +
      antonymPenalty +
      authorityBoost;

    return { score: total, polarityAligned };
  }

  private selectWithMmr(
    ranked: readonly RetrievedEvidence[],
    topK: number,
    lambda: number,
  ): RetrievedEvidence[] {
    const vecById = new Map<string, Float32Array>();
    for (const e of this.entries) {
      vecById.set(e.passage.id, e.denseVec);
    }

    const selected: RetrievedEvidence[] = [];
    const remaining = [...ranked];
    const maxScore = Math.max(1e-9, Math.abs(ranked[0].finalScore));

    while (selected.length < topK && remaining.length > 0) {
      let bestIdx = 0;
      let bestMmr = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        const rel = cand.finalScore / maxScore;
        let maxSim = 0;
        const candVec = vecById.get(cand.passage.id);
        if (candVec && selected.length > 0) {
          for (const sel of selected) {
            const selVec = vecById.get(sel.passage.id);
            if (!selVec) continue;
            const sim = Math.max(0, dotProduct(candVec, selVec));
            if (sim > maxSim) maxSim = sim;
          }
        }
        const mmr = lambda * rel - (1 - lambda) * maxSim;
        if (mmr > bestMmr) {
          bestMmr = mmr;
          bestIdx = i;
        }
      }

      selected.push(remaining.splice(bestIdx, 1)[0]);
    }

    return selected;
  }
}

// ---------------------------------------------------------------------------
// Corpus Extraction & Convenience Factory Functions
// ---------------------------------------------------------------------------

/** Build lookup maps linking `(sourceId, blockId)` to stage IDs, entity IDs, and external assertions. */
function buildPassageMetadataMaps(
  graph: ProcessGraph | undefined,
  ml: ExternalMlContext | undefined,
): {
  stageIdsByBlockKey: Map<string, Set<string>>;
  entityIdsByBlockKey: Map<string, Set<string>>;
  assertionByBlockKey: Map<string, { status: AssertionStatus; conditionGuard?: string }>;
} {
  const stageIdsByBlockKey = new Map<string, Set<string>>();
  const entityIdsByBlockKey = new Map<string, Set<string>>();
  const assertionByBlockKey = new Map<string, { status: AssertionStatus; conditionGuard?: string }>();

  const addStage = (sourceId: string, blockId: string, stageId: string) => {
    const key = `${sourceId}|${blockId}`;
    let set = stageIdsByBlockKey.get(key);
    if (!set) {
      set = new Set<string>();
      stageIdsByBlockKey.set(key, set);
    }
    set.add(stageId);
  };

  const addEntity = (sourceId: string, blockId: string, entityId: string) => {
    const key = `${sourceId}|${blockId}`;
    let set = entityIdsByBlockKey.get(key);
    if (!set) {
      set = new Set<string>();
      entityIdsByBlockKey.set(key, set);
    }
    set.add(entityId);
  };

  if (graph) {
    for (const stage of graph.stages) {
      for (const cite of stage.citations) {
        addStage(cite.sourceId, cite.blockId, stage.id);
      }
      for (const cites of Object.values(stage.evidence)) {
        if (!cites) continue;
        for (const cite of cites) {
          addStage(cite.sourceId, cite.blockId, stage.id);
        }
      }
    }
  }

  if (ml?.entities) {
    for (const ent of ml.entities) {
      for (const cite of ent.citations ?? []) {
        addEntity(cite.sourceId, cite.blockId, ent.id);
      }
    }
  }

  if (ml?.assertions) {
    for (const a of ml.assertions) {
      const key = `${a.sourceId}|${a.blockId}`;
      // Prioritize NEGATED_PROHIBITED if multiple assertions exist on the same block
      const prev = assertionByBlockKey.get(key);
      if (!prev || a.status === 'NEGATED_PROHIBITED') {
        assertionByBlockKey.set(key, {
          status: a.status,
          conditionGuard: a.conditionGuard,
        });
      }
    }
  }

  return { stageIdsByBlockKey, entityIdsByBlockKey, assertionByBlockKey };
}

/**
 * Extract atomic, UTF-16-grounded `EvidencePassage[]` from one or more
 * `DocumentSource`s (optionally linked to `ProcessGraph` stages and `ExternalMlContext`).
 */
export function extractEvidencePassages(
  sources: readonly DocumentSource[],
  options: BuildIndexOptions = {},
): EvidencePassage[] {
  const { stageIdsByBlockKey, entityIdsByBlockKey, assertionByBlockKey } =
    buildPassageMetadataMaps(options.graph, options.ml);

  const passages: EvidencePassage[] = [];

  for (const source of sources) {
    for (const block of source.blocks) {
      if (!block.text || !block.text.trim()) continue;
      const blockKey = `${source.id}|${block.id}`;
      const stageIds = [...(stageIdsByBlockKey.get(blockKey) ?? [])].sort();
      const entityIds = [...(entityIdsByBlockKey.get(blockKey) ?? [])].sort();
      const externalAssertion = assertionByBlockKey.get(blockKey);
      const authority = computeStructuralAuthority(block);

      const segments = splitBlockWithOffsets(block.text);
      for (let idx = 0; idx < segments.length; idx++) {
        const seg = segments[idx];
        const localAssertion = classifyAssertionText(seg.text);
        // Use per-sentence local assertion when the block has multiple segments, or external override for single-segment blocks
        const status: AssertionStatus =
          segments.length === 1 && externalAssertion
            ? externalAssertion.status
            : localAssertion.status;
        const conditionGuard =
          localAssertion.conditionGuard ??
          (segments.length === 1 ? externalAssertion?.conditionGuard : undefined);

        const citation: Citation = {
          sourceId: source.id,
          sourceName: source.name,
          page: block.page,
          blockId: block.id,
          line: seg.line,
          start: seg.start,
          end: seg.end,
          quote: block.text.slice(seg.start, seg.end),
          method: block.method || 'native',
          ...(block.confidence !== undefined && { confidence: block.confidence }),
          ...(block.bbox && { bbox: [...block.bbox] }),
        };

        passages.push({
          id: `${source.id}:${block.id}:${idx}`,
          sourceId: source.id,
          sourceName: source.name,
          page: block.page,
          blockId: block.id,
          kind: block.kind || 'text',
          method: block.method || 'native',
          ...(block.role && { role: block.role }),
          ...(block.confidence !== undefined && { confidence: block.confidence }),
          ...(block.bbox && { bbox: [...block.bbox] }),
          text: seg.text,
          citation,
          assertionStatus: status,
          ...(conditionGuard && { conditionGuard }),
          codes: extractAlphanumericCodes(seg.text),
          quantities: extractQuantitativeThresholds(seg.text),
          stageIds,
          entityIds,
          structuralAuthority: authority,
        });
      }
    }
  }

  return passages;
}

/**
 * Build a complete Hybrid Retrieval Index directly from a `DocumentGuide` or
 * raw `DocumentSource[]`.
 */
export function createHybridRetrievalIndex(
  input: DocumentGuide | readonly DocumentSource[],
  options: BuildIndexOptions = {},
): HybridEvidenceIndex {
  const isArray = Array.isArray(input);
  const sources: readonly DocumentSource[] = isArray
    ? (input as readonly DocumentSource[])
    : (input as DocumentGuide).sources;
  const graph = isArray ? options.graph : (options.graph ?? (input as DocumentGuide).graph);
  const passages = extractEvidencePassages(sources, { ...options, graph });
  return new HybridEvidenceIndex(passages, { ...options, graph });
}

/** Convenience one-shot synchronous hybrid retrieval helper. */
export function hybridRetrieve(
  index: HybridEvidenceIndex,
  query: string,
  options: HybridSearchOptions = {},
): RetrievedEvidence[] {
  return index.search(query, options);
}

/** Convenience one-shot asynchronous hybrid retrieval helper (supports optional ONNX `DenseEmbedder`). */
export function hybridRetrieveAsync(
  index: HybridEvidenceIndex,
  query: string,
  options: HybridSearchOptions = {},
): Promise<RetrievedEvidence[]> {
  return index.searchAsync(query, options);
}
