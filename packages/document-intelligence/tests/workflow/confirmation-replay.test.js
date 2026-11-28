import test from 'node:test';
import assert from 'node:assert/strict';
import { retainEligibleConfirmations } from '../../src/workflow/index.js';

const event=(stageId,seconds=null)=>({stageId,seconds,kind:'operator'});
const edge=(from,to,extra={})=>({from,to,kind:'prerequisite',...extra});
function graph(edges) {
  return {stages:['A','B','C','D'].map(id=>({id,title:id,conditions:[],prerequisites:[],review:false})),edges,issues:[]};
}
test('withdrawing a prerequisite preserves an earlier alternative and its dependent confirmations',()=>{
  const g=graph([edge('A','C',{anyOf:'route'}),edge('B','C',{anyOf:'route'}),edge('C','D')]);
  const history=[event('A',1),event('B',3),event('C',4),event('D',5)];
  for(const removed of ['A','B']) {
    const kept=history.filter(e=>e.stageId!==removed);
    assert.deepEqual(retainEligibleConfirmations(g,kept),kept);
  }
  assert.deepEqual(retainEligibleConfirmations(g,history.slice(2)),[]);
});
test('future and same-time evidence cannot retroactively satisfy an earlier observation',()=>{
  const g=graph([edge('B','C'),edge('C','D')]), b=event('B',10);
  assert.deepEqual(retainEligibleConfirmations(g,[b,event('C',3),event('D',4)]),[b]);
  const c=event('C',10);
  assert.deepEqual(retainEligibleConfirmations(g,[c,b]),[b]);
  assert.deepEqual(retainEligibleConfirmations(g,[b,c]),[b,c]);
});
test('conditional joins can retain an unguarded route and repeat edges do not invalidate entry',()=>{
  const g=graph([edge('A','C',{kind:'conditional',condition:'If sealed'}),edge('B','C',{kind:'sequence'}),edge('C','B',{kind:'conditional',repeat:true,condition:'Return'}),edge('C','D')]);
  const a=event('A'),b=event('B'),c=event('C'),d=event('D');
  assert.deepEqual(retainEligibleConfirmations(g,[a,c,d]),[a]);
  assert.deepEqual(retainEligibleConfirmations(g,[a,c,d],{acceptedConditions:['edge-1']}),[a,c,d]);
  assert.deepEqual(retainEligibleConfirmations(g,[b,c,d]),[b,c,d]);
});
test('replay retains operator acknowledgments and rejects mutually exclusive accepted outcomes',()=>{
  const g=graph([edge('A','B',{kind:'conditional',condition:'Yes'}),edge('A','C',{kind:'conditional',condition:'No'})]);
  g.stages[0].review=true;
  const history=[event('A'),event('B')];
  assert.deepEqual(retainEligibleConfirmations(g,history,{acceptedConditions:['edge-1']}),[]);
  assert.deepEqual(retainEligibleConfirmations(g,history,{reviewedStageIds:['A'],acceptedConditions:['edge-1']}),history);
  assert.deepEqual(retainEligibleConfirmations(g,history,{reviewedStageIds:['A'],acceptedConditions:['edge-1','edge-2']}),[history[0]]);
});
