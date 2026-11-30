/**
 * Layer 5.3 — 4-Check Faithfulness & NLI Entailment Guardrail.
 *
 * Enforces Pillar III's Zero-Hallucination Guarantee on every emitted finding,
 * claim, and criteria leaf by running four sequential verification gates:
 *   1. Exact UTF-16 Substring & Provenance Grounding against `DocumentSource[]`
 *   2. Numeric, Unit, Alphanumeric Code & Comparator Conservation
 *   3. Polarity, Negation, Exception & Directional Antonym Conservation
 *   4. Deterministic Lexical + Directional NLI Entailment Scoring (plus an
 *      optional async `NliVerifier` hook for local ONNX DeBERTa-v3-xsmall/HHEM)
 *
 * Unentailed (`neutral`/`partial`) claims are automatically downgraded to their
 * verified verbatim source quote, and `contradicted` or ungrounded claims are
 * blocked and recorded in the aggregate `FaithfulnessSummary` audit ledger.
 *
 * Pure ES2022 — zero Node built-ins, byte-deterministic.
 */

import type { Citation } from '../workflow/index.js';
import type { DocumentBlock, DocumentGuide, DocumentSource } from '../collection.ts';
import type {
  AssertionStatus,
  EntailmentLabel,
  FaithfulnessSummary,
  GuardrailAction,
  NliVerifier,
  ReasonCode,
  VerificationStamp,
  VerifiedClaim,
} from './types.ts';
import {
  areComparatorsConflicting,
  areQuantitiesEquivalent,
  charNgrams,
  clamp,
  classifyAssertionText,
  dedupeCitations,
  extractAlphanumericCodes,
  extractContentTokens,
  extractQuantitativeThresholds,
  extractRawNumbers,
  findAntonymConflicts,
  lookupSynonymCluster,
  roundStable,
  sigmoid,
  simpleStem,
} from './nlp-utils.ts';

// ---------------------------------------------------------------------------
// Public Interfaces
// ---------------------------------------------------------------------------

/** Options controlling Faithfulness & NLI Guardrail verification thresholds. */
export interface FaithfulnessOptions {
  /** Minimum entailment probability required to pass without verbatim downgrade (default: 0.65). */
  minEntailmentProbability?: number;
  /** Optional local ONNX NLI cross-encoder hook for `verifyClaimFaithfulnessAsync`. */
  nliVerifier?: NliVerifier;
}

/** Candidate claim submitted to `enforceFaithfulnessGuardrail`. */
export interface CandidateClaimInput {
  id: string;
  text: string;
  citations: readonly Citation[];
  assertionStatus?: AssertionStatus;
  calibratedConfidence: number;
  reasonCodes?: ReasonCode[];
}

/** Outcome returned by `enforceFaithfulnessGuardrail`. */
export interface GuardrailDecision {
  action: GuardrailAction;
  /** Present when `action !== 'blocked'`; undefined if claim was blocked. */
  claim?: VerifiedClaim;
  /** Full verification audit stamp produced for the original candidate text. */
  stamp: VerificationStamp;
}

/** Fast lookup table from `(sourceId, blockId)` to `DocumentBlock`. */
export type SourceBlockLookup = ReadonlyMap<string, ReadonlyMap<string, DocumentBlock>>;

// ---------------------------------------------------------------------------
// Source Provenance Lookup
// ---------------------------------------------------------------------------

/** Build an O(1) lookup index from `(sourceId, blockId)` to `DocumentBlock`. */
export function buildSourceBlockLookup(
  input: DocumentGuide | readonly DocumentSource[],
): SourceBlockLookup {
  const sources = Array.isArray(input)
    ? (input as readonly DocumentSource[])
    : (input as DocumentGuide).sources;
  const map = new Map<string, Map<string, DocumentBlock>>();
  for (const src of sources) {
    const blocks = new Map<string, DocumentBlock>();
    for (const blk of src.blocks) {
      blocks.set(blk.id, blk);
    }
    map.set(src.id, blocks);
  }
  return map;
}

