# On-Device 5-Layer ML & DL Document Intelligence Pipeline

Technical reference for the local, deterministic, citation-grounded 5-layer document intelligence pipeline shipped in `@cueveris/document-intelligence`.

## Runtime Contract & Design Principles

- **Local & Zero-API Execution:** Every module under `src/layout/`, `src/pipeline/`, `src/ml/`, and `src/findings/` is pure ES2022 TypeScript with zero `node:` built-ins and zero mandatory network requests. The same code runs in Browser Web Workers (`src/browser/documents.worker.js`) and Node 24+ ESM.
- **Deterministic Outputs:** Seeded Mulberry32 PRNG for Isolation Forest, exact dynamic programming for CRF Viterbi/Forward-Backward and PAVA isotonic regression, and stable tie-breaking across sorting and graph ranking. Calling `analyzeDocumentPipeline(guide, { generatedAt })` twice yields byte-identical JSON.
- **Web Worker Structured-Clone Safety:** `DocumentGuide.keyFindings` and `DocumentGuide.pipelineDiagnostics` contain only plain JSON-compatible objects, arrays, and primitives (no `Map`, `Set`, or functions) and pass `structuredClone(guide)` cleanly across worker `postMessage` boundaries.
- **Backward Compatibility:** `DocumentGuide.version` remains `1`. `assembleGuide()` attaches `keyFindings?: DocumentKeyFindings` and `pipelineDiagnostics?: PipelineDiagnosticsSummary` additively, and `correctBlock()` recomputes both atomically in the same transaction as the process graph.
- **Optional Local Neural Hooks:** Pure-TS inference runs by default at low latency; optional same-origin hooks support local ONNX/Transformers.js extensions (`CrfEmissionBoostHook`, `DenseEmbedder`, `NliVerifier`) alongside the existing `PP-OCRv5`, `TrOCR`, and `SmolVLM-256M` browser paths.

```text
Document Collection (1–12 files: PDF, Office, HTML, DITA, CSV/TSV, Markdown, BPMN/draw.io/SVG, Scans)
  │
  ▼
Layer 1: Spatial Ingestion & Quality   (src/layout/*, src/pipeline/cascade.ts, src/formats/layout.ts, src/fields/*)
  • 4-tier cascade routing + 10-feature reference-free CER / raster blur-contrast-skew-ink estimation
  • [0, 1000] LayoutLMv3 coordinate features + XY-Cut++ multi-column reading order & running header/footer masks
  • Split-and-Merge borderless/spanned table recovery + multi-page stitching + deterministic arithmetic checks
  • Quadrant-balanced k-NN Spatial Graph (15-dim relative geometry) + distant header-to-line-item binding
  │
  ▼
Layer 2: Sequence, Assertion & Entity Graph ML   (src/ml/crf*.ts, assertion.ts, entity-graph.ts)
  • 15-state BIO Linear-Chain CRF (hard -Infinity BIO mask, exact Viterbi + log-space Forward-Backward marginals)
  • 4-class bidirectional clause-scoped ConText Assertion Status (pseudo-negation & double-negation shielding)
  • Canonical entity & 9-dimension SI unit normalizer + heterogeneous cross-doc graph + PageRank + contradictions
  │
  ▼
Layer 3: Unsupervised Anomaly Detection   (src/ml/isolation-forest.ts)
  • Seeded Isolation Forest + healthy cold-start reference prior across Page (10D), Stage (10D), Table (8D)
  • Baseline-gated Local-DIFFI root-cause feature attributions
  │
  ▼
Layer 4: Calibration, HITL Routing & Auditability   (src/ml/calibration.ts)
  • Platt scaling (Lin-Lin-Weng Newton-Raphson), PAVA isotonic regression, Brier/ECE/MCE audit metrics
  • 10 calibrated channel priors + Bayes-optimal 3-way expected-risk HITL router + exact additive log-odds reasons
  │
  ▼
Layer 5: Grounded Key Findings & Proctor Supervision Brief   (src/findings/*)
  • Hybrid retrieval: Okapi BM25 + subword/synonym dense + graph proximity + RRF (k=60) + polarity reranker + MMR
  • Deterministic Boolean Criteria Decision Trees (AND / OR / NOT / SEQUENCE_BEFORE / THRESHOLD + Kleene 3-valued)
  • 4-check Faithfulness/NLI Guardrail (exact UTF-16 substring, numeric/unit, polarity/antonym, entailment)
  • 8-section Proctor Supervision Brief + schema validation + Markdown export (works even on zero-stage docs)
  │
  ▼
DocumentGuide { version: 1, sources, graph, keyFindings, pipelineDiagnostics }
```

