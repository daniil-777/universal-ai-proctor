import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { DocumentSource } from '../../src/collection.ts';
import {
  buildExactCitation,
  enforceFaithfulnessGuardrail,
  summarizeFaithfulness,
  verifyClaimFaithfulness,
  verifyClaimFaithfulnessAsync,
  type NliVerifier,
} from '../../src/findings/index.ts';

const sources: DocumentSource[] = [
  {
    id: 'doc-1',
    name: 'SafetySOP.pdf',
    bytes: 2048,
    pages: 1,
    warnings: [],
    blocks: [
      {
        id: 'b1',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Do not exceed 37°C during sample incubation under protocol SOP-42.',
        bbox: [0.1, 0.1, 0.9, 0.15],
      },
      {
        id: 'b2',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Hold chamber pressure at <= 5 bar for 2 minutes after sealing.',
        bbox: [0.1, 0.2, 0.9, 0.25],
      },
      {
        id: 'b3',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Turn the inlet valve clockwise to open fluid flow unless alarm is active.',
        bbox: [0.1, 0.3, 0.9, 0.35],
      },
    ],
  },
];

describe('Layer 5.3 — 4-Check Faithfulness & NLI Entailment Guardrail', () => {
  it('passes an entailed, exact-cited claim preserving numbers, units, codes, and polarity', () => {
    const cite = buildExactCitation(sources[0], sources[0].blocks[0]);
    const stamp = verifyClaimFaithfulness(
      'Do not exceed 37°C during sample incubation under SOP-42.',
      [cite],
      sources,
    );

    assert.equal(stamp.exactSubstringVerified, true);
    assert.equal(stamp.numericUnitConsistent, true);
    assert.equal(stamp.polarityConsistent, true);
    assert.equal(stamp.verdict, 'entailed');
    assert.equal(stamp.guardrailAction, 'passed');
    assert.ok(stamp.entailmentProbability >= 0.65);
  });

  it('allows mathematically equivalent SI unit conversions (2 minutes -> 120 s)', () => {
    const cite = buildExactCitation(sources[0], sources[0].blocks[1]);
    const stamp = verifyClaimFaithfulness(
      'Hold chamber pressure at <= 5 bar for 120 s after sealing.',
      [cite],
      sources,
    );

    assert.equal(stamp.exactSubstringVerified, true);
    assert.equal(stamp.numericUnitConsistent, true);
    assert.equal(stamp.polarityConsistent, true);
    assert.equal(stamp.guardrailAction, 'passed');
  });

  it('catches and blocks hallucinated numbers and altered codes', () => {
    const cite = buildExactCitation(sources[0], sources[0].blocks[0]);

    // Altered temperature: 37°C -> 45°C
    const badTemp = verifyClaimFaithfulness(
      'Do not exceed 45°C during sample incubation under protocol SOP-42.',
      [cite],
      sources,
    );
    assert.equal(badTemp.numericUnitConsistent, false);
    assert.equal(badTemp.verdict, 'contradicted');
    assert.equal(badTemp.guardrailAction, 'blocked');

    // Altered code: SOP-42 -> SOP-99
    const badCode = verifyClaimFaithfulness(
      'Do not exceed 37°C during sample incubation under protocol SOP-99.',
      [cite],
      sources,
    );
    assert.equal(badCode.numericUnitConsistent, false);
    assert.equal(badCode.verdict, 'contradicted');
    assert.equal(badCode.guardrailAction, 'blocked');

    // Inverted comparator: <= 5 bar -> >= 5 bar
    const cite2 = buildExactCitation(sources[0], sources[0].blocks[1]);
    const badComp = verifyClaimFaithfulness(
      'Hold chamber pressure at >= 5 bar for 2 minutes after sealing.',
      [cite2],
      sources,
    );
    assert.equal(badComp.numericUnitConsistent, false);
    assert.equal(badComp.verdict, 'contradicted');
    assert.equal(badComp.guardrailAction, 'blocked');
  });

  it('catches and blocks flipped negations ("do not exceed 37°C" -> "exceed 37°C"), dropped exceptions, and directional antonyms', () => {
    const cite1 = buildExactCitation(sources[0], sources[0].blocks[0]);
    const flippedNeg = verifyClaimFaithfulness(
      'Exceed 37°C during sample incubation under protocol SOP-42.',
      [cite1],
      sources,
    );
    assert.equal(flippedNeg.polarityConsistent, false);
    assert.equal(flippedNeg.verdict, 'contradicted');
    assert.equal(flippedNeg.guardrailAction, 'blocked');

    // Dropped "unless" exception guard
    const cite3 = buildExactCitation(sources[0], sources[0].blocks[2]);
    const droppedUnless = verifyClaimFaithfulness(
      'Turn the inlet valve clockwise to open fluid flow.',
      [cite3],
      sources,
    );
    assert.equal(droppedUnless.polarityConsistent, false);
    assert.equal(droppedUnless.guardrailAction, 'blocked');

    // Directional antonym inversion ("clockwise/open" -> "counterclockwise/close")
    const flippedDir = verifyClaimFaithfulness(
      'Turn the inlet valve counterclockwise to close fluid flow unless alarm is active.',
      [cite3],
      sources,
    );
    assert.equal(flippedDir.polarityConsistent, false);
    assert.equal(flippedDir.guardrailAction, 'blocked');
  });

  it('blocks fabricated non-substring quotes and wrong source offsets', () => {
    const fabricatedCite = {
      sourceId: 'doc-1',
      sourceName: 'SafetySOP.pdf',
      page: 1,
      blockId: 'b1',
      line: 1,
      start: 0,
      end: 35,
      quote: 'Completely fabricated text not in document.',
      method: 'native',
    };

    const stamp = verifyClaimFaithfulness(
      'Completely fabricated text not in document.',
      [fabricatedCite],
      sources,
    );
    assert.equal(stamp.exactSubstringVerified, false);
    assert.equal(stamp.checkDetails.matchedCitations, 0);
    assert.equal(stamp.guardrailAction, 'blocked');
  });

  it('downgrades neutral/unsupported paraphrases to exact verbatim source quotes and aggregates audit metrics', () => {
    const cite = buildExactCitation(sources[0], sources[0].blocks[1]);
    const downgraded = enforceFaithfulnessGuardrail(
      {
        id: 'c-neutral',
        text: 'Quarterly financial budget reconciliation requires controller approval.',
        citations: [cite],
        calibratedConfidence: 0.9,
      },
      sources,
    );

    assert.equal(downgraded.action, 'downgraded-to-verbatim');
    assert.ok(downgraded.claim);
    assert.equal(downgraded.claim.text, cite.quote);
    assert.equal(downgraded.claim.verification.exactSubstringVerified, true);

    const passed = enforceFaithfulnessGuardrail(
      {
        id: 'c-pass',
        text: sources[0].blocks[0].text,
        citations: [buildExactCitation(sources[0], sources[0].blocks[0])],
        calibratedConfidence: 0.94,
      },
      sources,
    );
    const blocked = enforceFaithfulnessGuardrail(
      {
        id: 'c-block',
        text: 'Exceed 37°C during sample incubation.',
        citations: [buildExactCitation(sources[0], sources[0].blocks[0])],
        calibratedConfidence: 0.9,
      },
      sources,
    );

    const summary = summarizeFaithfulness([passed, downgraded, blocked]);
    assert.equal(summary.totalClaimsEvaluated, 3);
    assert.equal(summary.entailedCount, 1);
    assert.equal(summary.downgradedToVerbatimCount, 1);
    assert.equal(summary.blockedContradictedCount, 1);
    assert.equal(summary.exactCitationRate, 1.0);
    assert.equal(summary.zeroUngroundedClaims, true);
  });

  it('invokes optional async NliVerifier hook while keeping deterministic safety gates non-overridable', async () => {
    const cite = buildExactCitation(sources[0], sources[0].blocks[0]);

    const alwaysContradict: NliVerifier = async () => ({
      entailment: 0.05,
      neutral: 0.1,
      contradiction: 0.85,
    });
    const neuralBlocked = await verifyClaimFaithfulnessAsync(
      sources[0].blocks[0].text,
      [cite],
      sources,
      { nliVerifier: alwaysContradict },
    );
    assert.equal(neuralBlocked.verdict, 'contradicted');
    assert.equal(neuralBlocked.guardrailAction, 'blocked');

    // Even if neural NLI claims 0.99 entailment, a flipped negation stays deterministically blocked
    const alwaysEntail: NliVerifier = async () => ({
      entailment: 0.99,
      neutral: 0.01,
      contradiction: 0.0,
    });
    const stillBlocked = await verifyClaimFaithfulnessAsync(
      'Exceed 37°C during sample incubation.',
      [cite],
      sources,
      { nliVerifier: alwaysEntail },
    );
    assert.equal(stillBlocked.verdict, 'contradicted');
    assert.equal(stillBlocked.guardrailAction, 'blocked');
  });

  it('catches injected false prohibitions, page-mismatched citations, and preserves equivalent tolerance-to-range bounds', () => {
    const cite2 = buildExactCitation(sources[0], sources[0].blocks[1]);

    // Injected false prohibition on an affirmative instruction -> blocked
    const injectedNeg = verifyClaimFaithfulness(
      'Do not hold chamber pressure at <= 5 bar for 2 minutes after sealing.',
      [cite2],
      sources,
    );
    assert.equal(injectedNeg.polarityConsistent, false);
    assert.equal(injectedNeg.verdict, 'contradicted');
    assert.equal(injectedNeg.guardrailAction, 'blocked');

    // Wrong page number on otherwise verbatim quote -> fails Check 1
    const wrongPageCite = { ...cite2, page: 2 };
    const wrongPageStamp = verifyClaimFaithfulness(cite2.quote, [wrongPageCite], sources);
    assert.equal(wrongPageStamp.exactSubstringVerified, false);
    assert.equal(wrongPageStamp.checkDetails.matchedCitations, 0);
    assert.equal(wrongPageStamp.guardrailAction, 'blocked');

    // Mixed valid + ungrounded citation -> guardrail downgrades and strips ungrounded citation
    const mixed = enforceFaithfulnessGuardrail(
      {
        id: 'c-mixed',
        text: cite2.quote,
        citations: [cite2, wrongPageCite],
        calibratedConfidence: 0.91,
      },
      sources,
    );
    assert.equal(mixed.action, 'downgraded-to-verbatim');
    assert.ok(mixed.claim);
    assert.equal(mixed.claim.citations.length, 1);
    assert.equal(mixed.claim.citations[0].page, 1);
    assert.equal(mixed.claim.verification.exactSubstringVerified, true);

    // Tolerance-to-range conservation (2.0 ± 0.2 N·m === between 1.8 and 2.2 N·m)
    const tolSources: DocumentSource[] = [
      {
        id: 'tol-doc',
        name: 'TorqueSpec.pdf',
        bytes: 512,
        pages: 1,
        warnings: [],
        blocks: [
          {
            id: 'tb1',
            page: 1,
            kind: 'text',
            method: 'native',
            text: 'Tighten titanium fastener to torque 2.0 ± 0.2 N·m before locking.',
          },
        ],
      },
    ];
    const tolCite = buildExactCitation(tolSources[0], tolSources[0].blocks[0]);
    const tolStamp = verifyClaimFaithfulness(
      'Tighten titanium fastener to torque between 1.8 and 2.2 N·m before locking.',
      [tolCite],
      tolSources,
    );
    assert.equal(tolStamp.numericUnitConsistent, true);
    assert.equal(tolStamp.polarityConsistent, true);
    assert.equal(tolStamp.guardrailAction, 'passed');
  });
});
