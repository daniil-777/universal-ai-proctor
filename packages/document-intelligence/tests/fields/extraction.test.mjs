import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDocumentFields, classifyFieldLabel, trainFieldClassifier, fieldExamples } from '../../src/fields/index.ts';
import { processDocuments } from '../../src/collection.ts';
const block=(id,text,extra={})=>({id,page:1,kind:'text',method:'native',text,...extra});
const source=(...blocks)=>({id:'form',name:'form.pdf',pages:2,blocks,bytes:20,warnings:[]});

test('native inline and table field values retain raw units and both page citations',async()=>{
  const files=[new File(['Lot number: 00057\nHold time .... 05:30\nSomewhere: ignored\n'], 'form.txt'),
    new File(['Step,Tools,Duration\nSeal carton,Dispenser,02 min\nInspect label,Scanner,45 s'],'records.csv')];
  const {guide}=await processDocuments(files);
  const fields=guide.sources.flatMap(s=>extractDocumentFields(s));
  assert.deepEqual(fields.map(f=>f.value),['00057','05:30','ignored','Seal carton','Dispenser','02 min','Inspect label','Scanner','45 s']);
  assert.equal(fields[2].method,'printed-label');
  assert.equal(fields[3].layout,'table'); assert.notEqual(fields[3].labelBlockId,fields[3].valueBlockId);
  for(const f of fields) assert.ok(guide.sources.find(s=>s.id===f.sourceId).blocks.find(b=>b.id===f.valueBlockId).text.includes(f.value));
});
test('geometry recovers horizontally aligned OCR values and refuses ambiguous or uncertain pairs',()=>{
  const box=(id,text,bbox,confidence=.91,page=1)=>block(id,text,{method:'ocr',confidence,bbox,page});
  const doc=source(box('l','Operator',[.05,.1,.2,.13]),box('v','R. Lake',[.25,.1,.45,.13]),
    box('a','Quantity',[.05,.2,.2,.23]),box('b','012',[.25,.2,.28,.23]),box('c','013',[.27,.2,.29,.23]),
    box('d','Date',[.05,.3,.2,.33],.5),box('e','03/04/26',[.25,.3,.45,.33]),box('x','045',[.2,.4,.35,.43],.99,2));
  assert.deepEqual(extractDocumentFields(doc).map(f=>[f.kind,f.value,f.labelBlockId,f.valueBlockId]),[['operator','R. Lake','l','v']]);
  assert.deepEqual(extractDocumentFields(doc,2),[]);
});
test('labels generalize to unseen inflections and accept explicit domain training while preserving open-set rejection',()=>{
  assert.equal(classifyFieldLabel('prerequisites')?.kind,'prerequisite');
  assert.equal(classifyFieldLabel('prerequisites','dictionary'),undefined);
  assert.equal(classifyFieldLabel('08:45'),undefined);
  assert.equal(classifyFieldLabel('Weather'),undefined);
  const local=trainFieldClassifier({...fieldExamples,identifier:[...fieldExamples.identifier,'Cabinet key']});
  assert.deepEqual(local('Cabinet key'),{kind:'identifier',method:'dictionary'});
});
