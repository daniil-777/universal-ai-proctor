import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeterogeneousEntityGraph,
  canonicalizeQuantity,
  normalizeEntity,
} from '../../src/ml/index.ts';

test('normalizeEntity folds plurals/hyphens/NFKC while strictly preserving distinct alphanumeric codes', () => {
  const a = normalizeEntity('torque-wrenches', 'OBJECT_TOOL');
  const b = normalizeEntity('The Torque Wrench', 'OBJECT_TOOL');
  assert.equal(a.canonical, b.canonical);
  assert.equal(a.key, b.key);

  // NFKC normalization (fullwidth characters)
  const fullwidth = normalizeEntity('\uFF2C\uFF2F\uFF34-2026A', 'CODE_ID');
  assert.equal(fullwidth.preservedCodes[0], 'LOT-2026A');

  // Distinct alphanumeric codes/lot/model numbers MUST NEVER merge
  const lotA = normalizeEntity('LOT-2026A', 'CODE_ID');
  const lotB = normalizeEntity('LOT-2026B', 'CODE_ID');
  assert.notEqual(lotA.key, lotB.key);

  const sop104 = normalizeEntity('SOP-104', 'CODE_ID');
  const sop105 = normalizeEntity('SOP-105', 'CODE_ID');
  assert.notEqual(sop104.key, sop105.key);

  const m6 = normalizeEntity('M6 bolt', 'OBJECT_TOOL');
  const m8 = normalizeEntity('M8 bolt', 'OBJECT_TOOL');
  assert.notEqual(m6.key, m8.key);
});

test('canonicalizeQuantity converts all 9 SI unit dimensions accurately', () => {
  // Time -> s
  assert.equal(canonicalizeQuantity('2 min')?.siUnit, 's');
  assert.equal(canonicalizeQuantity('2 min')?.siValue, 120);
  assert.equal(canonicalizeQuantity('90 s')?.siValue, 90);
  assert.equal(canonicalizeQuantity('0.5 h')?.siValue, 1800);

  // Length -> m
  assert.equal(canonicalizeQuantity('50 cm')?.siUnit, 'm');
  assert.ok(Math.abs((canonicalizeQuantity('50 cm')?.siValue ?? 0) - 0.5) < 1e-6);
  assert.ok(Math.abs((canonicalizeQuantity('250 mm')?.siValue ?? 0) - 0.25) < 1e-6);

  // Mass -> g
  assert.equal(canonicalizeQuantity('2.5 kg')?.siUnit, 'g');
  assert.equal(canonicalizeQuantity('2.5 kg')?.siValue, 2500);
  assert.ok(Math.abs((canonicalizeQuantity('500 mg')?.siValue ?? 0) - 0.5) < 1e-6);

  // Volume -> mL
  assert.equal(canonicalizeQuantity('1.2 L')?.siUnit, 'mL');
  assert.equal(canonicalizeQuantity('1.2 L')?.siValue, 1200);

  // Temperature -> °C
  assert.equal(canonicalizeQuantity('212 °F')?.siUnit, '°C');
  assert.ok(Math.abs((canonicalizeQuantity('212 °F')?.siValue ?? 0) - 100) < 1e-4);
  assert.ok(Math.abs((canonicalizeQuantity('373.15 K')?.siValue ?? 0) - 100) < 1e-4);

  // Pressure -> kPa
  assert.equal(canonicalizeQuantity('2 bar')?.siUnit, 'kPa');
  assert.equal(canonicalizeQuantity('2 bar')?.siValue, 200);

  // Torque -> Nm
  assert.equal(canonicalizeQuantity('50 Ncm')?.siUnit, 'Nm');
  assert.ok(Math.abs((canonicalizeQuantity('50 Ncm')?.siValue ?? 0) - 0.5) < 1e-6);
  assert.equal(canonicalizeQuantity('25 N·m')?.siValue, 25);

  // Speed -> rpm
  assert.equal(canonicalizeQuantity('2 rps')?.siUnit, 'rpm');
  assert.equal(canonicalizeQuantity('2 rps')?.siValue, 120);

  // Percentage -> %
  assert.equal(canonicalizeQuantity('95%')?.siUnit, '%');
  assert.equal(canonicalizeQuantity('95%')?.siValue, 95);

  // Range & tolerance intervals
  const tol = canonicalizeQuantity('15 ± 2 min');
  assert.equal(tol?.siUnit, 's');
  assert.equal(tol?.minSiValue, 780);
  assert.equal(tol?.maxSiValue, 1020);
});

