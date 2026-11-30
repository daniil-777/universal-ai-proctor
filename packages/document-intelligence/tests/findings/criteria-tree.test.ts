import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { Citation, ProcessEdge, ProcessStage } from '../../src/workflow/index.js';
import {
  buildCriteriaTreeFromClauses,
  buildStageCriteriaTree,
  collectCriteriaLeaves,
  evaluateCriteriaTree,
  evaluateQuantitativeConstraint,
  parseQuantitativeConstraints,
  type CriteriaGateNode,
  type CriteriaLeafNode,
} from '../../src/findings/index.ts';

const sampleCite = (quote: string, bbox: readonly number[] = [0.1, 0.2, 0.8, 0.25]): Citation => ({
  sourceId: 'sop-1',
  sourceName: 'SOP-42.pdf',
  page: 1,
  blockId: 'b1',
  line: 1,
  start: 0,
  end: quote.length,
  quote,
  method: 'native',
  bbox,
});

describe('Layer 5.2 — Deterministic Boolean Criteria Decision Tree & Kleene Evaluator', () => {
  it('parses and evaluates quantitative thresholds with automatic SI unit conversion', () => {
    const [temp] = parseQuantitativeConstraints('Temperature must not exceed 45 °C');
    assert.equal(temp.comparator, '<=');
    assert.equal(temp.canonicalUnit, '°C');
    assert.equal(evaluateQuantitativeConstraint(temp, 113, '°F').satisfied, true); // 113 °F === 45 °C
    assert.equal(evaluateQuantitativeConstraint(temp, 122, '°F').satisfied, false); // 122 °F === 50 °C

    const [dur] = parseQuantitativeConstraints('Hold for at least 2 min');
    assert.equal(dur.comparator, '>=');
    assert.equal(dur.canonicalUnit, 's');
    assert.equal(evaluateQuantitativeConstraint(dur, 120, 's').satisfied, true);
    assert.equal(evaluateQuantitativeConstraint(dur, 90, 's').satisfied, false);

    const [tol] = parseQuantitativeConstraints('Torque 2.0 ± 0.2 N·m');
    assert.equal(tol.comparator, 'between');
    assert.equal(evaluateQuantitativeConstraint(tol, 2.1, 'N·m').satisfied, true);
    assert.equal(evaluateQuantitativeConstraint(tol, 2.5, 'N·m').satisfied, false);

    // Physical dimension mismatch must fail safely
    const mismatch = evaluateQuantitativeConstraint(temp, 30, 'psi');
    assert.equal(mismatch.satisfied, false);
    assert.match(mismatch.reason, /dimension mismatch/iu);
  });

  it('evaluates AND, OR, NOT, THRESHOLD, and LEAF_CHECK deterministically with Kleene 3-valued logic and preserves leaf citations/bboxes', () => {
    const bboxA = [0.1, 0.1, 0.5, 0.15] as const;
    const bboxB = [0.1, 0.2, 0.5, 0.25] as const;
    const bboxC = [0.1, 0.3, 0.5, 0.35] as const;
    const bboxP = [0.1, 0.4, 0.5, 0.45] as const;

    const [tempConstraint] = parseQuantitativeConstraints('Temp <= 37 °C');

    const leafA: CriteriaLeafNode = {
      kind: 'leaf',
      nodeType: 'LEAF_CHECK',
      id: 'leaf-a',
      label: 'Sterile gloves donned',
      category: 'equipment-present',
      assertionStatus: 'PRESENT_MANDATORY',
      mandatory: true,
      verbatimQuote: 'Don sterile gloves.',
      citations: [sampleCite('Don sterile gloves.', bboxA)],
      bbox: bboxA,
      calibratedConfidence: 0.95,
    };
    const leafB: CriteriaLeafNode = {
      kind: 'leaf',
      nodeType: 'LEAF_CHECK',
      id: 'leaf-b',
      label: 'Barcode badge scanned',
      category: 'acceptance-criterion',
      assertionStatus: 'PRESENT',
      mandatory: false,
      verbatimQuote: 'Scan badge or enter PIN.',
      citations: [sampleCite('Scan badge or enter PIN.', bboxB)],
      bbox: bboxB,
      calibratedConfidence: 0.92,
    };
    const leafC: CriteriaLeafNode = {
      kind: 'leaf',
      nodeType: 'THRESHOLD',
      id: 'leaf-temp',
      label: 'Incubation temperature <= 37 °C',
      category: 'quantitative-threshold',
      assertionStatus: 'PRESENT_MANDATORY',
      mandatory: true,
      quantitative: tempConstraint,
      verbatimQuote: 'Temp <= 37 °C',
      citations: [sampleCite('Temp <= 37 °C', bboxC)],
      bbox: bboxC,
      calibratedConfidence: 0.94,
    };
    const leafProhib: CriteriaLeafNode = {
      kind: 'leaf',
      nodeType: 'LEAF_CHECK',
      id: 'leaf-prohib',
      label: 'Cannula reused',
      category: 'prohibition-absent',
      assertionStatus: 'NEGATED_PROHIBITED',
      mandatory: true,
      verbatimQuote: 'Do not reuse cannula.',
      citations: [sampleCite('Do not reuse cannula.', bboxP)],
      bbox: bboxP,
      calibratedConfidence: 0.96,
    };

    const tree: CriteriaGateNode = {
      kind: 'gate',
      nodeType: 'AND',
      id: 'root',
      operator: 'AND',
      label: 'Stage Root Gate',
      children: [
        {
          kind: 'gate',
          nodeType: 'OR',
          id: 'auth-or',
          operator: 'OR',
          label: 'Gloves OR Badge',
          children: [leafA, leafB],
        },
        leafC,
        {
          kind: 'gate',
          nodeType: 'NOT',
          id: 'not-prohib',
          operator: 'NOT',
          label: 'No Prohibition Violated',
          children: [leafProhib],
        },
      ],
    };

    // Case 1: All gates satisfied (OR satisfied via leaf-a alone even though leaf-b is unobserved!)
    const metRes = evaluateCriteriaTree(tree, {
      'leaf-a': true,
      'leaf-temp': { value: 36.5, unit: '°C' },
      'leaf-prohib': false,
    });
    assert.equal(metRes.satisfied, 'met');
    assert.equal(metRes.failedGates.length, 0);
    assert.equal(metRes.triggeredProhibitions.length, 0);
    const tempLeafEval = metRes.evaluatedLeaves.find((l) => l.leafId === 'leaf-temp');
    assert.ok(tempLeafEval);
    assert.deepEqual(tempLeafEval.bbox, bboxC);
    assert.equal(tempLeafEval.citations.length, 1);

    // Case 2: Missing mandatory threshold -> insufficient_info
    const insufRes = evaluateCriteriaTree(tree, {
      'leaf-a': true,
      'leaf-prohib': false,
    });
    assert.equal(insufRes.satisfied, 'insufficient_info');
    assert.ok(insufRes.missingEvidence.some((m) => m.leafId === 'leaf-temp' && m.bbox !== undefined));

    // Case 3: Threshold exceeded -> unmet
    const threshFail = evaluateCriteriaTree(tree, {
      'leaf-a': true,
      'leaf-temp': { value: 39.2, unit: '°C' },
      'leaf-prohib': false,
    });
    assert.equal(threshFail.satisfied, 'unmet');
    assert.ok(threshFail.failedGates.some((g) => g.nodeId === 'leaf-temp'));

    // Case 4: Prohibition violated (leaf-prohib: true under NOT gate) -> unmet + triggeredProhibitions with citation & bbox
    const prohibFail = evaluateCriteriaTree(tree, {
      'leaf-a': true,
      'leaf-temp': { value: 36.0, unit: '°C' },
      'leaf-prohib': true,
    });
    assert.equal(prohibFail.satisfied, 'unmet');
    assert.equal(prohibFail.triggeredProhibitions.length, 1);
    assert.equal(prohibFail.triggeredProhibitions[0].leafId, 'leaf-prohib');
    assert.deepEqual(prohibFail.triggeredProhibitions[0].bbox, bboxP);
    assert.equal(prohibFail.triggeredProhibitions[0].citations.length, 1);
  });

  it('enforces SEQUENCE_BEFORE ordering invariants and catches out-of-order and timestamp inversions', () => {
    const seqGate: CriteriaGateNode = {
      kind: 'gate',
      nodeType: 'SEQUENCE_BEFORE',
      id: 'seq-1',
      operator: 'SEQUENCE_BEFORE',
      label: 'Sterilize before Incision',
      children: [
        {
          kind: 'leaf',
          nodeType: 'LEAF_CHECK',
          id: 'step-sterilize',
          label: 'Sterilize field',
          category: 'prerequisite-stage',
          assertionStatus: 'PRESENT_MANDATORY',
          mandatory: true,
          verbatimQuote: 'Sterilize field first.',
          citations: [sampleCite('Sterilize field first.')],
          calibratedConfidence: 0.95,
        },
        {
          kind: 'leaf',
          nodeType: 'LEAF_CHECK',
          id: 'step-incision',
          label: 'Perform incision',
          category: 'acceptance-criterion',
          assertionStatus: 'PRESENT_MANDATORY',
          mandatory: true,
          verbatimQuote: 'Perform incision.',
          citations: [sampleCite('Perform incision.')],
          calibratedConfidence: 0.95,
        },
      ],
    };

    // Valid sequence order
    const ok = evaluateCriteriaTree(seqGate, {
      'step-sterilize': { met: true, orderIndex: 1 },
      'step-incision': { met: true, orderIndex: 2 },
    });
    assert.equal(ok.satisfied, 'met');

    // Only step 1 completed -> insufficient_info (in progress)
    const inProgress = evaluateCriteriaTree(seqGate, {
      'step-sterilize': { met: true, orderIndex: 1 },
    });
    assert.equal(inProgress.satisfied, 'insufficient_info');

    // Step 2 completed before Step 1 -> unmet (out-of-order execution)
    const outOfOrder = evaluateCriteriaTree(seqGate, {
      'step-incision': { met: true, orderIndex: 1 },
    });
    assert.equal(outOfOrder.satisfied, 'unmet');
    assert.ok(outOfOrder.failedGates.some((g) => g.nodeType === 'SEQUENCE_BEFORE'));

    // Both met, but inverted timestamps -> unmet
    const inverted = evaluateCriteriaTree(seqGate, {
      'step-sterilize': { met: true, orderIndex: 5 },
      'step-incision': { met: true, orderIndex: 2 },
    });
    assert.equal(inverted.satisfied, 'unmet');
    assert.match(inverted.failedGates[0].reason, /inversion/iu);
  });

  it('compiles a ProcessStage with OR anyOf prerequisites, conditions, thresholds, and NOT prohibitions', () => {
    const stage: ProcessStage = {
      id: 'st-2',
      title: 'Thermal Sterilization',
      row: {
        step: 'Step 2',
        objective: 'Sterilize surgical tray',
        instruments: 'Autoclave',
        actions: 'Heat chamber to >= 121 °C and hold for 15 min.',
        criteria: 'Temperature >= 121 °C and seal indicator turns green',
        duration: '15 min',
      },
      citations: [sampleCite('Heat chamber to >= 121 °C and hold for 15 min.')],
      evidence: {},
      conditions: ['unless tray is pre-sterilized'],
      prerequisites: ['Chamber door latched'],
      review: false,
      alternatives: {},
    };

    const edges: ProcessEdge[] = [
      {
        from: 'st-1a',
        to: 'st-2',
        kind: 'prerequisite',
        anyOf: 'prep-group',
        citations: [sampleCite('Complete manual wash or ultrasonic wash.')],
        review: false,
      },
      {
        from: 'st-1b',
        to: 'st-2',
        kind: 'prerequisite',
        anyOf: 'prep-group',
        citations: [sampleCite('Complete manual wash or ultrasonic wash.')],
        review: false,
      },
    ];

    const tree = buildStageCriteriaTree({
      stage,
      edges,
      stageTitlesById: new Map([
        ['st-1a', 'Manual Wash'],
        ['st-1b', 'Ultrasonic Wash'],
      ]),
      prohibitions: [
        {
          id: 'p-1',
          label: 'Do not open chamber under pressure',
          verbatimQuote: 'Do not open chamber under pressure.',
          citations: [sampleCite('Do not open chamber under pressure.')],
        },
      ],
    });

    assert.equal(tree.stageId, 'st-2');
    assert.equal(tree.hasQuantitativeThresholds, true);
    assert.equal(tree.hasProhibitionGuards, true);
    assert.ok(tree.leafCount >= 5);

    const leaves = collectCriteriaLeaves(tree.root);
    assert.ok(leaves.some((l) => l.id === 'st-2:prereq:st-1a'));
    assert.ok(leaves.some((l) => l.id === 'st-2:prereq:st-1b'));
    assert.ok(leaves.some((l) => l.category === 'prohibition-absent'));
  });

  it('compiles non-procedural policy clauses into an evaluable criteria tree', () => {
    const policyTree = buildCriteriaTreeFromClauses({
      id: 'policy-1',
      title: 'Cold Chain Policy',
      clauses: [
        {
          text: 'Store vaccine between 2 °C and 8 °C',
          citations: [sampleCite('Store vaccine between 2 °C and 8 °C')],
        },
        {
          text: 'Never freeze reconstituted vials',
          citations: [sampleCite('Never freeze reconstituted vials')],
        },
      ],
    });

    assert.equal(policyTree.hasQuantitativeThresholds, true);
    assert.equal(policyTree.hasProhibitionGuards, true);

    const leaves = collectCriteriaLeaves(policyTree.root);
    const tempLeaf = leaves.find((l) => l.quantitative !== undefined)!;
    const freezeLeaf = leaves.find((l) => l.category === 'prohibition-absent')!;

    const ok = evaluateCriteriaTree(policyTree.root, {
      [tempLeaf.id]: { value: 5, unit: '°C' },
      [freezeLeaf.id]: false,
    });
    assert.equal(ok.satisfied, 'met');

    const frozen = evaluateCriteriaTree(policyTree.root, {
      [tempLeaf.id]: { value: 5, unit: '°C' },
      [freezeLeaf.id]: true,
    });
    assert.equal(frozen.satisfied, 'unmet');
  });

  it('shields double-negation mandatory rules and strips checkbox glyphs cleanly while keeping verbatim quotes', () => {
    const tree = buildCriteriaTreeFromClauses({
      id: 'checklist-1',
      title: 'Pre-Op Mandatory Checklist',
      clauses: [
        {
          id: 'c-dbl-neg',
          text: 'Never skip surgical timeout before incision.',
          citations: [sampleCite('Never skip surgical timeout before incision.')],
        },
        {
          id: 'c-checkbox',
          text: '[x] Informed consent signed by patient.',
          citations: [sampleCite('[x] Informed consent signed by patient.')],
        },
        {
          id: 'c-prohib',
          text: 'Contraindicated if patient has known latex allergy.',
          citations: [sampleCite('Contraindicated if patient has known latex allergy.')],
        },
      ],
    });

    const leaves = collectCriteriaLeaves(tree.root);
    const dblNegLeaf = leaves.find((l) => l.id === 'c-dbl-neg')!;
    const cbLeaf = leaves.find((l) => l.id === 'c-checkbox')!;
    const prohibLeaf = leaves.find((l) => l.id === 'c-prohib')!;

    // "Never skip" is a double-negation mandatory PRESENT obligation, NOT a prohibition!
    assert.equal(dblNegLeaf.assertionStatus, 'PRESENT');
    assert.notEqual(dblNegLeaf.category, 'prohibition-absent');

    // Checkbox label is cleaned while verbatimQuote stays exact
    assert.equal(cbLeaf.label, 'Informed consent signed by patient');
    assert.equal(cbLeaf.verbatimQuote, '[x] Informed consent signed by patient.');

    // Contraindication stays wrapped in NOT gate
    assert.equal(prohibLeaf.category, 'prohibition-absent');
    assert.equal(
      evaluateCriteriaTree(tree.root, {
        'c-dbl-neg': true,
        'c-checkbox': true,
        'c-prohib': false,
      }).satisfied,
      'met',
    );
    assert.equal(
      evaluateCriteriaTree(tree.root, {
        'c-dbl-neg': true,
        'c-checkbox': true,
        'c-prohib': true,
      }).satisfied,
      'unmet',
    );
  });

  it('evaluates multi-prohibition NOT(OR(...)) gates strictly under Kleene 3-valued logic', () => {
    const tree = buildCriteriaTreeFromClauses({
      id: 'safety-multi',
      title: 'Multi-Prohibition Gate',
      clauses: [
        {
          id: 'req-1',
          text: 'Confirm sterile barrier intact',
          citations: [sampleCite('Confirm sterile barrier intact')],
        },
        {
          id: 'ban-1',
          text: 'Do not reuse single-use trocar',
          citations: [sampleCite('Do not reuse single-use trocar')],
        },
        {
          id: 'ban-2',
          text: 'Never open pressurized chamber lid',
          citations: [sampleCite('Never open pressurized chamber lid')],
        },
      ],
    });

    // Triggering EITHER prohibition immediately fails the NOT gate even if the other is unobserved
    const anyViolated = evaluateCriteriaTree(tree.root, {
      'req-1': true,
      'ban-1': true,
    });
    assert.equal(anyViolated.satisfied, 'unmet');
    assert.equal(anyViolated.triggeredProhibitions.length, 1);
    assert.equal(anyViolated.triggeredProhibitions[0].leafId, 'ban-1');

    // One prohibition cleared (false), second unobserved -> insufficient_info
    const partialClear = evaluateCriteriaTree(tree.root, {
      'req-1': true,
      'ban-1': false,
    });
    assert.equal(partialClear.satisfied, 'insufficient_info');

    // All requirements met and all prohibitions confirmed absent -> met
    const allClear = evaluateCriteriaTree(tree.root, {
      'req-1': true,
      'ban-1': false,
      'ban-2': false,
    });
    assert.equal(allClear.satisfied, 'met');
  });
});
