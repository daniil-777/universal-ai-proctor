import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAssertion, splitContrastiveClauses } from '../../src/ml/index.ts';

test('classifies affirmative, pre-negation, and passive post-negation accurately', () => {
  const present = classifyAssertion('Sterilize the optical probe at 121 °C for 15 min.');
  assert.equal(present.status, 'PRESENT_MANDATORY');

  const preNegCases = [
    'Do not reuse the single-use cannula.',
    'Never exceed 45 °C during drying.',
    'The operator must not open the pressure valve while pressurized.',
    'Avoid direct contact with isopropyl alcohol fumes.',
    'Submerging the electronic module is contraindicated.',
  ];
  for (const sentence of preNegCases) {
    const res = classifyAssertion(sentence);
    assert.equal(res.status, 'NEGATED_PROHIBITED', `Expected NEGATED_PROHIBITED for: "${sentence}"`);
    assert.ok(res.trigger);
  }

  const postNegCases = [
    'Direct heating of the gasket is prohibited.',
    'Ethanol sterilization is contraindicated.',
    'Single-use cartridges must not be reused.',
    'Residual moisture is absent.',
    'Calibration certificate: N/A',
  ];
  for (const sentence of postNegCases) {
    const res = classifyAssertion(sentence);
    assert.equal(
      res.status,
      'NEGATED_PROHIBITED',
      `Expected post-trigger NEGATED_PROHIBITED for: "${sentence}"`,
    );
    assert.equal(res.triggerDirection, 'post');
  }

  // Ensure "No. 42" ("Number") never causes a false negation
  const lotNum = classifyAssertion('Verify Lot No. 42 before sealing the carton.');
  assert.equal(lotNum.status, 'PRESENT_MANDATORY');
});

test('pseudo-negation immunity and double-negation resolution prevent false prohibitions', () => {
  const pseudoCases = [
    'Complete sterilization no later than 5 min after rinsing.',
    'Not only verify the seal, but also record the batch ID.',
    'Hold pressure for not less than 30 seconds.',
    'Apply no more than 25 Nm of torque to the flange.',
    'Do not hesitate to contact the QA supervisor immediately.',
    'Never fail to verify the green LED indicator before starting.',
    'Inspect the gasket without fail prior to assembly.',
  ];
  for (const sentence of pseudoCases) {
    const res = classifyAssertion(sentence);
    assert.equal(
      res.status,
      'PRESENT_MANDATORY',
      `Pseudo-negation leaked NEGATED_PROHIBITED for: "${sentence}"`,
    );
    assert.ok(
      res.pseudoNegations.length > 0 || res.doubleNegationResolved,
      `Expected pseudo/double negation shield marker for: "${sentence}"`,
    );
  }

  const doubleNeg = classifyAssertion('Do not omit torque calibration before operating the rig.');
  assert.equal(doubleNeg.status, 'PRESENT_MANDATORY');
  assert.equal(doubleNeg.doubleNegationResolved, true);
});

test('contrastive split isolates NEGATED_PROHIBITED and PRESENT_MANDATORY clauses cleanly', () => {
  const sentence = 'Do not apply heat directly; instead allow air drying for 10 min';
  const segments = splitContrastiveClauses(sentence);
  assert.equal(segments.length, 2);
  assert.ok(segments[0].text.includes('apply heat directly'));
  assert.ok(segments[1].text.includes('air drying'));
  assert.equal(segments[1].contrastMarker, 'instead');

  const full = classifyAssertion(sentence);
  assert.equal(full.clauses.length, 2);
  assert.equal(full.clauses[0].status, 'NEGATED_PROHIBITED');
  assert.equal(full.clauses[1].status, 'PRESENT_MANDATORY');

  // Targeted span scoping inside the same contrastive sentence
  const heatStatus = classifyAssertion(sentence, 'apply heat directly');
  const airDryStatus = classifyAssertion(sentence, 'allow air drying');
  assert.equal(heatStatus.status, 'NEGATED_PROHIBITED');
  assert.equal(airDryStatus.status, 'PRESENT_MANDATORY');

  // Comma + "but" contrastive split
  const butSentence = 'Do not submerge the sensor, but wipe it with a damp lint-free cloth.';
  const butFull = classifyAssertion(butSentence);
  assert.equal(butFull.clauses.length, 2);
  assert.equal(butFull.clauses[0].status, 'NEGATED_PROHIBITED');
  assert.equal(butFull.clauses[1].status, 'PRESENT_MANDATORY');
});

test('handles conditional, conditional-prohibition, historical, and multilingual DE/FR/IT/ES cues', () => {
  // Conditional
  assert.equal(
    classifyAssertion('If pressure exceeds 5 bar, vent the manifold immediately.').status,
    'CONDITIONAL_POSSIBLE',
  );
  assert.equal(
    classifyAssertion('Optional pre-rinse may be performed if contamination is suspected.').status,
    'CONDITIONAL_POSSIBLE',
  );

  // Conditional + prohibition target disambiguation
  const condProhib = 'If temperature exceeds 45 °C, do not open the chamber.';
  assert.equal(
    classifyAssertion(condProhib, 'temperature exceeds 45 °C').status,
    'CONDITIONAL_POSSIBLE',
  );
  assert.equal(classifyAssertion(condProhib, 'open the chamber').status, 'NEGATED_PROHIBITED');

  // Historical context
  const histCases = [
    'Previously, manual titration was performed at station 2.',
    'In v1.0, mercury thermometers were used for verification.',
    'Legacy checklist REV-A is deprecated and is no longer used.',
  ];
  for (const sentence of histCases) {
    assert.equal(
      classifyAssertion(sentence).status,
      'HISTORICAL_CONTEXT',
      `Expected HISTORICAL_CONTEXT: ${sentence}`,
    );
  }

  // Multilingual DE / FR / IT / ES coverage
  assert.equal(
    classifyAssertion('Der Sensor darf nicht wiederverwendet werden.').status,
    'NEGATED_PROHIBITED',
  );
  assert.equal(
    classifyAssertion('Falls die Dichtung beschädigt ist, sofort stoppen.').status,
    'CONDITIONAL_POSSIBLE',
  );
  assert.equal(
    classifyAssertion('Ne pas réutiliser la sonde jetable.').status,
    'NEGATED_PROHIBITED',
  );
  assert.equal(
    classifyAssertion('La réutilisation est strictement interdite.').status,
    'NEGATED_PROHIBITED',
  );
  assert.equal(
    classifyAssertion('Non riutilizzare il catetere monouso.').status,
    'NEGATED_PROHIBITED',
  );
  assert.equal(
    classifyAssertion('No se debe aplicar calor directo al sello.').status,
    'NEGATED_PROHIBITED',
  );
  assert.equal(
    classifyAssertion('Está prohibido abrir la válvula bajo presión.').status,
    'NEGATED_PROHIBITED',
  );
});
