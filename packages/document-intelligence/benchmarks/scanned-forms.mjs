/** Evaluate the production upload, OCR, field linker and JSON export on original pixels.
 * Usage: CUEVERIS_BENCH_ORIGIN=http://127.0.0.1:8101 node benchmarks/scanned-forms.mjs dataset.zip
 * The browser receives PNG files only. The local scorer reads annotations after inference. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync, strFromU8} from 'fflate';
import {chromium} from 'playwright-core';

const origin=new URL(process.env.CUEVERIS_BENCH_ORIGIN || 'http://127.0.0.1:8101').origin;
const bytes=await readFile(process.argv[2]);
const split=process.argv[3] || 'testing';
if(!['testing','training'].includes(split))throw Error('Choose a FUNSD split.');
const files=unzipSync(bytes,{filter:f=>f.name.startsWith('dataset/'+split+'_data/') && /\.(?:png|json)$/.test(f.name)});
const names=Object.keys(files).filter(n=>n.endsWith('.png')).sort();
assert.equal(names.length,split==='testing' ? 50 : 149);
const selected=Array.from({length:8},(_,i)=>names[Math.floor(i*names.length/8)]);
const browser=await chromium.launch({channel:'chrome',headless:true});
async function launch() {
  const context=await browser.newContext({serviceWorkers:'block'});
  const requests={ocrAssets:0,external:0,semanticAssets:0}, page=await context.newPage();
  await context.route('**/*', async route=>{
    const request=route.request(),url=new URL(request.url());
    if(!['https:','http:'].includes(url.protocol))return route.continue();
    if(url.origin!==origin || !['GET','HEAD'].includes(request.method())) {requests.external++;return route.abort();}
    if(url.pathname.includes('/api/'))return route.fulfill({status:503,contentType:'application/json',body:'{}'});
    if(/\/document-readers\/(?:ocr|languages)\//.test(url.pathname))requests.ocrAssets++;
    if(url.pathname.includes('/semantic/'))requests.semanticAssets++;
    return route.continue();
  });
  await page.goto(origin);
  return {context,page,requests};
}
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
const pairKey=(label,value)=>JSON.stringify([norm(label).replace(/[:：?]\s*$/u,'').trim(),norm(value)]);
function score(annotation,fields){
  const byId=new Map(annotation.form.map(e=>[e.id,e])),edges=new Set(),pairs=new Map();
  for(const entity of annotation.form)for(const [i,j] of entity.linking){
    let a=byId.get(i),b=byId.get(j);
    if(a?.label==='answer')[a,b]=[b,a];
    if(a?.label!=='question'||b?.label!=='answer'||edges.has(i+'-'+j))continue;
    edges.add(i+'-'+j);const key=pairKey(a.text,b.text);pairs.set(key,(pairs.get(key)||0)+1);
  }
  let matched=0;
  for(const field of fields){
    const key=pairKey(field.label,field.value),remaining=pairs.get(key)||0;
    if(remaining){matched++;pairs.set(key,remaining-1);}
  }
  return {gold:edges.size,exported:fields.length,matched};
}
try {
  const blank=await launch();
  const blankBytes=await blank.page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=1200;c.height=900;
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    return c.toDataURL('image/png').split(',')[1];
  });
  let start=performance.now();
  await blank.page.getByTestId('local-document-input').setInputFiles({name:'blank.png',mimeType:'image/png',buffer:Buffer.from(blankBytes,'base64')});
  await blank.page.getByText('1 source · 0 stages',{exact:true}).waitFor({timeout:120000});
  const blankPage={elapsedMs:Math.round(performance.now()-start),...blank.requests};
  await blank.context.close();

  const scan=await launch();
  const lineModels=process.env.CUEVERIS_BENCH_LINE_MODELS==='1';
  if(lineModels){
    await scan.page.getByText('Recognition settings',{exact:true}).click();
    await scan.page.getByLabel('Read English handwriting').check();
  }
  start=performance.now();
  await scan.page.getByTestId('local-document-input').setInputFiles(selected.map((path,i)=>({name:'form-'+i+'.png',mimeType:'image/png',buffer:Buffer.from(files[path])})));
  await scan.page.getByText(/^8 sources · \d+ stages?$/).waitFor({timeout:240000});
  const scanMs=Math.round(performance.now()-start);
  await scan.page.getByRole('button',{name:'Review document guide'}).click();
  const next=scan.page.waitForEvent('download');
  await scan.page.getByRole('button',{name:'Export guide'}).click();
  const guide=JSON.parse(await readFile(await (await next).path(),'utf8'));
  assert.equal(guide.sources.length,8);
  const totals={gold:0,exported:0,matched:0}, withReview={gold:0,exported:0,matched:0};
  const perPage=selected.map((path,i)=>{
    const source=guide.sources.find(s=>s.name==='form-'+i+'.png');
    const annotation=JSON.parse(strFromU8(files[path.replace('/images/','/annotations/').replace('.png','.json')]));
    const fields=guide.documentFields.filter(f=>f.sourceId===source.id);
    const candidates=(guide.fieldReviewCandidates || []).filter(f=>f.sourceId===source.id);
    const result=score(annotation,fields), inclusive=score(annotation,[...fields,...candidates]);
    for(const metric of Object.keys(totals))totals[metric]+=result[metric];
    for(const metric of Object.keys(withReview))withReview[metric]+=inclusive[metric];
    return {sortedIndex:names.indexOf(path),...result,candidates:candidates.length};
  });
  assert.equal(scan.requests.external+blankPage.external,0);
  console.log(JSON.stringify({dataset:'FUNSD official '+split+' images',sha256:createHash('sha256').update(bytes).digest('hex'),
    metric:'Page-local exact label/value match after case and whitespace normalization and terminal label punctuation removal. Each annotated link can match once.',
    browser:browser.version(),lineModels,blankPage,scanMs,requests:scan.requests,perPage,totals,withReview},null,2));
  await scan.context.close();
}finally{await browser.close();}
