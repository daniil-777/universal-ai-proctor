import assert from 'node:assert/strict';
import test from 'node:test';
import {assembleGuide, correctBlock, matchStageText, processDocuments} from '../../src/index.ts';

const file = (name, text) => new File([text], name, {type:'text/plain'});
const guide = 'Step 1 — Scan blue barcode\nActions: Read the blue barcode.\nStep 2 — Attach green label\nPrerequisites: Step 1';
test('real file imports keep citations, accept valid neighbors, and append idempotently', async () => {
  const {guide: initial, notices, added} = await processDocuments([file('bench.md',guide), file('empty.txt',''), file('other.bin','sample')]);
  assert.equal(initial.graph.stages.length,2);
  assert.equal(initial.sources[0].id.length,64);
  assert.deepEqual(added,[{index:0,id:initial.sources[0].id}]);
  assert.equal(notices.length,2);
  const {guide: extended, notices: skipped} = await processDocuments([file('renamed.txt', guide),file('bench.md','Step 1 — Photograph the seal')], {previous:initial});
  assert.equal(extended.sources.length,2); assert.equal(skipped.length,1);
  assert.equal(initial.sources.length,1);
  const stage = extended.graph.stages.find(s => s.title === 'Attach green label');
  assert.ok(stage.citations.every(c => c.sourceId === initial.sources[0].id && c.page === 1));
  assert.equal(matchStageText(extended.graph,'SCAN BLUE BARCODE')?.stageId,extended.graph.stages[0].id);
  assert.equal(matchStageText(extended.graph,'receiving desk'),null);
});
test('prepare a source correction and retain exact original provenance', async () => {
  const {guide: initial} = await processDocuments([file('label.txt', guide)]);
  const source = initial.sources[0], [block] = source.blocks;
  const updated = correctBlock(initial, source.id, block.id, 1, 'Step 1 — Read carton number');
  assert.equal(updated.sources[0].blocks[0].originalText, block.text);
  assert.equal(updated.sources[0].blocks[0].method,'operator');
  assert.match(updated.graph.stages[0].row.actions, /Read the blue barcode/);
  assert.equal(initial.sources[0].blocks[0].text,block.text);
  const extra = correctBlock(updated, source.id, null, 1, 'Stage: Inspect label alignment');
  assert.ok(extra.graph.stages.some(s => s.title === 'Inspect label alignment'));
  assert.throws(() => correctBlock(updated, source.id, null, 1, 'Stage: Invented', {method:'local-model',blockId:block.id,quote:'not in this source'}));
  assert.throws(() => correctBlock(updated, source.id, null, 2, 'x'));
});
test('correcting a native table field retains the column schema, adjacent rows and prerequisites', async () => {
  const csv = 'Step,Action,Prerequisites\nScan badge,Read the blue barcode,\nAttach label,Place the label,Scan badge';
  const {guide: initial} = await processDocuments([file('workcard.csv', csv)]);
  const source = initial.sources[0], row = source.blocks[2];
  const edited = correctBlock(initial, source.id, row.id, 1, 'Attach label\tPlace the green label\tScan badge');
  assert.equal(edited.graph.stages.length, 2);
  assert.equal(edited.graph.stages[1].row.actions, 'Place the green label');
  assert.ok(edited.graph.edges.some(edge => edge.kind === 'prerequisite'));
  assert.throws(() => correctBlock(initial, source.id, row.id, 1, 'Attach label Place the label'), /separators/);
});
test('empty, canceled, duplicate and excessive selections leave prior evidence intact', async () => {
  const {guide: original} = await processDocuments([file('a.txt',guide)]);
  const retry = await processDocuments([file('repeat.txt',guide)], {previous:original});
  assert.equal(retry.guide, original);
  await assert.rejects(processDocuments([file('a.txt',guide)], {signal:AbortSignal.abort()}), {name:'AbortError'});
  const selection = await processDocuments(Array.from({length:18}, (_,i) => file(i+'.txt','Step 1 — Inspect case '+i)));
  assert.equal(selection.guide.sources.length,12);
  assert.match(selection.notices[0].message,/first 12/);
  assert.equal(assembleGuide([]).graph.stages.length,0);
});