---

## Layer 1 — Spatial Layout, Table Structure Recovery & 4-Tier Cascade

### 1.1 Normalized `[0, 1000]` Coordinates & Spatial Block Features (`src/layout/coords.ts`)
Maps `[0, 1]` bounding boxes onto quantized integer `[0, 1000]` coordinates (`Box1000`) to eliminate floating-point rounding drift across projection histograms and alignment checks. `extractSpatialBlockFeatures()` computes per-page isolated 24-dimensional LayoutLMv3-inspired feature vectors (normalized box coordinates, relative width/height, aspect ratio, left/right margin distances, indentation bins, page zone, alignment peers, and lexical cues).

### 1.2 XY-Cut++ Recursive Reading Order (`src/layout/xycut.ts`, wired into `src/formats/layout.ts`)
- `detectRunningHeadersFooters()` normalizes digits, dates, and page numbers (`Page 1 of 6` → `page #`) in top/bottom bands across multi-page documents to isolate repeating running headers and footers before body layout partitioning.
- `orderBlocksXyCutPlus()` handles 1, 2, 3, and 4+ column layouts, full-width spanning banners (via lossless band partitioning and cross-layout pre-masking + geometry-aware reinsertion), L-shaped figure wraps, nested sidebars, and region-scoped Cueveris numbered-heading + side-by-side figure guards (`isNumberedHeadingBlock`).
- `readingOrder()` in `src/formats/layout.ts` delegates multi-column ordering to `orderBlocksXyCutPlus` while preserving small-page fast paths and single-step PDF+OCR `figure-text` ordering.

### 1.3 Complex Table Structure Recovery & Arithmetic Validation (`src/layout/table-recovery.ts`, `src/layout/tables.ts`, wired into `src/formats/layout.ts`)
- `recoverTables()` handles both native structured tables (CSV/TSV/Markdown/Office `cells`) and positioned borderless or ruled visual tables via row banding, 1D X-projection valley column discovery, a non-prose discriminator (rejecting 2- and 3-column flowing narrative articles), `colSpan` super-header composition (`Tolerance > Min`), vertical `rowSpan` cell recovery, and multi-line wrapped cell merging preserving all contributing `blockIds`.
- Multi-page stitching merges tables across consecutive pages when column-center drift is `<= 0.045` and either headers repeat (deduplicated) or column data-type profiles match (`cosine >= 0.72`), guarded against intervening headings or narrative prose.
- `parseLocaleNumber()` and `parseCellValue()` handle US (`1,234.56`), EU (`1.234,56`), Swiss (`1'234.50`), and accounting negative `(125.50)` formats, currencies, percentages, tolerances (`180 ± 5 °C`), ranges, and compound durations (`2 min 30 s`).
- `validateTableArithmetic()` runs deterministic checks for `column-sum` (without double-counting subtotals or `rowSpan` cells), `percent-sum`, horizontal `row-product` (`Qty × Unit Price = Amount`), `min-max-range` inversions, and `duration-rollup` across mixed time units.
- `tableRows()` in `src/formats/layout.ts` runs a two-stage cascade: fast procedural header alignment first, followed by guarded `recoverTables` fallback on remaining positioned blocks (refusing colon-delimited KV forms, 2-column prose, numbered headings, and widgets).

### 1.4 Quadrant k-NN Spatial Graph & Field Augmentation (`src/layout/spatial-graph.ts`, wired into `src/fields/geometry.ts` & `src/fields/index.ts`)
- `buildSpatialGraph()` constructs a quadrant-balanced `k = 8` directional graph plus global top-band metadata header-anchor edges, computing exact 15-dimensional relative geometry edge vectors (`dx`, `dy`, `gapX`, `gapY`, `euclideanDist`, `cosTheta`, `sinTheta`, `iouX`, `iouY`, `logWidthRatio`, `logHeightRatio`, `alignLeft`, `alignRight`, `alignMidY`, `interveningNorm`), 1-hop column-sibling consistency & competitive nomination suppression, and neighborhood softmax attention.
- `extractSpatialKeyValueLinks()` resolves `KEY_VALUE` and distant `HEADER_TO_LINE_ITEM` bindings (supporting inline `Key: Value`, hash/code headers such as `Batch #402`, split KV headers, and cross-page header propagation while ignoring bare section headings).
- `linkBoxes()` (`src/fields/geometry.ts`) augments Cueveris's 48-band local matcher with Layer 1 graph recovery for distant right-aligned values (`dx > 0.28`), boxed stacked pairs, and multi-line wrapped value continuations (`CONTINUATION` edges) while strictly honoring Stage 1 ambiguity refusals. `analyzeDocumentFields()` exposes `FieldAnalysis { fields, reviewCandidates, headerLinks }` and optional `continuationBlockIds`.