function normalizeWs(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

// ---------------------------------------------------------------------------
// Check 1: Exact UTF-16 Substring & Provenance Grounding
// ---------------------------------------------------------------------------

function checkCitationGrounding(
  citations: readonly Citation[],
  lookup: SourceBlockLookup,
): {
  exactSubstringVerified: boolean;
  matchedCitations: number;
  totalCitations: number;
  verifiedQuotes: string[];
  notes: string[];
} {
  const notes: string[] = [];
  const verifiedQuotes: string[] = [];

  if (citations.length === 0) {
    notes.push('No source citations attached to claim.');
    return {
      exactSubstringVerified: false,
      matchedCitations: 0,
      totalCitations: 0,
      verifiedQuotes,
      notes,
    };
  }

  let matched = 0;
  for (const cite of citations) {
    const block = lookup.get(cite.sourceId)?.get(cite.blockId);
    if (!block) {
      notes.push(`Unresolved citation target ${cite.sourceId}/${cite.blockId}.`);
      continue;
    }
    if (block.page !== cite.page) {
      notes.push(`Page mismatch on ${cite.blockId}: cited p.${cite.page}, actual p.${block.page}.`);
      continue;
    }
    const quote = cite.quote;
    if (!quote || !quote.trim()) {
      notes.push(`Empty citation quote on ${cite.blockId}.`);
      continue;
    }

    // Strict UTF-16 offset match first
    const validBounds =
      Number.isInteger(cite.start) &&
      Number.isInteger(cite.end) &&
      cite.start >= 0 &&
      cite.end > cite.start &&
      cite.end <= block.text.length;

    if (validBounds && block.text.slice(cite.start, cite.end) === quote) {
      matched++;
      verifiedQuotes.push(quote);
      continue;
    }

    // Exact substring match (when offset drifted slightly across whitespace)
    if (block.text.includes(quote)) {
      matched++;
      verifiedQuotes.push(quote);
      continue;
    }

    // Whitespace-normalized substring match (only for wrapped line breaks)
    const normBlock = normalizeWs(block.text);
    const normQuote = normalizeWs(quote);
    if (normQuote.length >= 3 && normBlock.includes(normQuote)) {
      matched++;
      verifiedQuotes.push(quote);
      continue;
    }

    notes.push(`Citation quote not found verbatim in ${cite.sourceId}/${cite.blockId}.`);
  }

  return {
    exactSubstringVerified: matched === citations.length && matched > 0,
    matchedCitations: matched,
    totalCitations: citations.length,
    verifiedQuotes,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Check 2: Numeric, Unit, Code & Comparator Conservation
// ---------------------------------------------------------------------------

function checkNumericAndCodeConservation(
  claimText: string,
  premiseText: string,
): { consistent: boolean; mismatches: string[] } {
  const mismatches: string[] = [];

  // 2a. Structured alphanumeric codes (e.g., SOP-104, ISO-13485, LOT-2026A)
  const claimCodes = extractAlphanumericCodes(claimText);
  const premiseCodes = new Set(extractAlphanumericCodes(premiseText).map((c) => c.toUpperCase()));
  const premiseUpper = premiseText.toUpperCase();
  for (const code of claimCodes) {
    const upper = code.toUpperCase();
    const compact = upper.replace(/[-_/#.]/gu, '');
    if (
      !premiseCodes.has(upper) &&
      !premiseUpper.includes(upper) &&
      !premiseUpper.replace(/[-_/#.]/gu, '').includes(compact)
    ) {
      mismatches.push(`Unverified code "${code}" not present in cited source.`);
    }
  }

  // 2b. Quantitative thresholds with canonical SI unit normalization & comparator checks
  const claimQuants = extractQuantitativeThresholds(claimText);
  const premiseQuants = extractQuantitativeThresholds(premiseText);
  const explainedClaimNumbers = new Set<number>();

  for (const cq of claimQuants) {
    const equivalentMatches = premiseQuants.filter((pq) => areQuantitiesEquivalent(cq, pq));
    if (equivalentMatches.length === 0) {
      mismatches.push(
        `Quantitative threshold "${cq.raw}" (${cq.comparator}) has no equivalent value in cited source.`,
      );
      continue;
    }

    // Track explained raw numbers so unit-converted equivalents (e.g. "2 min" vs "120 s") aren't flagged by 2c
    if (cq.value !== undefined) explainedClaimNumbers.add(cq.value);
    if (cq.min !== undefined) explainedClaimNumbers.add(cq.min);
    if (cq.max !== undefined) explainedClaimNumbers.add(cq.max);
    if (cq.tolerance !== undefined) explainedClaimNumbers.add(cq.tolerance);

    // Ensure at least one equivalent match has a non-conflicting comparator
    const hasCompatibleComparator = equivalentMatches.some(
      (pq) => !areComparatorsConflicting(cq.comparator, pq.comparator),
    );
    if (!hasCompatibleComparator) {
      const premiseComps = [...new Set(equivalentMatches.map((pq) => pq.comparator))].join('/');
      mismatches.push(
        `Comparator conflict on "${cq.raw}": claim uses "${cq.comparator}" vs source "${premiseComps}".`,
      );
    }
  }

  // 2c. Standalone raw numbers not already verified via canonical unit conversion
  const claimNums = extractRawNumbers(claimText);
  const premiseNums = extractRawNumbers(premiseText);
  for (const cn of claimNums) {
    if (explainedClaimNumbers.has(cn)) continue;
    const found = premiseNums.some((pn) => {
      const tol = Math.max(1e-4, Math.abs(pn) * 1e-3);
      return Math.abs(cn - pn) <= tol;
    });
    if (!found) {
      mismatches.push(`Altered or unsupported numeric value "${cn}" not found in cited source.`);
    }
  }

  return { consistent: mismatches.length === 0, mismatches };
}

// ---------------------------------------------------------------------------
// Check 3: Polarity, Negation, Exception & Antonym Conservation
// ---------------------------------------------------------------------------

function checkPolarityConservation(
  claimText: string,
  premiseText: string,
): {
  consistent: boolean;
  polarityConflict?: string;
  contrastConflicts: string[];
} {
  const claimAssertion = classifyAssertionText(claimText);
  const premiseAssertion = classifyAssertionText(premiseText);
  const contrastConflicts = findAntonymConflicts(claimText, premiseText);

  const claimProhib = claimAssertion.status === 'NEGATED_PROHIBITED';
  const premiseProhib = premiseAssertion.status === 'NEGATED_PROHIBITED';

  // Dropped prohibition/negation: e.g. "Do not reuse cannula" -> "Reuse cannula"
  if (premiseProhib && !claimProhib) {
    return {
      consistent: false,
      polarityConflict: `Dropped prohibition/negation (source contains "${premiseAssertion.triggerQuote ?? 'negation'}", claim is affirmative).`,
      contrastConflicts,
    };
  }

  // Injected false prohibition: affirmative source flipped to prohibited claim
  if (claimProhib && !premiseProhib) {
    return {
      consistent: false,
      polarityConflict: `Injected unsupported negation/prohibition ("${claimAssertion.triggerQuote ?? 'negation'}").`,
      contrastConflicts,
    };
  }

  // Dropped explicit exception guard ("except when ...", "unless ...")
  const premiseHasExcept = /\b(?:except(?:\s+when|\s+if)?|unless)\b/iu.test(premiseText);
  const claimHasExcept = /\b(?:except(?:\s+when|\s+if)?|unless|if|when|only)\b/iu.test(claimText);
  if (premiseHasExcept && !claimHasExcept) {
    return {
      consistent: false,
      polarityConflict: 'Dropped mandatory exception/conditional guard ("except" / "unless") from source.',
      contrastConflicts,
    };
  }

  // Directional/procedural antonym inversion ("left" vs "right", "open" vs "close", "reuse" vs "discard")
  if (contrastConflicts.length > 0) {
    return {
      consistent: false,
      polarityConflict: `Directional/antonym contradiction: ${contrastConflicts.join('; ')}.`,
      contrastConflicts,
    };
  }

  return { consistent: true, contrastConflicts };
}

// ---------------------------------------------------------------------------
// Check 4: Deterministic Directional NLI Entailment Scorer
// ---------------------------------------------------------------------------

function trigramDice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 3 || b.length < 3) return 0;
  const ga = new Set(charNgrams(a, 3, 3));
  const gb = new Set(charNgrams(b, 3, 3));
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) {
    if (gb.has(g)) inter++;
  }
  return (2 * inter) / (ga.size + gb.size);
}

function scoreDirectionalEntailment(
  claimText: string,
  premiseText: string,
): {
  entailmentProbability: number;
  lexicalCoverage: number;
  phraseCoverage: number;
} {
  const normClaim = normalizeWs(claimText).toLowerCase();
  const normPremise = normalizeWs(premiseText).toLowerCase();

  if (!normClaim || !normPremise) {
    return { entailmentProbability: 0.05, lexicalCoverage: 0, phraseCoverage: 0 };
  }

  // Exact verbatim substring containment guarantees near-1.0 entailment
  if (normPremise.includes(normClaim)) {
    return { entailmentProbability: 0.98, lexicalCoverage: 1.0, phraseCoverage: 1.0 };
  }

  const claimTokens = extractContentTokens(claimText);
  const premiseTokens = extractContentTokens(premiseText);

  if (claimTokens.length === 0) {
    return { entailmentProbability: 0.5, lexicalCoverage: 1.0, phraseCoverage: 1.0 };
  }
  if (premiseTokens.length === 0) {
    return { entailmentProbability: 0.05, lexicalCoverage: 0, phraseCoverage: 0 };
  }

  const premiseExact = new Set(premiseTokens);
  const premiseStems = new Set(premiseTokens.map(simpleStem));
  const premiseClusters = new Set<number>();
  for (const pt of premiseTokens) {
    const cid = lookupSynonymCluster(pt);
    if (cid !== undefined) premiseClusters.add(cid);
  }

  // Score each claim content token's directional support in the premise
  let tokenSupportSum = 0;
  const matchedPositions: number[] = [];

  for (const ct of claimTokens) {
    let support = 0;
    let pos = -1;

    if (premiseExact.has(ct)) {
      support = 1.0;
      pos = premiseTokens.indexOf(ct);
    } else {
      const cStem = simpleStem(ct);
      if (premiseStems.has(cStem)) {
        support = 0.94;
        pos = premiseTokens.findIndex((pt) => simpleStem(pt) === cStem);
      } else {
        const cCluster = lookupSynonymCluster(ct);
        if (cCluster !== undefined && premiseClusters.has(cCluster)) {
          support = 0.84;
          pos = premiseTokens.findIndex((pt) => lookupSynonymCluster(pt) === cCluster);
        } else if (ct.length >= 4) {
          // Mild OCR/morphology fuzzy tolerance via character trigram Dice
          let bestDice = 0;
          let bestPos = -1;
          for (let i = 0; i < premiseTokens.length; i++) {
            const d = trigramDice(ct, premiseTokens[i]);
            if (d > bestDice) {
              bestDice = d;
              bestPos = i;
            }
          }
          if (bestDice >= 0.72) {
            support = 0.78 * bestDice;
            pos = bestPos;
          }
        }
      }
    }

    tokenSupportSum += support;
    matchedPositions.push(pos);
  }

  const lexicalCoverage = tokenSupportSum / claimTokens.length;

  // Compute adjacent content-pair proximity coverage in premise
  let phraseCoverage = lexicalCoverage;
  if (claimTokens.length >= 2) {
    let supportedPairs = 0;
    const totalPairs = claimTokens.length - 1;
    for (let i = 0; i < totalPairs; i++) {
      const p1 = matchedPositions[i];
      const p2 = matchedPositions[i + 1];
      if (p1 >= 0 && p2 >= 0 && Math.abs(p2 - p1) <= 8) {
        supportedPairs++;
      }
    }
    phraseCoverage = supportedPairs / totalPairs;
  }

  // Calibrated Platt-style directional entailment score
  const unsupportedRatio = 1 - lexicalCoverage;
  const logit = -2.25 + 4.35 * lexicalCoverage + 1.45 * phraseCoverage - 2.1 * unsupportedRatio;
  const entailmentProbability = roundStable(clamp(sigmoid(logit), 0.01, 0.99), 4);

  return {
    entailmentProbability,
    lexicalCoverage: roundStable(lexicalCoverage, 4),
    phraseCoverage: roundStable(phraseCoverage, 4),
  };
}

// ---------------------------------------------------------------------------
// Primary Synchronous & Asynchronous Verification Functions
// ---------------------------------------------------------------------------

/**
 * Run all 4 Faithfulness & NLI Entailment checks synchronously on a claim and
 * its cited source passages.
 */
export function verifyClaimFaithfulness(
  claimText: string,
  citations: readonly Citation[],
  sourceOrLookup: DocumentGuide | readonly DocumentSource[] | SourceBlockLookup,
  options: FaithfulnessOptions = {},
): VerificationStamp {
  const minEntail = options.minEntailmentProbability ?? 0.65;
  const lookup: SourceBlockLookup =
    sourceOrLookup instanceof Map
      ? (sourceOrLookup as SourceBlockLookup)
      : buildSourceBlockLookup(sourceOrLookup as DocumentGuide | readonly DocumentSource[]);

  const uniqueCites = dedupeCitations(citations);

  // Check 1: Exact UTF-16 Substring & Provenance Grounding
  const grounding = checkCitationGrounding(uniqueCites, lookup);
  const notes = [...grounding.notes];

  // Build premise text exclusively from verified quotes (or raw quotes if evaluating synthetic inputs)
  const premiseText =
    grounding.verifiedQuotes.length > 0
      ? grounding.verifiedQuotes.join(' ')
      : uniqueCites.map((c) => c.quote).join(' ');

  // Check 2: Numeric, Unit, Code & Comparator Conservation
  const numeric = checkNumericAndCodeConservation(claimText, premiseText);
  if (!numeric.consistent) {
    notes.push(...numeric.mismatches);
  }

  // Check 3: Polarity, Negation, Exception & Antonym Conservation
  const polarity = checkPolarityConservation(claimText, premiseText);
  if (!polarity.consistent && polarity.polarityConflict) {
    notes.push(polarity.polarityConflict);
  }

  // Check 4: Deterministic Directional NLI Entailment
  const nli = scoreDirectionalEntailment(claimText, premiseText);

  let verdict: EntailmentLabel;
  let entailmentProbability = nli.entailmentProbability;
  let guardrailAction: GuardrailAction;

  if (!numeric.consistent || !polarity.consistent) {
    verdict = 'contradicted';
    entailmentProbability = Math.min(entailmentProbability, 0.12);
    guardrailAction = 'blocked';
  } else if (grounding.matchedCitations === 0) {
    verdict = 'neutral';
    entailmentProbability = 0.05;
    guardrailAction = 'blocked';
  } else if (!grounding.exactSubstringVerified) {
    verdict = nli.entailmentProbability >= minEntail ? 'partial' : 'neutral';
    entailmentProbability = Math.min(entailmentProbability, 0.58);
    guardrailAction = 'downgraded-to-verbatim';
  } else if (entailmentProbability >= minEntail && nli.lexicalCoverage >= 0.6) {
    verdict = 'entailed';
    guardrailAction = 'passed';
  } else if (entailmentProbability >= 0.45 && nli.lexicalCoverage >= 0.42) {
    verdict = 'partial';
    guardrailAction = 'downgraded-to-verbatim';
    notes.push(
      `Partial lexical support (${Math.round(nli.lexicalCoverage * 100)}%); downgraded to verbatim source quote.`,
    );
  } else {
    verdict = 'neutral';
    guardrailAction = 'downgraded-to-verbatim';
    notes.push('Insufficient premise entailment; downgraded to verbatim source quote.');
  }

  return {
    verdict,
    entailmentProbability: roundStable(entailmentProbability, 4),
    exactSubstringVerified: grounding.exactSubstringVerified,
    numericUnitConsistent: numeric.consistent,
    polarityConsistent: polarity.consistent,
    guardrailAction,
    checkDetails: {
      matchedCitations: grounding.matchedCitations,
      totalCitations: grounding.totalCitations,
      numericMismatches: numeric.mismatches,
      ...(polarity.polarityConflict && { polarityConflict: polarity.polarityConflict }),
      lexicalCoverage: nli.lexicalCoverage,
      phraseCoverage: nli.phraseCoverage,
      contrastConflicts: polarity.contrastConflicts,
    },
    notes,
  };
}

/**
 * Asynchronous version of `verifyClaimFaithfulness` that additionally invokes an
 * optional local ONNX `NliVerifier` cross-encoder (e.g. `nli-deberta-v3-xsmall`)
 * while preserving deterministic Checks 1-3 as non-overridable safety gates.
 */
export async function verifyClaimFaithfulnessAsync(
  claimText: string,
  citations: readonly Citation[],
  sourceOrLookup: DocumentGuide | readonly DocumentSource[] | SourceBlockLookup,
  options: FaithfulnessOptions = {},
): Promise<VerificationStamp> {
  const baseStamp = verifyClaimFaithfulness(claimText, citations, sourceOrLookup, options);
  if (!options.nliVerifier) return baseStamp;

  // Hard deterministic blocks (altered numbers, dropped negations, ungrounded citations) cannot be overridden
  if (
    !baseStamp.numericUnitConsistent ||
    !baseStamp.polarityConsistent ||
    baseStamp.checkDetails.matchedCitations === 0
  ) {
    return baseStamp;
  }

  const premiseText = dedupeCitations(citations)
    .map((c) => c.quote)
    .join(' ');
  const neural = await options.nliVerifier(premiseText, claimText);
  const minEntail = options.minEntailmentProbability ?? 0.65;

  if (neural.contradiction >= 0.55) {
    return {
      ...baseStamp,
      verdict: 'contradicted',
      entailmentProbability: roundStable(clamp(neural.entailment, 0.01, 0.2), 4),
      guardrailAction: 'blocked',
      notes: [
        ...baseStamp.notes,
        `Local NLI verifier flagged contradiction (p=${roundStable(neural.contradiction, 3)}).`,
      ],
    };
  }

  const blendedEntail = roundStable(
    clamp(0.65 * neural.entailment + 0.35 * baseStamp.entailmentProbability, 0.01, 0.99),
    4,
  );

  let verdict: EntailmentLabel;
  let guardrailAction: GuardrailAction;
  if (baseStamp.exactSubstringVerified && blendedEntail >= minEntail) {
    verdict = 'entailed';
    guardrailAction = 'passed';
  } else if (blendedEntail >= 0.45) {
    verdict = 'partial';
    guardrailAction = 'downgraded-to-verbatim';
  } else {
    verdict = 'neutral';
    guardrailAction = 'downgraded-to-verbatim';
  }

  return {
    ...baseStamp,
    verdict,
    entailmentProbability: blendedEntail,
    guardrailAction,
  };
}

// ---------------------------------------------------------------------------
// Guardrail Enforcement & Aggregate Faithfulness Accounting
// ---------------------------------------------------------------------------

/**
 * Enforce the Faithfulness Guardrail on a candidate claim:
 * - `passed` -> emits the claim as-is with its verification stamp.
 * - `downgraded-to-verbatim` -> replaces synthesized text with the verified
 *   verbatim source quote so zero ungrounded paraphrase reaches the user.
 * - `blocked` -> drops the claim and preserves the audit stamp.
 */
export function enforceFaithfulnessGuardrail(
  candidate: CandidateClaimInput,
  sourceOrLookup: DocumentGuide | readonly DocumentSource[] | SourceBlockLookup,
  options: FaithfulnessOptions = {},
): GuardrailDecision {
  const lookup: SourceBlockLookup =
    sourceOrLookup instanceof Map
      ? (sourceOrLookup as SourceBlockLookup)
      : buildSourceBlockLookup(sourceOrLookup as DocumentGuide | readonly DocumentSource[]);

  const uniqueCites = dedupeCitations(candidate.citations);
  const stamp = verifyClaimFaithfulness(candidate.text, uniqueCites, lookup, options);

  if (stamp.guardrailAction === 'blocked') {
    return { action: 'blocked', stamp };
  }

  // Keep only citations that actually grounded against source blocks
  const groundedCites = uniqueCites.filter((c) => {
    const blk = lookup.get(c.sourceId)?.get(c.blockId);
    if (!blk || blk.page !== c.page) return false;
    return blk.text.includes(c.quote) || normalizeWs(blk.text).includes(normalizeWs(c.quote));
  });

  if (groundedCites.length === 0) {
    return {
      action: 'blocked',
      stamp: {
        ...stamp,
        verdict: 'neutral',
        exactSubstringVerified: false,
        guardrailAction: 'blocked',
      },
    };
  }

  const resolvedStatus =
    candidate.assertionStatus ?? classifyAssertionText(groundedCites[0].quote).status;

  if (stamp.guardrailAction === 'downgraded-to-verbatim') {
    const verbatim = groundedCites[0].quote.trim();
    // Re-verify the verbatim fallback so emitted text is guaranteed exact-grounded
    const fallbackStamp: VerificationStamp = {
      ...verifyClaimFaithfulness(verbatim, groundedCites, lookup, options),
      guardrailAction: 'downgraded-to-verbatim',
      notes: [...stamp.notes, 'Replaced synthesized claim with exact verbatim source quote.'],
    };
    const claim: VerifiedClaim = {
      id: candidate.id,
      text: verbatim,
      verbatimQuotes: groundedCites.map((c) => c.quote),
      citations: groundedCites,
      assertionStatus: resolvedStatus,
      calibratedConfidence: roundStable(Math.min(candidate.calibratedConfidence, 0.78), 4),
      verification: fallbackStamp,
      ...(candidate.reasonCodes && { reasonCodes: candidate.reasonCodes }),
    };
    return { action: 'downgraded-to-verbatim', claim, stamp };
  }

  const claim: VerifiedClaim = {
    id: candidate.id,
    text: candidate.text.trim(),
    verbatimQuotes: groundedCites.map((c) => c.quote),
    citations: groundedCites,
    assertionStatus: resolvedStatus,
    calibratedConfidence: roundStable(candidate.calibratedConfidence, 4),
    verification: stamp,
    ...(candidate.reasonCodes && { reasonCodes: candidate.reasonCodes }),
  };

  return { action: 'passed', claim, stamp };
}

/**
 * Aggregate verification decisions into the top-level `FaithfulnessSummary`
 * audit ledger emitted inside `DocumentKeyFindings`.
 */
export function summarizeFaithfulness(decisions: readonly GuardrailDecision[]): FaithfulnessSummary {
  const totalClaimsEvaluated = decisions.length;
  if (totalClaimsEvaluated === 0) {
    return {
      totalClaimsEvaluated: 0,
      entailedCount: 0,
      partialCount: 0,
      downgradedToVerbatimCount: 0,
      blockedContradictedCount: 0,
      exactCitationRate: 1.0,
      meanEntailmentProbability: 1.0,
      zeroUngroundedClaims: true,
    };
  }

  let entailedCount = 0;
  let partialCount = 0;
  let downgradedToVerbatimCount = 0;
  let blockedContradictedCount = 0;
  let emittedCount = 0;
  let emittedExactGrounded = 0;
  let entailProbSum = 0;

  for (const dec of decisions) {
    if (dec.action === 'blocked') {
      blockedContradictedCount++;
      continue;
    }

    emittedCount++;
    if (dec.action === 'downgraded-to-verbatim') {
      downgradedToVerbatimCount++;
      if (dec.stamp.verdict === 'partial') partialCount++;
    } else if (dec.stamp.verdict === 'entailed') {
      entailedCount++;
    } else if (dec.stamp.verdict === 'partial') {
      partialCount++;
    }

    const finalStamp = dec.claim?.verification ?? dec.stamp;
    entailProbSum += finalStamp.entailmentProbability;
    if (finalStamp.exactSubstringVerified && (dec.claim?.citations.length ?? 0) > 0) {
      emittedExactGrounded++;
    }
  }

  const exactCitationRate =
    emittedCount > 0 ? roundStable(emittedExactGrounded / emittedCount, 4) : 1.0;
  const meanEntailmentProbability =
    emittedCount > 0 ? roundStable(entailProbSum / emittedCount, 4) : 1.0;

  return {
    totalClaimsEvaluated,
    entailedCount,
    partialCount,
    downgradedToVerbatimCount,
    blockedContradictedCount,
    exactCitationRate,
    meanEntailmentProbability,
    zeroUngroundedClaims: exactCitationRate === 1.0,
  };
}
