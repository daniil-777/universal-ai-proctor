import test from 'node:test';
import assert from 'node:assert/strict';
import {describeReferencePixels as describe, matchReference} from '../../src/decision/reference.ts';

function card(layout: number, offset=0, light=0) {
  const width=96, height=64, data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const nx=x-offset, ny=y-offset;
    const ink=layout===1?nx>10&&nx<40&&ny>7&&ny<55:
      layout===2?nx>56&&nx<86&&ny>7&&ny<55:ny>25&&ny<43&&nx>9&&nx<87;
    data.set(ink?[35+light,100+light,160+light,255]:[223+light,214+light,199+light,255],(y*width+x)*4);
  }
  return data;
}
test('returns a fixed-size unit-normalized feature vector for an explicitly provided raster',()=>{
  const rgb=card(1), a=describe(rgb,96,64);
  assert.ok(a);
  assert.equal(a.length,370);
  assert.ok(a.every(Number.isFinite));
  assert.ok(Math.abs(a.reduce((sum,x)=>sum+x*x,0)-1)<1e-6);
  assert.deepEqual(a,describe(rgb,96,64));
});
test('abstains on malformed rasters, uniform or transparent frames and invalid stored features',()=>{
  assert.equal(describe(new Uint8ClampedArray(32*32*4).fill(255),32,32),null);
  const clear=card(1);
  for(let i=3;i<clear.length;i+=4) clear[i]=0;
  assert.equal(describe(clear,96,64),null);
  assert.equal(describe(clear,12,12),null);
  assert.equal(describe(clear,0,64),null);
  const a=describe(card(1),96,64)!;
  assert.equal(matchReference([{stageId:'x',features:a}],a.slice(1)),null);
  assert.equal(matchReference([{stageId:'x',features:new Array(370).fill(0)}],a),null);
  assert.equal(matchReference([{stageId:'x',features:a}],[NaN,...a.slice(1)]),null);
});
test('discriminates the spatial layout of two cards with the same global colors',()=>{
  const a=describe(card(1),96,64)!, b=describe(card(2),96,64)!;
  const sample=[{stageId:'left',features:a},{stageId:'right',features:b}];
  for(const [layout,name] of [[1,'left'],[2,'right']] as const) {
    const query=describe(card(layout,1,3),96,64)!;
    const answer=matchReference(sample,query);
    assert.equal(answer?.stageId,name);
    assert.ok(answer!.similarity>answer!.runnerUp);
  }
});
test('duplicates do not vote and conflicting operator labels keep the scene unresolved',()=>{
  const a=describe(card(1),96,64)!;
  const samples=[{stageId:'alpha',features:a},{stageId:'alpha',features:a},{stageId:'beta',features:a}];
  assert.equal(matchReference(samples,a),null);
  assert.equal(matchReference([...samples].reverse(),a),null);
});
test('one labeled class admits a near-duplicate and rejects a different view',()=>{
  const a=describe(card(1),96,64)!, b=describe(card(2),96,64)!;
  assert.equal(matchReference([{stageId:'left',features:a}],a)?.stageId,'left');
  assert.equal(matchReference([{stageId:'left',features:a}],b),null);
});