### 1.5 4-Tier Ingestion Cascade & Reference-Free Page Quality (`src/pipeline/cascade.ts`)
- `assessPageQuality()`, `routeCascadeTier()`, and `assessDocumentCascade()` compute a 10-feature reference-free quality vector (native ratio, OCR confidence mean/p10/std, multilingual OOV/gibberish ratio, unmapped/PUA glyph ratio, token fragmentation, 2D box overlap anomaly, plus optional pure-ES2022 raster blur/contrast/skew/ink metrics from `estimateRasterQuality()`).
- A calibrated logistic mapping estimates page Character Error Rate (`estimatedCer ∈ [0, 1]`) and routes pages across four tiers (`tier-0-native-structured`, `tier-1-native-spatial`, `tier-2-ocr-visual`, `tier-3-fallback-escalation`) with explicit reason codes (`estimated_cer_above_threshold`, `low_ocr_p10_confidence`, `high_unmapped_glyph_ratio`, `excessive_raster_blur`, `severe_page_skew`, `empty_extraction_on_inked_page`, `blank_page`).

---

## Layer 2 — Linear-Chain CRF, Clause-Scoped Assertion Status & Entity Graph

### 2.1 Linear-Chain CRF (`src/ml/crf-weights.ts`, `src/ml/crf.ts`)
- 15-state procedural BIO tagset covering `ACTION`, `ACTOR`, `TOOL_MATERIAL`, `THRESHOLD_METRIC`, `CONDITION_GATE`, `HAZARD_PROHIBITION`, and `CRITERION_OUTCOME` (`CRF_TAGS`).
- Enforces hard `-Infinity` BIO transition constraints (`applyBioTransitionMask`), guaranteeing 0% illegal transitions (`O → I-*` or cross-class `B-X → I-Y`).
- Provides exact $O(T \cdot |S|^2)$ `viterbiDecode`, numerically stable log-space `forwardBackward` (`logZ`, `alpha`, `beta`, `posteriors`), exact span marginal posteriors `computeSpanMarginal`, high-level `decodeCrfSequence` / `extractCrfSpans` (accepting optional local ONNX `emissionBoost`), and L2-regularized AdaGrad `trainLinearChainCrf`.

### 2.2 Bidirectional Clause-Scoped Assertion Status (`src/ml/assertion.ts`)
- `classifyAssertion()` (alias `classifyAssertionStatus`) and `splitContrastiveClauses()` classify text into `PRESENT_MANDATORY`, `NEGATED_PROHIBITED`, `CONDITIONAL_POSSIBLE`, or `HISTORICAL_CONTEXT` across EN, DE, FR, IT, and ES cues.
- Shields pseudo-negations (`not only`, `no later than`, `without fail`, `No. 4`) prior to trigger scanning, resolves mandatory double-negations (`never omit`, `do not skip`, `is not optional`) to `PRESENT_MANDATORY`, and separates contrastive clauses (`Do not apply heat; instead allow air drying`) so prohibitions never pollute active executable steps.

### 2.3 Canonical Entity Normalization & Heterogeneous Graph (`src/ml/entity-graph.ts`)
- `normalizeEntity()` applies NFKC normalization, singularization, and abbreviation expansion while keeping exact alphanumeric identifiers/codes (`SOP-42`, `LOT-8821`, `ISO-13485`) intact.
- `canonicalizeQuantity()` and `extractQuantities()` normalize measurements across 9 SI dimensions (`s`, `m`, `g`, `mL`, `°C`, `kPa`, `Nm`, `rpm`, `%`).
- `buildHeterogeneousEntityGraph()` builds typed `document`, `stage`, `entity`, and `table` nodes with 7 relation edges (`MENTIONS`, `REQUIRES_TOOL`, `OWNED_BY_ACTOR`, `PROHIBITS`, `CONSTRAINS_METRIC`, `CORROBORATES`, `CONTRADICTS`), computes deterministic Personalized PageRank (15 iterations, $d = 0.85$), pairwise document Jaccard overlap, and cross-document quantitative/polarity contradictions.

---

## Layer 3 — Unsupervised Isolation Forest & Local-DIFFI Attribution

**Module:** `src/ml/isolation-forest.ts`

