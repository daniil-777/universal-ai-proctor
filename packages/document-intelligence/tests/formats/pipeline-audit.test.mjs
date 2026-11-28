/** Regressions from tracing imported bytes through structured evidence, fields and stage citations. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,unzipSync,strToU8} from 'fflate';
import {extractDocument} from '../../src/formats/index.ts';
import {SourceBuilder, READER_LIMITS} from '../../src/formats/types.ts';
import {assembleGuide, processDocuments,correctBlock} from '../../src/collection.ts';
import {extractDocumentFields} from '../../src/fields/index.ts';
import {workbookFixture} from './fixtures.mjs';

const file=(name,body,type='')=>new File([body],name,{type});
const sampleDate='Inspection date';
test('extensionless typed CSV, TSV and markup use their native readers',async()=>{
  for(const [mime,body,want] of [
    ['text/csv; charset=utf-8','Stage,Action\nCheck seal,Inspect carton','table'],
    ['text/tab-separated-values','Stage\tAction\nCheck seal\tInspect carton','table'],
    ['text/html','<html><body><h1>Check seal</h1></body></html>','heading'],
    ['image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg"><text>Inspect carton</text></svg>','diagram'],
  ]) {
    const source=await extractDocument(file('workcard',body,mime));
    assert.equal(source.blocks[0].kind,want,mime);
  }
});
test('semicolon CSV preserves quoted punctuation, embedded line breaks and physical evidence',async()=>{
  const text='"Stage";"Action";"Comment, if any"\r\nInspect seal;"Inspect, then\r\nrelease";"2,5 mm"';
  const {guide}=await processDocuments([file('review.csv',text)]);
  assert.deepEqual(guide.sources[0].blocks[1].cells,['Inspect seal','Inspect, then\r\nrelease','2,5 mm']);
  assert.equal(guide.graph.stages[0].title,'Inspect seal');
  for(const citation of guide.graph.stages[0].citations) {
    const block=guide.sources[0].blocks.find(b=>b.id===citation.blockId);
    assert.equal(citation.quote,block.text.slice(citation.start,citation.end));
  }
});
test('spreadsheet delimiter declaration is metadata and cannot become a field or a stage',async()=>{
  const source=await extractDocument(file('station.csv','\ufeffsep=;\r\nStage;Action\r\nLabel carton;Verify lot number'));
  assert.deepEqual(source.blocks.map(b=>b.cells),[['Stage','Action'],['Label carton','Verify lot number']]);
});
test('a partial table row or PDF field cannot emit a value beyond its quoted evidence',()=>{
  const out=new SourceBuilder('large.xlsx');
  const row=['Seal carton','X'.repeat(READER_LIMITS.lineChars),'Record inspection'];
  out.native(1,row.join('\t'),'table',row);
  out.add({text:'Lot: '+'0'.repeat(READER_LIMITS.lineChars),kind:'text',page:1,method:'native',role:'form-field',
    formField:{label:'Lot',value:'0'.repeat(READER_LIMITS.lineChars)}});
  out.native(1,'after');
  assert.deepEqual(out.result.blocks.map(b=>b.text),['after']);
  assert.ok(out.result.warnings.length);
});
test('stored structured cells and their text agree after sanitizing control characters',()=>{
  const out=new SourceBuilder('review.tsv');
  const row=['','operator','A\u0007B',''];
  out.native(1,row.join('\t'),'table',row);
  assert.deepEqual(out.result.blocks[0].cells,['','operator','AB','']);
  assert.equal(out.result.blocks[0].text,'\toperator\tAB\t');
});
test('workbook cell formatting preserves ID digits, elapsed rollover and invalid shared-string references',async()=>{
  const parts=unzipSync(workbookFixture());
  parts['xl/styles.xml']=strToU8('<styleSheet><numFmts><numFmt numFmtId="165" formatCode="000000"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="165"/><xf numFmtId="22"/><xf numFmtId="46"/><xf numFmtId="14"/></cellXfs></styleSheet>');
  parts['xl/sharedStrings.xml']=strToU8('<sst><si><t>WRONG FIELD</t></si></sst>');
  parts['xl/worksheets/sheet8.xml']=strToU8('<worksheet><sheetData><row><c s="1"><v>42</v></c><c s="2"><v>61.999999</v></c><c s="3"><v>1.999999</v></c><c t="s"/><c t="s"><v>0.0</v></c><c t="s"><v>0</v></c><c s="4"><v>61.999999</v></c></row></sheetData></worksheet>');
  const source=await extractDocument(file('work.xlsx',zipSync(parts)));
  assert.deepEqual(source.blocks[0].cells,['000042','1900-03-02 00:00:00','48:00:00','','','WRONG FIELD','1900-03-01']);
  assert.ok(source.warnings.some(w=>/shared string/i.test(w)));
});
test('editing a filled widget twice retains its printed label, exact original and both evidence IDs',()=>{
  const label='Reference: lot', raw=label+': 000042';
  const widget={id:'b1',page:1,kind:'text',method:'native',role:'form-field',text:raw,formField:{label,value:'000042'},bbox:[.1,.2,.3,.22]};
  let guide=assembleGuide([{id:'s',name:'records.pdf',blocks:[widget],bytes:100,pages:1,warnings:[]}]);
  for(const value of ['000019','000007']){
    guide=correctBlock(guide,'s','b1',1,label+': '+value);
    const source=guide.sources[0], [field]=extractDocumentFields(source);
    assert.deepEqual(source.blocks[0].formField,{label,value});
    assert.equal(source.blocks[0].originalText,raw);
    assert.deepEqual([field.label,field.value,field.layout,field.labelBlockId,field.valueBlockId],[label,value,'widget','b1','b1']);
    assert.equal(guide.graph.stages.length,0);
  }
  assert.throws(()=>correctBlock(guide,'s','b1',1,'Other: 123'),/label/i);
});
test('field extraction respects closer printed labels regardless of input order',()=>{
  const label=(id,text,x,width)=>({id,text,bbox:[x,.1,x+width,.12],method:'native',page:1,kind:'text'});
  const far=label('far','Operator:',.03,.10),near=label('near',sampleDate+':',.16,.14),value=label('v','04/24/2026',.31,.16);
  const source={id:'s',name:'form',pages:1,bytes:0,warnings:[]};
  for(const blocks of [[far,near,value],[value,near,far]]) {
    assert.deepEqual(extractDocumentFields({...source,blocks}).map(f=>[f.labelBlockId,f.valueBlockId]),[['near','v']]);
  }
});
