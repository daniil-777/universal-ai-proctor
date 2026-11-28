import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProcessGraph } from '../../src/workflow/index.js';

function guide(rows) {
  const blocks = rows.map(([text, y, page = 1, x = 0.04], i) => ({
    id: 'b' + i,
    page,
    text,
    kind: 'text',
    method: 'ocr',
    confidence: 0.94,
    bbox: [x, y, Math.min(0.98, x + 0.8), y + 0.06],
  }));
  return { blocks, graph: buildProcessGraph([{ id: 'paper', name: 'notes.jpg', pages: 2, blocks }]) };
}
test('a wrapped imperative keeps complete instructions and all original physical citations', () => {
  const { blocks, graph } = guide([
    ['Determine the size', 0.1],
    ['Set up the tray to', 0.29],
    ['take the next sample', 0.36],
    ['Seal the carton', 0.56],
  ]);
  assert.deepEqual(
    graph.stages.map((s) => s.title),
    ['Determine the size', 'Set up the tray to take the next sample', 'Seal the carton'],
  );
  const stage = graph.stages[1];
  assert.equal(stage.evidence.step.length, 2);
  for (const c of stage.evidence.step)
    assert.equal(blocks.find((b) => b.id === c.blockId).text.slice(c.start, c.end), c.quote);
});
test('wrapping never joins different pages, columns, numbered actions or an independent lower-case imperative', () => {
  for (const rows of [
    [
      ['Prepare the tray to', 0.1],
      ['take the sample', 0.17, 2],
    ],
    [
      ['Prepare the tray to', 0.1],
      ['take the sample', 0.17, 1, 0.55],
    ],
    [
      ['Prepare the tray.', 0.1],
      ['take the sample', 0.17],
    ],
    [
      ['Prepare the tray', 0.1],
      ['take the sample', 0.17],
    ],
  ])
    assert.equal(guide(rows).graph.stages.length, 2);
});

test('a low-confidence generative guess stays in source review until corrected', () => {
  const suspicious = {
    id: 'g',
    page: 1,
    text: 'Step 1: Fold the carton',
    kind: 'list',
    method: 'ocr',
    recognizer: 'trocr',
    confidence: 0.6,
  };
  const reliable = { id: 'b', page: 1, text: 'Inspect the label', kind: 'text', method: 'native' };
  const build = (b) => buildProcessGraph([{ id: 's', name: 'workcard.png', blocks: b }]);
  assert.deepEqual(
    build([suspicious, reliable]).stages.map((s) => s.title),
    ['Inspect the label'],
  );
  assert.ok(
    build([{ ...suspicious, method: 'operator' }]).stages.some((s) =>
      s.title.includes('Fold the carton'),
    ),
  );
});