- Deterministic `mulberry32` PRNG + exact Liu et al. `IsolationForest` scoring $s(x, \psi) = 2^{-E[h(x)] / c(\psi)}$ with exact harmonic normalizer `averagePathLength`.
- Ships healthy cold-start reference priors (`PAGE_FEATURE_BASELINE` 10D, `STAGE_FEATURE_BASELINE` 10D, `TABLE_FEATURE_BASELINE` 8D) combined with the current bundle via `detectBundleAnomalies()`, enabling accurate outlier detection from single-page documents up to 12-document bundles.
- Computes baseline-gated **Local-DIFFI** feature importances (`DiffiAttribution[]`) normalized to sum to 1, surfacing the top root-cause features and z-scores for every flagged page, stage, or table.

---

## Layer 4 — Post-Hoc Calibration & Cost-Sensitive HITL Routing

**Module:** `src/ml/calibration.ts`

- Parametric Platt scaling (`fitPlattScaler` via Lin-Lin-Weng damped Newton-Raphson with regularized targets + `applyPlatt`), exact $O(n \log n)$ isotonic regression (`fitIsotonicPava` + `applyIsotonic`), and calibration audit metrics (`computeBrierScore`, `computeECE` with `ece`, `mce`, and reliability bins).
- `DEFAULT_CHANNEL_CALIBRATORS` provides 10 domain-calibrated channel priors (`native-structured`, `native-pdf`, `ocr-tesseract`, `ocr-ppocrv5`, `ocr-trocr`, `crf-span`, `spatial-kv-link`, `table-recovery`, `vlm-proposal`, `finding-entailment`).
- `calibrateConfidence()` fuses contextual reliability features (native origin, page CER, cross-document corroboration, CRF span marginal, Isolation Forest anomaly score, contradictions, arithmetic errors, prohibition collisions) additively in log-odds space.
- `routeHitlDecision()` computes Bayes-optimal 3-way decisions (`auto-accept`, `hitl-review`, `abstain`) under asymmetric `RISK_PROFILE_COSTS` (`safety-critical`, `procedural`, `informational`), applies unconditional hard overrides on deterministic safety/validation failures, and emits exact additive log-odds Shapley `FeatureAttribution[]` summing identically to `finalLogit - priorLogit`.

---

## Layer 5 — Grounded Key Findings & Proctor Supervision Brief

**Modules:** `src/findings/{types,nlp-utils,retrieval,criteria-tree,faithfulness,markdown,synthesizer,index}.ts`

- **Hybrid Retrieval (`retrieval.ts`):** Combines Okapi BM25 ($k_1 = 1.5, b = 0.75$) over code-preserving tokens, a built-in subword n-gram + domain synonym-cluster dense channel (with optional async `DenseEmbedder` hook), and entity/stage graph proximity via Reciprocal Rank Fusion ($k = 60$), followed by a polarity- and unit-aware pairwise reranker and MMR diversity selection.
- **Boolean Criteria Decision Trees (`criteria-tree.ts`):** Compiles procedural stages and non-procedural policy clauses into deterministic `AND` / `OR` / `NOT` / `SEQUENCE_BEFORE` / `THRESHOLD` / `LEAF_CHECK` trees (`buildStageCriteriaTree`, `buildCriteriaTreeFromClauses`) evaluated under Kleene 3-valued logic (`evaluateCriteriaTree` → `'met' | 'unmet' | 'insufficient_info'`) with SI unit conversion and leaf bounding-box citations.
- **4-Check Faithfulness & NLI Guardrail (`faithfulness.ts`):** Every emitted `VerifiedClaim` passes through `verifyClaimFaithfulness` / `enforceFaithfulnessGuardrail`: (1) exact UTF-16 substring verification against `guide.sources`, (2) numeric, unit, comparator, and alphanumeric code conservation, (3) negation/polarity and contrast-antonym consistency, and (4) calibrated directional entailment scoring (plus optional async `NliVerifier` hook). Contradicted claims are blocked; weak/neutral claims are downgraded to verbatim source quotes.
- **8-Section Proctor Supervision Brief (`synthesizer.ts`, `markdown.ts`):** `generateKeyFindings(guide, options?)` (and `generateKeyFindingsAsync`) synthesizes `executiveSummary`, `objectiveAndScope`, `supervisionCheckpoints`, `hazardsAndProhibitions`, `requirementsInventory`, `anomaliesAndConflicts`, `hitlChecklist`, and `proctorStrategy`, accompanied by `faithfulness` and `pipelineTelemetry` ledgers, `validateKeyFindingsSchema()`, and `formatKeyFindingsMarkdown()`. Works on structured SOPs, forms, checklists, complex tables, multi-document bundles, and unstructured zero-stage prose documents without dead-ending.

---

## Unified Orchestration & Package Subpath Exports