test('detects cross-document SI quantitative contradictions (2 min vs 90 s, 121 °C vs 134 °C) without false alarms on equivalent units', () => {
  const docA = {
    id: 'sop-a',
    name: 'SOP-Main.pdf',
    blocks: [
      {
        id: 'a1',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Sterilize the optical probe at 121 °C for 2 min.',
      },
      {
        id: 'a2',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Tighten the torque wrench on the flange to 20 Nm.',
      },
      {
        id: 'a3',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Flush the reservoir with 1 L of sterile saline.',
      },
    ],
  };

  const docB = {
    id: 'sop-b',
    name: 'QuickCard-Rev2.pdf',
    blocks: [
      {
        id: 'b1',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Sterilize the optical probe at 134 °C for 90 s.',
      },
      {
        id: 'b2',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Tighten the torque wrench on the flange to 20 N·m.',
      },
      {
        id: 'b3',
        page: 1,
        kind: 'text',
        method: 'native',
        text: 'Flush the reservoir with 1000 mL of sterile saline.',
      },
    ],
  };

  const graph = buildHeterogeneousEntityGraph([docA, docB]);
  const quantConflicts = graph.contradictions.filter((c) => c.kind === 'quantitative');

  assert.ok(
    quantConflicts.some((c) => c.dimension === 'time' && Math.abs((c.deltaSi ?? 0) - 30) < 1e-6),
    `Expected time contradiction (2 min vs 90 s => delta 30 s), got: ${JSON.stringify(quantConflicts)}`,
  );
  assert.ok(
    quantConflicts.some((c) => c.dimension === 'temperature' && Math.abs((c.deltaSi ?? 0) - 13) < 1e-6),
    `Expected temperature contradiction (121 °C vs 134 °C => delta 13 °C), got: ${JSON.stringify(quantConflicts)}`,
  );
  // Equivalent quantities across units MUST NOT conflict (20 Nm == 20 N·m, 1 L == 1000 mL)
  assert.ok(
    !quantConflicts.some((c) => c.dimension === 'torque'),
    'Equivalent torque 20 Nm vs 20 N·m must not conflict',
  );
  assert.ok(
    !quantConflicts.some((c) => c.dimension === 'volume'),
    'Equivalent volume 1 L vs 1000 mL must not conflict',
  );
  assert.ok(graph.edges.some((e) => e.kind === 'CONTRADICTS'));
});

test('detects cross-document polarity contradictions (PRESENT_MANDATORY vs NEGATED_PROHIBITED) while allowing distinct actions on same tool', () => {
  const docAllow = {
    id: 'doc-allow',
    name: 'Field-Guide.pdf',
    blocks: [
      { id: 'b1', page: 1, kind: 'text', method: 'native', text: 'Reuse the disposable catheter after rinsing.' },
      { id: 'b2', page: 1, kind: 'text', method: 'native', text: 'Inspect the optical probe before assembly.' },
    ],
  };
  const docForbid = {
    id: 'doc-forbid',
    name: 'Safety-Bulletin.pdf',
    blocks: [
      { id: 'b1', page: 1, kind: 'text', method: 'native', text: 'Do not reuse the disposable catheter.' },
      { id: 'b2', page: 1, kind: 'text', method: 'native', text: 'Do not drop the optical probe.' },
    ],
  };

  const graph = buildHeterogeneousEntityGraph([docAllow, docForbid]);
  const polarityConflicts = graph.contradictions.filter((c) => c.kind === 'polarity');

  assert.equal(polarityConflicts.length, 1, `expected exactly 1 polarity conflict, got ${JSON.stringify(polarityConflicts)}`);
  assert.ok(polarityConflicts[0].message.toLowerCase().includes('catheter'));
  assert.equal(polarityConflicts[0].severity, 'critical');
});

test('Personalized PageRank is deterministic, sums to 1, and ranks hub entities above isolated leaves; Jaccard matrix reflects overlap', () => {
  const sources = [
    {
      id: 'd1',
      name: 'Doc1.pdf',
      blocks: [
        { id: 'b1', page: 1, kind: 'text', method: 'native', text: 'The scrub nurse sterilizes the optical probe using the autoclave.' },
        { id: 'b2', page: 1, kind: 'text', method: 'native', text: 'Inspect the optical probe and log results.' },
      ],
    },
    {
      id: 'd2',
      name: 'Doc2.pdf',
      blocks: [
        { id: 'b1', page: 1, kind: 'text', method: 'native', text: 'The scrub nurse inspects the optical probe before sealing the autoclave.' },
      ],
    },
    {
      id: 'd3',
      name: 'Doc3.pdf',
      blocks: [
        { id: 'b1', page: 1, kind: 'text', method: 'native', text: 'Place the optical probe inside the shipping carton and verify the barcode label.' },
      ],
    },
    {
      id: 'd4',
      name: 'Doc4.pdf',
      blocks: [
        { id: 'b1', page: 1, kind: 'text', method: 'native', text: 'Store the archive folder in the locker.' },
      ],
    },
  ];

  const g1 = buildHeterogeneousEntityGraph(sources);
  const g2 = buildHeterogeneousEntityGraph(sources);

  // Deterministic PageRank & exact normalization to 1.0
  assert.deepEqual(
    g1.nodes.map((n) => [n.id, n.pageRank]),
    g2.nodes.map((n) => [n.id, n.pageRank]),
  );
  const sumRank = g1.nodes.reduce((acc, n) => acc + n.pageRank, 0);
  assert.ok(Math.abs(sumRank - 1.0) < 1e-5, `PageRank sum should be 1.0, got ${sumRank}`);

  // Ranked entities are sorted descending
  for (let i = 1; i < g1.rankedEntities.length; i++) {
    assert.ok(g1.rankedEntities[i - 1].pageRank >= g1.rankedEntities[i].pageRank);
  }

  // Hub entity ("optical probe" shared across d1, d2, d3) outranks single-doc leaf ("carton" only in d3)
  const probe = g1.rankedEntities.find((n) => n.label.toLowerCase().includes('optical probe'));
  const carton = g1.rankedEntities.find((n) => n.label.toLowerCase().includes('carton'));
  assert.ok(probe && carton, 'expected both optical probe and carton entity nodes');
  assert.ok(probe.pageRank > carton.pageRank, `expected hub optical probe (${probe.pageRank}) > isolated carton (${carton.pageRank})`);

  // Jaccard overlap: (d1, d2) > (d1, d4)
  const ov12 = g1.documentOverlap.find((o) => o.sourceA === 'd1' && o.sourceB === 'd2');
  const ov14 = g1.documentOverlap.find((o) => o.sourceA === 'd1' && o.sourceB === 'd4');
  assert.ok(ov12 && ov14);
  assert.ok(ov12.jaccard > ov14.jaccard);
});
