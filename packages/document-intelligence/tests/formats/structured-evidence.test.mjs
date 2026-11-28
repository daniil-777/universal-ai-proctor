import assert from 'node:assert/strict';
import test from 'node:test';
import {nativeLines} from '../../src/formats/layout.ts';
import {processDocuments,correctBlock} from '../../src/collection.ts';
import {analyzeDocumentFields} from '../../src/fields/index.ts';
import {formColumns,isUniformSurface} from '../../src/formats/visual.ts';
import {availablePrintScale,hasSmallPrint} from '../../src/formats/print-scale.ts';
import {templateLabels,findTemplateLabel} from '../../src/formats/xfa-labels.ts';

test('PDF overpainting cannot turn a numbered heading into a schema or erase identical text in another column',()=>{
  const item=(str,x,y,width)=>({str,transform:[12,0,0,12,x,y],width,height:12,hasEOL:false});
  const step=item('Step 1',40,700,36),name=item('— Inspect the carton',80,700,145);
  const other=item('Step 1',330,650,36);
  const blocks=nativeLines([step,item('Step 1',40.33,700,36),name,item(name.str,80.33,700,145),item('Step 1',40,650,36),other],{width:600,height:800,convertToViewportPoint:(x,y)=>[x,800-y]},1);
  assert.deepEqual(blocks.map(b=>b.text),['Step 1 — Inspect the carton','Step 1','Step 1']);
  assert.ok(blocks.every(b=>!b.cells));
});
test('spaced OCR columns preserve printed keys and punctuation and ordinary prose stays together',()=>{
  const w=(text,x0,x1)=>({text,confidence:94,bbox:{x0,y0:10,x1,y1:24}});
  assert.deepEqual(formColumns([w('Lot:',1,18),w('00042',22,57),w('Date:',98,125),w('06-14',128,165)],14)?.map(l=>l.text),['Lot: 00042','Date: 06-14']);
  assert.deepEqual(formColumns([w('Operator',1,45),w('M.',110,122),w('Vale',125,155)],14)?.map(l=>l.text),['Operator','M. Vale']);
  assert.equal(formColumns([w('Inspect',1,42),w('carefully',98,150)],14),undefined);
});
test('HTML5 association resolves explicit labels, groups, selections and definition lists and skips hidden defaults',async()=>{
  const html='<!doctype html><form><label for=lot>Lot ID</label><input id=lot value=000019><label>Reader <textarea>M. Vale</textarea></label>'+
    '<span id=st>Station</span><span id=cd>code</span><select aria-labelledby="st cd"><option>Ignore</option><optgroup label="test"><option selected>C-07</option></optgroup></select>'+
    '<input type=hidden aria-label=Hidden value=bad><input type=password aria-label=Password value=bad><input aria-label=Empty placeholder=Example>'+
    '<dl><dt>Torque<dd>2.5 Nm</dl><table><tr><th scope=row>Cabinet key<td>007B</table><div hidden><p>Step 9 — Phantom</p></div></form>';
  const {guide}=await processDocuments([new File([html],'actual.html')]);
  assert.deepEqual(analyzeDocumentFields(guide.sources[0]).fields.map(f=>[f.label,f.value]),[['Lot ID','000019'],['Reader','M. Vale'],['Station code','C-07'],['Torque','2.5 Nm'],['Cabinet key','007B']]);
  assert.equal(guide.graph.stages.length,0);
});
test('DITA commands retain order, substep detail, unexpanded references and prerequisite witnesses across an edit',async()=>{
  const body='<?xml version="1.0"?><!DOCTYPE task PUBLIC "-//OASIS//DTD DITA Task//EN" "task.dtd"><task><taskbody><prereq>Verify the light is green.</prereq>'+
    '<steps><step><cmd>Inspect <b>the carton</b></cmd><substeps><substep><cmd>Inspect the seal.</cmd></substep></substeps><stepresult>Seal intact</stepresult></step>'+
    '<step><cmd conkeyref="card/missing"/></step><step><cmd>Release the carton</cmd></step></steps></taskbody></task>';
  const {guide}=await processDocuments([new File([body],'packing.dita')]),src=guide.sources[0];
  assert.deepEqual(guide.graph.stages.map(s=>s.title),['Inspect the carton','Release the carton']);
  assert.match(guide.graph.stages[0].row.actions,/Inspect the seal/);
  assert.deepEqual(guide.graph.stages[0].prerequisites,['Verify the light is green.']);
  assert.equal(guide.graph.stages[0].row.criteria,'Seal intact');
  assert.match(src.warnings.join(' '),/no local text/);
  assert.equal(src.blocks.at(-1).stepNumber,3);
  const edited=correctBlock(guide,src.id,src.blocks.at(-1).id,1,'Label the carton');
  assert.equal(edited.sources[0].blocks.at(-1).stepNumber,3);
  const invalid=await processDocuments([new File(['<!DOCTYPE task [<!ENTITY x "unavailable">]><task/>'],'bad.dita')]);
  assert.match(invalid.notices[0].message,/declarations/);
});
test('a below-label candidate and a weak transcription remain identifiable in source review',()=>{
  const b=(id,text,bbox,confidence)=>({id,text,bbox,kind:'text',method:'ocr',page:1,confidence});
  const source={id:'d',name:'card',pages:1,bytes:0,warnings:[],blocks:[
    b('l','Station code:',[.1,.1,.23,.12],.96),b('v','C-07',[.1,.126,.18,.149],.94),
    b('x','Operator: M. Vale',[.3,.5,.55,.52],.74)]};
  const result=analyzeDocumentFields(source);
  assert.deepEqual(result.fields,[]);
  assert.deepEqual(result.reviewCandidates.map(f=>[f.value,f.labelBlockId,f.valueBlockId,f.reviewReason]),
    [['M. Vale','x','x','uncertain-ocr'],['C-07','l','v','vertical-layout']]);
});
test('XFA field captions respect subform scope and abstain on ambiguous identifiers',()=>{
  const xml='<template><subform name="first"><field name="f1"><caption><value><text>Lot number</text></value></caption></field></subform>'+
    '<subform name="second"><field name="f1"><assist><toolTip>Drawer code</toolTip></assist></field></subform></template>';
  const labels=templateLabels(xml);
  assert.equal(findTemplateLabel(labels,'top.first[0].f1[0]').label,'Lot number');
  assert.equal(findTemplateLabel(labels,'second[0].f1[0]').source,'accessibility');
  assert.equal(findTemplateLabel(labels,'f1[0]'),undefined);
  assert.throws(()=>templateLabels('<!DOCTYPE template SYSTEM "other"><template/>'),/declaration/);
});
test('static examples on a hybrid form remain reviewable and separate from filled controls',()=>{
  const widget={id:'w',page:1,kind:'text',method:'native',text:'Rack: 000045',role:'form-field',formField:{label:'Rack',value:'000045',name:'f1[0]',labelSource:'caption'}};
  const example={id:'e',page:2,kind:'text',method:'native',text:'Example: 000099'};
  const source={id:'d',name:'form.pdf',pages:2,bytes:0,warnings:[],blocks:[widget,example]};
  const {fields,reviewCandidates}=analyzeDocumentFields(source);
  assert.deepEqual(fields.map(f=>f.value),['000045']);
  assert.deepEqual(reviewCandidates.map(f=>[f.value,f.reviewReason]),[['000099','printed-on-form']]);
});
test('pixel preflight preserves a single faint mark and distinguishes fine print from solid graphics',()=>{
  const width=620,height=300,data=new Uint8ClampedArray(width*height*4).fill(255);
  const canvas={width,height,getContext:()=>({getImageData:(_x,y,_w,h)=>({data:data.subarray(y*width*4,(y+h)*width*4)})})};
  assert.equal(isUniformSurface(canvas),true);
  data[data.length-4]=254;assert.equal(isUniformSurface(canvas),false);
  assert.equal(hasSmallPrint({width,height,data}),false);
  for(let line=12;line<height-14;line+=22)for(let y=line;y<line+9;y++)
    for(let x=8;x<width-6;x+=12)for(let dx=0;dx<3;dx++)data.fill(0,(y*width+x+dx)*4,(y*width+x+dx)*4+3);
  assert.equal(hasSmallPrint({width,height,data}),true);
  assert.equal(availablePrintScale(1120,850),2>Math.sqrt(3500000/(1120*850))?Math.sqrt(3500000/(1120*850)):2);
  assert.equal(availablePrintScale(250,100),1);
});
