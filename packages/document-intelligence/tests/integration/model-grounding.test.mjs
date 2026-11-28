import assert from 'node:assert/strict';
import test from 'node:test';
import {findActionPassages, readFigure, suggestFrameStage} from '../../src/nativeReader.ts';

test('local reader preserves negation and rejects invented or misattributed text',async t => {
  t.mock.method(globalThis,'fetch',async (url, init) => {
    assert.equal(new URL(url).hostname,'127.0.0.1'); assert.equal(init.redirect,'error'); assert.equal(init.credentials,'omit');
    return Response.json({choices:[{message:{content:JSON.stringify({passages:[
      {blockId:'a',quote:'release the carton'}, {blockId:'a',quote:'Perform a weight check.'},{blockId:'b',quote:'release the carton'}, {blockId:'a',quote:'The desk opens at seven.'}
    ]})}}]});
  });
  const sentence = 'Do not release the carton until the seal is visible.';
  const result = await findActionPassages({blocks:[{id:'a',page:1,text:sentence+' File the receipt. The desk opens at seven.'}]},1);
  assert.deepEqual(result,[{blockId:'a',quote:sentence}]);
});
test('reject remote image inputs, invalid replies and unknown proposed stages',async t => {
  await assert.rejects(readFigure('https://example.com/picture'),/local image/);
  t.mock.method(globalThis,'fetch',async () => Response.json({choices:[{message:{content:'{"stageId":"wrong","cue":"blue mark"}'}}]}));
  const graph = {stages:[{id:'s1', title:'Pack box', row:{actions:'Pack box'}}]};
  assert.equal(await suggestFrameStage(graph,'data:image/png;base64,TQ=='),null);
});
