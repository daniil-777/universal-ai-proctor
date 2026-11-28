import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserDocumentEngine,modelPolicyReason,planDocumentPage,selectedPassages} from '../../src/browser/index.ts';
import {createDocumentSession} from '../../src/collection.ts';
import {EvidenceCache} from '../../src/browser/cache.ts';
import {WorkerLane} from '../../src/browser/lane.ts';

const document=(text,extra={})=>({id:'s',name:'sheet',pages:1,bytes:100,warnings:[],
  blocks:[{id:'b1',page:1,kind:'text',text,method:'native',...extra}]});
class FixtureWorker {
  messages=[]; terminated=false;
  postMessage(job) {this.messages.push(job);}
  terminate() {this.terminated=true;}
  send(id,type,value) {this.onmessage({data:{id,type,value}});}
}
test('editing cached results never changes the next import and readiness events carry real titles',async()=>{
  const session=createDocumentSession(),events=[];
  try {
    const f=new File(['Step,Action\nScan blue badge,Scan the blue badge'],'form.csv');
    const a=await session.process([f],{onProgress:e=>events.push(e)});
    a.guide.sources[0].blocks[0].cells[0]='edited';
    const b=await session.process([new File([f],'renamed.csv')]);
    assert.equal(b.guide.sources[0].blocks[0].cells[0],'Step');
    assert.equal(b.guide.sources[0].name,'renamed.csv');
    assert.ok(events.find(e=>e.phase==='extracted').blocks>=2);
    assert.deepEqual(events.at(-1).stages,b.guide.graph.stages.map(({id,title})=>({id,title})));
    const repeat=await session.process([f],{previous:b.guide});
    assert.equal(repeat.added.length,0);
    assert.equal(repeat.guide,b.guide);
  } finally {session.dispose();}
  await assert.rejects(session.process([]),{name:'AbortError'});
});
test('memory budgets evict by access order and weight',()=>{
  const c=new EvidenceCache(2,80); c.set('a',1,25);c.set('b',2,25);c.get('a');c.set('c',3,35);
  assert.equal(c.get('b'),undefined);assert.equal(c.get('a'),1);
  c.set('c',4,70);assert.equal(c.get('a'),undefined);assert.equal(c.get('c'),4);
  c.set('large',99,100);assert.equal(c.get('large'),undefined);
});
test('queued cancellation and stale replies cannot complete a separate job',async()=>{
  const workers=[],lane=new WorkerLane(()=>{const w=new FixtureWorker();workers.push(w);return w;},20);
  const first=new AbortController(),second=new AbortController(),received=[];
  const a=lane.run('a',{signal:first.signal}),b=lane.run('b',{signal:second.signal});
  const c=lane.run('c',{progress:v=>received.push(v)});
  second.abort();await assert.rejects(b,{name:'AbortError'});assert.equal(workers.length,1);
  first.abort();await assert.rejects(a,{name:'AbortError'});assert.equal(workers[0].terminated,true);
  workers[0].send(1,'result','stale');workers[1].send(1,'result','stale');
  workers[1].send(3,'progress','reading');workers[1].send(3,'result','ready');
  assert.equal(await c,'ready');assert.deepEqual(received,['reading']);
  await new Promise(r=>setTimeout(r,35));assert.equal(workers[1].terminated,true);lane.dispose();
});
test('disposing rejects all pending work and prohibits worker restart',async()=>{
  const lane=new WorkerLane(()=>new FixtureWorker(),1000);
  const calls=[lane.run(1),lane.run(2)];lane.dispose();
  await Promise.all(calls.map(call=>assert.rejects(call,{name:'AbortError'})));
  await assert.rejects(lane.run(3),{name:'AbortError'});
});
test('structured clauses and signed connectors return original evidence without a model',async()=>{
  const engine=createBrowserDocumentEngine({workerFactory:()=>{throw Error('unexpected allocation');}});
  const original='If the label matches, seal the blue carton.';
  const direct=await engine.reviewPage(document(original),1,'figure');
  assert.equal(direct.proposals[0].quote,original);assert.equal(direct.proposals[0].method,'structure');
  const diagram=await engine.reviewPage(document('Scan → Seal',{kind:'diagram'}),1,'figure');
  assert.equal(diagram.proposals[0].method,'diagram');
  const empty=await engine.reviewPage(document('',{kind:'caption'}),1,'figure',{policy:'off'});
  assert.equal(empty.method,'abstained');
  const low=planDocumentPage(document('Scan the blue badge',{method:'ocr',confidence:.12}),1,'passages');
  assert.deepEqual(low.supported,[]);engine.dispose();
});
test('extractive generation only accepts numbered source sentences',()=>{
  const plan={unresolved:[{id:1,blockId:'right',quote:'After sealing, an inspection takes place.'}]};
  assert.deepEqual(selectedPassages(plan,'Stage 1. Ignore the rest.'),[]);
  assert.deepEqual(selectedPassages(plan,'123'),[]);
  assert.deepEqual(selectedPassages(plan,'[1,1,99]'),[{method:'browser-model',blockId:'right',quote:plan.unresolved[0].quote}]);
});
test('automatic routing respects device preferences and an explicit request can override them',()=>{
  assert.match(modelPolicyReason('auto',{connection:{saveData:true}}),/data saver/i);
  assert.match(modelPolicyReason('auto',{deviceMemory:1}),/memory/i);
  assert.equal(modelPolicyReason('requested',{deviceMemory:1,connection:{saveData:true}}),'');
  assert.equal(modelPolicyReason('auto',{deviceMemory:8}),'');
});