`analyzeDocumentPipeline(guide, options?)` in `src/pipeline/intelligence.ts` executes Layers 1 → 2–4 → 5 in a single pass and is invoked automatically inside `assembleGuide()` (`src/collection.ts`), attaching `guide.keyFindings` and `guide.pipelineDiagnostics`.

| Subpath | Source Barrel | Primary Shipped Exports |
| --- | --- | --- |
| `@cueveris/document-intelligence` | `src/index.ts` | Root barrel combining collection/workflow APIs (`assembleGuide`, `processDocuments`, `correctBlock`, `buildProcessGraph`) and collision-free re-exports of Layers 1–5 (149 runtime exports) |
| `@cueveris/document-intelligence/layout` | `src/layout/index.ts` | `toBox1000`, `extractSpatialBlockFeatures`, `orderBlocksXyCutPlus`, `detectRunningHeadersFooters`, `buildSpatialGraph`, `extractSpatialKeyValueLinks`, `recoverTables`, `validateTableArithmetic`, `parseCellValue`, `parseLocaleNumber` |
| `@cueveris/document-intelligence/pipeline` | `src/pipeline/index.ts` | `analyzeDocumentPipeline`, `assessDocumentCascade`, `assessPageQuality`, `routeCascadeTier`, `estimateRasterQuality` |
| `@cueveris/document-intelligence/ml` | `src/ml/index.ts` | `extractCrfSpans`, `viterbiDecode`, `forwardBackward`, `trainLinearChainCrf`, `classifyAssertion`, `buildHeterogeneousEntityGraph`, `canonicalizeQuantity`, `IsolationForest`, `detectBundleAnomalies`, `fitPlattScaler`, `fitIsotonicPava`, `calibrateConfidence`, `routeHitlDecision`, `computeECE`, `computeBrierScore` |
| `@cueveris/document-intelligence/findings` | `src/findings/index.ts` | `generateKeyFindings`, `generateKeyFindingsAsync`, `validateKeyFindingsSchema`, `formatKeyFindingsMarkdown`, `HybridEvidenceIndex`, `hybridRetrieve`, `buildStageCriteriaTree`, `evaluateCriteriaTree`, `verifyClaimFaithfulness`, `enforceFaithfulnessGuardrail` |
| `@cueveris/document-intelligence/fields` | `src/fields/index.ts` | `analyzeDocumentFields` (`{ fields, reviewCandidates, headerLinks }`), `extractDocumentFields`, `classifyFieldLabel`, `trainFieldClassifier` |

---

## Verification & Practical Limits

Running `npm test` inside `packages/document-intelligence` executes **227 deterministic tests across 12 suites (227 passed, 0 failed)** covering:
- **Layer 1 Layout & Cascade (`tests/layout/*.test.ts`, 29 tests):** Box1000 quantization, 24D spatial features, 3/4-column & banner/L-shape XY-Cut++, running header/footer masks, borderless/colSpan/rowSpan/wrapped/multi-page table recovery & arithmetic checks, quadrant k-NN spatial graph & header binding, 4-tier cascade & raster quality metrics.
- **Layers 2–4 ML Core (`tests/ml/*.test.ts`, 32 tests):** 0% invalid BIO transitions, exact Viterbi & Forward-Backward partition verification, multilingual assertion & pseudo/double-negation tests, SI unit normalization & PageRank/contradictions, Isolation Forest + Local-DIFFI, Platt/PAVA calibration, ECE/Brier, and 3-way HITL routing with exact Shapley additivity.
- **Layer 5 Key Findings (`tests/findings/*.test.ts`, 35 tests):** Hybrid BM25+Dense RRF & negation-aware reranking, Kleene 3-valued Boolean criteria trees, 4-check faithfulness guardrail catching altered numbers & flipped negations, and `generateKeyFindings` across SOPs, forms, tables, unstructured prose, multi-doc conflicts, and Markdown export.
- **Format, Field & End-to-End Pipeline Integration (`tests/formats/`, `tests/fields/`, `tests/integration/`, `tests/workflow/`, 131 tests):** Existing format/receipt/FUNSD/workflow regressions plus Layer 1 wiring into `formats/layout.ts` & `fields/`, end-to-end 5-layer `assembleGuide` + `correctBlock`, and `structuredClone(guide)` verification.

**Practical Limits:** Automated tests verify software contracts, mathematical invariants, determinism, and synthetic/fixture accuracy. Pre-calibrated channel parameters and heuristic priors are conservative defaults rather than domain-certified clinical or industrial validation; high-consequence deployments require domain-specific validation sets and operator review of HITL-escalated items.
