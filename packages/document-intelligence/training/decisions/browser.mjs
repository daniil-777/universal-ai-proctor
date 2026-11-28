/** Headless Chromium check. All page requests are fulfilled from local source in memory. */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
const require = createRequire(import.meta.url);
const {chromium} = require('playwright-core');
const ts = require('typescript');
const {values} = parseArgs({options:{output:{type:'string'}}});
const sourceRoot = fileURLToPath(new URL('../../src/',import.meta.url));
const cases = JSON.parse(await readFile(new URL('./held-out.json',import.meta.url),'utf8'));
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  const context = await browser.newContext({serviceWorkers:'block'});
  let requests = 0, denied = 0;
  await context.route('**/*',async route => {
    const url = new URL(route.request().url());
    requests++;
    if (url.origin === 'http://cueveris.test' && url.pathname === '/') {
      return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local decision experiment</title>'});
    }
    const file = resolve(sourceRoot, '.' + url.pathname);
    if (url.origin !== 'http://cueveris.test' || !file.startsWith(resolve(sourceRoot)+sep) || !/\.[tj]s$/u.test(file)) {
      denied++; return route.abort();
    }
    let body = await readFile(file,'utf8');
    if (file.endsWith('.ts')) body = ts.transpileModule(body,{compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
    return route.fulfill({contentType:'text/javascript',body});
  });
  const page = await context.newPage();
  await page.goto('http://cueveris.test/');
  const data=await page.evaluate(async (cases) => {
    const {decideVideoStage}=await import('/decision/index.ts');
    const {buildProcessGraph}=await import('/workflow/index.js');
    const make=(id,text)=>buildProcessGraph([{id,name:id,blocks:[{text}]}]);
    const results=[];
    for(const subject of cases) {
      const guide=subject.guide.map(([s,t,a,c],i)=>
        'Step '+(i+1)+': '+s+'\nTools: '+t+'\nActions: '+a+'\nCriteria: '+c).join('\n');
      const graph=make(subject.id,guide);
      for(const [n,obs] of subject.observations.entries()) {
        const decision=decideVideoStage(graph,{text:obs.text||'',caption:obs.caption,seconds:n*10});
        results.push({id:subject.id+'/'+obs.id,stage:decision.stageId ?
          graph.stages.findIndex(s=>s.id===decision.stageId)+1:null});
      }
    }
    const stress=make('timing',Array.from({length:100},(_,i)=>
      'Stage: Inspect assembly K'+(100+i)+'\nCriteria: Code K'+(100+i)+' appears on the assembly plate.').join('\n'));
    const observation={text:'Code K139 on the assembly plate',caption:'The K139 code on the assembly plate is legible.',seconds:3.5};
    function timed(fn,n) {
      const times=[];
      for(let i=0;i<n;i++) {const t=performance.now(); fn();times.push(performance.now()-t);}
      times.sort((a,b)=>a-b);
      return {medianMs:+times[Math.floor(n*.5)].toFixed(3),p95Ms:+times[Math.ceil(n*.95)-1].toFixed(3)};
    }
    const coldGraphs=Array.from({length:24},()=>structuredClone(stress));
    const cold=timed(()=>decideVideoStage(coldGraphs.pop(),observation),24);
    decideVideoStage(stress,observation);
    const warm=timed(()=>decideVideoStage(stress,observation),200);
    const {describeReferencePixels,matchReference}=await import('/decision/reference.ts');
    const width=1280,height=720,pixels=new Uint8ClampedArray(width*height*4);
    // A fixed high-resolution frame isolates descriptor/nearest-neighbor CPU
    // time from video decoding, canvas readback and test-image creation.
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=(y*width+x)*4, band=(Math.floor(x/70)+Math.floor(y/65))%3;
      pixels[i]=band===0?32:198;pixels[i+1]=band===1?44:168;pixels[i+2]=band===2?65:149;pixels[i+3]=255;
    }
    const features=describeReferencePixels(pixels,width,height);
    if(!features) throw new Error('Invalid reference benchmark fixture.');
    const gallery=[];
    for(let i=0;i<100;i++) {
      // Unit-normalized synthetic rivals exercise the complete calibrated
      // search with an actually matching sample; they do not measure accuracy.
      const f=features.map((_,j)=>features[(j+i)%features.length]);
      gallery.push({stageId:'sample-'+i,features:f});
    }
    const descriptor=timed(()=>describeReferencePixels(pixels,width,height),60);
    const prototypeMatch=timed(()=>matchReference(gallery,features),200);
    return {results,stages:stress.stages.length,coldN:24,warmN:200,cold,warm,
      referenceTiming:{width,height,descriptorN:60,templates:100,matchN:200,descriptor,prototypeMatch}};
  },cases);
  const expected=cases.flatMap(g=>g.observations.map(s=>s.stage));
  const counts={count:expected.length,correctStage:0,wrongStage:0,missedStage:0,correctAbstention:0};
  data.results.forEach((r,i)=>{
    if(r.stage===null) {if(expected[i]===null) counts.correctAbstention++; else counts.missedStage++;}
    else if(r.stage===expected[i]) counts.correctStage++; else counts.wrongStage++;
  });
  const output={browser:browser.version(),requests,denied,counts,...data};
  if(values.output) await writeFile(values.output,JSON.stringify(output,null,2)+'\n');
  console.log(JSON.stringify({browser:output.browser,requests,denied,counts,cold:data.cold,warm:data.warm,reference:data.referenceTiming}));
} finally {await browser.close();}
