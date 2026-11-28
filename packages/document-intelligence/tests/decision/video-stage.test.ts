import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProcessGraph, type ProcessGraph } from '../../src/workflow/index.js';
import { decideVideoStage as decide } from '../../src/decision/index.ts';

const guide = [
  'Step 1: Scan blue barcode',
  'Actions: Scan the blue barcode on the incoming carton.',
  'Criteria: The blue barcode appears on the receiving display.',
  'Step 2: Attach green label',
  'Prerequisites: Step 1',
  'Actions: Attach the green label to the right side of the carton.',
  'Criteria: The green label is visible on the carton.',
].join('\n');
const graphOf = (text: string) => buildProcessGraph([{id:'guide', name:'Guide', blocks:[{text}]}]);
const graph = graphOf(guide);
const [blue, green] = graph.stages.map(s => s.id);
const observe = (text: string, caption = '', seconds = 2) => ({text, caption, seconds});

test('retrieves a cited stage and quotes current text or caption in the correct method', () => {
  const ocr = decide(graph, observe('SCAN BLUE BARCODE'));
  assert.equal(ocr.stageId, blue);
  assert.equal(ocr.method, 'text');
  assert.equal(ocr.cue, 'SCAN BLUE BARCODE');
  const vision = decide(graph, observe('', 'A green label is attached to the carton.'));
  assert.equal(vision.stageId, green);
  assert.equal(vision.method, 'vision');
  assert.match(vision.cue, /green label/u);
  assert.ok(ocr.candidates.every(c => c.score >= 0 && c.score <= 1));
});
test('uses complementary evidence and counts repeated words once across both channels', () => {
  const both = decide(graph, observe('BLUE', 'A barcode on the carton.'));
  assert.equal(both.stageId, blue);
  assert.equal(both.method, 'combined');
  assert.match(both.cue, /BLUE/u);
  assert.match(both.cue, /barcode/u);
  assert.equal(decide(graph, observe('BLUE BLUE BLUE', 'Blue blue.')).stageId, null);
});
test('scopes English denial, future, uncertainty and description of past footage', () => {
  for (const line of ['No blue barcode present', 'The green label isn’t attached.',
    'Next: Attach green label', 'The worker will scan the blue barcode.', 'Earlier frames show a green label.',
    'If the order is ready, attach the green label.', 'Is the blue barcode visible?',
    'This might be the green label.']) assert.equal(decide(graph, observe(line)).stageId, null, line);
  assert.equal(decide(graph, observe('No green label, but a blue barcode appears.')).stageId, blue);
  assert.equal(decide(graph, observe('Green label attached.', 'The green label is not present.')).stageId, null);
  assert.equal(decide(graph, observe('Green label attached.', 'Earlier frames showed the blue barcode.')).stageId, green);
});
test('rejects two stages in one instant and independent OCR/caption disagreement', () => {
  const prev = {previous:{stageId:blue,seconds:1}};
  for (const item of [observe('Scan blue barcode | Attach green label'), observe('Scan blue barcode and attach green label'),
    observe('Scan blue barcode', 'The green label is attached.')]) {
    const result = decide(graph, item, prev);
    assert.equal(result.stageId, null);
    assert.equal(result.method, 'abstain');
    assert.ok(result.candidates.length > 1);
  }
});
test('tolerates one unique OCR substitution, insertion, transposition or glyph confusion', () => {
  for (const line of ['b1ue barc0de', 'bluue barc0de', 'bule barc0de', 'blue barcodx'])
    assert.equal(decide(graph, observe(line)).stageId, blue, line);
  assert.equal(decide(graph, observe('', 'b1ue barc0de')).stageId, null);
});
test('rejects ambiguous fuzzy neighbours and exact identity contradictions', () => {
  const local = graphOf('Stage: Check blue marker D41\nStage: Scan green marker D42');
  assert.equal(decide(local, observe('Check blue marker D43')).stageId, null);
  assert.equal(decide(local, observe('Check red marker D41')).stageId, null);
  const pair = graphOf('Stage: Open left gate\nStage: Open lift gate\nStage: Close final door');
  assert.equal(decide(pair, observe('Open loft gate')).stageId, null);
});
test('preserves explicit hard prerequisites and never records recognition as completion', () => {
  const completed: string[] = [];
  const first = decide(graph, observe('ATTACH GREEN LABEL'), {completedIds:completed});
  assert.equal(first.stageId, green);
  assert.match(first.reason, /Waiting for Scan blue barcode/u);
  assert.deepEqual(completed, []);
  const allowed = decide(graph, observe('Attach green label'), {completedIds:[blue]});
  assert.equal(allowed.stageId, green);
  assert.doesNotMatch(allowed.reason, /Waiting/u);
  const seenAgain = decide(graph, observe('Scan blue barcode'), {completedIds:[blue, green]});
  assert.equal(seenAgain.stageId, blue);
});
test('one accepted OR prerequisite releases the corresponding readiness warning', () => {
  const alternative = structuredClone(graph);
  const third = {...structuredClone(graph.stages[0]), id:'other', title:'Read white manifest'};
  alternative.stages.push(third);
  const edge = alternative.edges.find(e=>e.kind==='prerequisite')!;
  edge.anyOf='arrival';
  alternative.edges.push({...edge,from:'other'});
  assert.match(decide(alternative, observe('Attach green label')).reason, /Waiting for one of/u);
  assert.doesNotMatch(decide(alternative, observe('Attach green label'), {completedIds:['other']}).reason, /Waiting/u);
});
test('bounds history to a forward four-second span and requires fresh evidence at every frame', () => {
  const partial = 'A barcode carton near plastic pens with a wooden lid';
  const previous = {previous:{stageId:blue,seconds:2}};
  assert.equal(decide(graph, observe('',partial,3),previous).stageId, blue);
  assert.match(decide(graph, observe('',partial,3),previous).reason, /preceding frame/u);
  for (const sec of [2,1,8]) assert.equal(decide(graph, observe('', partial, sec),previous).stageId,null);
  for (const line of ['', 'carton', 'right side', 'random noise'])
    assert.equal(decide(graph, observe(line,'',3),previous).stageId,null,line);
  assert.equal(decide(graph, observe('Attach green label','',3),previous).stageId,green);
});
test('identical stage identities remain unresolved even with a previous selection', () => {
  const twins: ProcessGraph = structuredClone(graph);
  twins.stages.push({...structuredClone(twins.stages[0]),id:'duplicate-scan'});
  const result = decide(twins, observe('Scan blue barcode', '', 3), {previous:{stageId:blue,seconds:2}});
  assert.equal(result.stageId, null);
  assert.equal(result.mayUseVisualEvidence, false);
});
test('rebuilds the index when an operator edits fields or reorders stages in-place', () => {
  const edited = graphOf('Stage: Fold purple damask\nStage: Stitch silver ribbon');
  assert.equal(decide(edited,observe('fold purple damask')).stageId,edited.stages[0].id);
  edited.stages[0].title='Trim linen edge';
  assert.equal(decide(edited,observe('fold purple damask')).stageId,null);
  edited.stages.reverse();
  assert.equal(decide(edited,observe('Trim linen edge')).stageId,edited.stages[1].id);
});
test('refuses invalid frame time, empty graph and an explicit timestamp-only guide', () => {
  for(const time of [-1,NaN,Infinity]) assert.equal(decide(graph,observe('Scan blue barcode','',time)).stageId,null);
  assert.equal(decide(graphOf(''),observe('Scan blue barcode')).stageId,null);
  const timed=graphOf('Stage: Insert amber spool\nObjective: Around 01:22–02:09.\nStage: Record white ticket');
  assert.equal(decide(timed,observe('01:22 02:09','',82)).stageId,null);
});
test('only missing or weak evidence permits escalation to another visual method', () => {
  assert.equal(decide(graph, observe('')).mayUseVisualEvidence, true);
  assert.equal(decide(graph, observe('carton')).mayUseVisualEvidence, true);
  assert.equal(decide(graph, observe('No barcode')).mayUseVisualEvidence, false);
  assert.equal(decide(graph, observe('Scan blue barcode | Attach green label')).mayUseVisualEvidence, false);
  assert.equal(decide(graph, observe('Scan blue barcode','',-1)).mayUseVisualEvidence, false);
  const local=graphOf('Stage: Polish glass\nCriteria: A close-up of the surface shows fine scratches.\nStage: Store green knife');
  assert.equal(decide(local,observe('','A close-up shot of an unfamiliar object.')).stageId,null);
});
test('uncorroborated OCR noise cannot wash out a separate grounded caption', () => {
  const local=graphOf('Stage: Evaluate joint drawing\nActions: People stand at a board.\nStage: Mark cable route');
  const result=decide(local,observe('qv\nrv\nj7\nZz\nRMC\nschtd\nxpz\nkmg\nlmc\nnyg', 'The people are looking at a sketch on a board.'));
  assert.equal(result.stageId,local.stages[0].id);
  assert.equal(result.method,'vision');
});
