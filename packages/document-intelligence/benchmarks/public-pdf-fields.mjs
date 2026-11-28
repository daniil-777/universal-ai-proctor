/** Fill the original public PDFs with fill-public-forms.py, then score the exported
 * artifact. Author captions are produced by independent XML and PDF implementations. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {exportGuide} from './app-export.mjs';
const dir=process.argv[2],split=process.argv[3] || 'development';
if(!['development','holdout','transfer'].includes(split))throw Error('Unknown evaluation split.');
const gold=split==='development' ? 'field-gold.json' : 'field-gold-'+split+'.json';
const cases=JSON.parse(await readFile(join(dir,gold),'utf8'));
const browser=await chromium.launch({channel:'chrome',headless:true});
const key=(f)=>JSON.stringify([f.page,(f.label||'').normalize('NFKC').replace(/\s+/gu,' ').trim(),f.value]);
try{
 const results=[];
 for(const item of cases){
  const guide=await exportGuide(browser,[join(dir,item.file)]);
  const score=(fields)=>{
    const expected=new Map();
    for(const f of item.expected){const s=key(f);expected.set(s,(expected.get(s)||0)+1);}
    let correct=0;
    for(const f of fields){const s=key(f),left=expected.get(s)||0;if(left){expected.set(s,left-1);correct++;}}
    return {extracted:fields.length,correct};
  };
  results.push({file:item.file,originalSha256:item.originalSha256,gold:item.expected.length,fieldsWithAuthoredLabels:item.expected.filter(f=>f.label).length,
    widgets:score(guide.documentFields.filter(f=>f.layout==='widget')),allExportedFields:score(guide.documentFields),review:guide.fieldReviewCandidates?.length||0});
 }
 console.log(JSON.stringify({browser:browser.version(),results},null,2));
}finally{await browser.close();}
