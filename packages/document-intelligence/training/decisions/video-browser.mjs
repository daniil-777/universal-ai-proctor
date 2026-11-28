/** Blind, one-frame VLM stage evaluation on the licensed frozen Cueveris video set.
 * The worker accepts a generic question and JPEG pixels. Guides/answers are
 * joined in a separate browser evaluation after all captions have been generated.
 */
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile, stat, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire, stripTypeScriptTypes} from 'node:module';
import {cpus} from 'node:os';
import {extname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {MODEL_ID, MODEL_REVISION, TRANSFORMERS_VERSION, ORT_VERSION} from '../../assets/semantic/pack.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright-core');
const {values:args}=parseArgs({options:{'scenario-root':{type:'string'},assets:{type:'string'},
  'frame-ocr':{type:'string'},output:{type:'string'}}});
if(!args['scenario-root'] || !args.assets || !args.output) throw new Error('Supply --scenario-root, --assets and --output.');
const pkg=fileURLToPath(new URL('../../',import.meta.url));
const root=resolve(args['scenario-root']), assets=resolve(args.assets);
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const bank=await json(join(root,'qa/recognition-question-bank.json'));
const pack=await json(join(root,'qa/adaptive-v2-frame-pack.json'));
const nativeOcr=args['frame-ocr']?await json(args['frame-ocr']):{frames:[]};
const readouts=new Map(nativeOcr.frames.map(f=>[f.frameHash,f.text]));
const guides={};
for(const scenario of bank.scenarios) guides[scenario.id]=await readFile(join(root,scenario.guidance_file),'utf8');
const frames=[];
for(const item of bank.cases.filter(v=>v.channel==='stage')) {
  const candidate=pack.cases.find(v=>v.id===item.id);
  const selected=candidate.frames.filter(f=>f.timestamp_s<=item.timestamp_s+.05)
    .sort((a,b)=>b.timestamp_s-a.timestamp_s)[0];
  const bytes=await readFile(join(root,selected.file));
  if(createHash('sha256').update(bytes).digest('hex')!==selected.sha256) throw new Error('Invalid hash for '+item.id);
  frames.push({id:item.id,scenario:item.scenario_id,expected:Number(item.expected_step_id.slice(1)),
    title:item.expected_step_name,seconds:selected.timestamp_s,hash:selected.sha256,bytes});
}
const prompt='Describe the visible action and distinctive objects in this video frame in one short sentence.';
if(!(await readFile(join(pkg,'src/browser/index.ts'),'utf8')).includes(prompt)) throw new Error('The production video prompt changed.');
const worker=`
self.onmessage=async ({data})=>{
  try {
    const {generateInBrowser}=await import('/src/semantic/inference.ts');
    const result=await generateInBrowser(data,{assetBase:'/readers'});
    self.postMessage(result);
  } catch(e) {self.postMessage({error:e.message});}
};`;
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.ts':'text/javascript',
  '.json':'application/json','.wasm':'application/wasm','.jpg':'image/jpeg'};
const requests=[];
const server=createServer(async(req,res)=>{
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    requests.push(path);
    if(req.method!=='GET') {res.writeHead(405).end();return;}
    let file, body, type;
    if(path==='/') {body='<!doctype html><title>Frozen video decision evaluation</title>';type='text/html';}
    else if(path==='/worker.mjs') body=worker;
    else if(/^\/frames\/\d+\.jpg$/u.test(path)) body=frames[Number(path.match(/\d+/u)[0])]?.bytes;
    else if(path==='/assets/semantic/pack.mjs') file=join(pkg,'assets/semantic/pack.mjs');
    else if(/^\/src\/(?:semantic|workflow|decision)\/[\w-]+\.[tj]s$/u.test(path)||path==='/src/matching.ts') {
      file=resolve(pkg,'.'+path);
      if(path.endsWith('.ts')) {body=stripTypeScriptTypes(await readFile(file,'utf8'));file=undefined;}
    } else if(path.startsWith('/readers/semantic/')) {
      file=resolve(assets,path.slice('/readers/'.length));
      if(!file.startsWith(assets+sep)) throw new Error('Invalid path.');
    }
    if(!file && !body){res.writeHead(404).end();return;}
    const length=file?(await stat(file)).size:Buffer.byteLength(body);
    res.writeHead(200,{'Content-Type':type||types[extname(path)]||'application/octet-stream','Content-Length':length});
    if(file) createReadStream(file).pipe(res);else res.end(body);
  } catch {res.writeHead(404).end();}
});
let browser;
try {
  await new Promise((done,reject)=>server.once('error',reject).listen(0,'127.0.0.1',done));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']});
  const context=await browser.newContext({serviceWorkers:'block'});
  const forbidden=[];
  await context.route('**/*',route=>{
    const req=route.request();
    if(new URL(req.url()).origin!==origin || req.method()!=='GET' || req.postData()) {
      forbidden.push(req.method()+' '+req.url()); return route.abort();
    }
    return route.continue();
  });
  const page=await context.newPage();
  await page.goto(origin);
  const gpu=await page.evaluate(async()=>{
    const adapter=await navigator.gpu?.requestAdapter();
    return adapter?{vendor:adapter.info.vendor,architecture:adapter.info.architecture,fallback:adapter.info.isFallbackAdapter}:null;
  });
  if(!gpu) throw new Error('No WebGPU adapter.');
  const observations=[];
  for(const [i,frame] of frames.entries()) {
    const response=await page.evaluate(async({i,prompt})=>{
      const image=await (await fetch('/frames/'+i+'.jpg')).blob();
      const worker=window.captionWorker??=new Worker('/worker.mjs',{type:'module'});
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Browser generation timeout.')),180000);
        worker.onmessage=({data})=>{clearTimeout(timer);resolve(data);};
        worker.onerror=(err)=>{clearTimeout(timer);reject(new Error(err.message));};
        worker.postMessage({prompt,image,backend:'webgpu',maxTokens:24});
      });
    },{i,prompt});
    if(response.error) throw new Error(frame.id+' '+response.error);
    observations.push({id:frame.id,scenario:frame.scenario,expected:frame.expected,title:frame.title,
      sha256:frame.hash,seconds:frame.seconds,ocr:readouts.get(frame.hash)||'',caption:response.text,
      backend:response.backend,elapsedMs:response.elapsedMs});
    console.log(i+1+'/'+frames.length+' '+frame.id+' '+response.elapsedMs+' ms');
  }
  const results=await page.evaluate(async({guides,observations})=>{
    const {buildProcessGraph}=await import('/src/workflow/index.js');
    const {decideVideoStage}=await import('/src/decision/index.ts');
    const {matchStageText}=await import('/src/matching.ts');
    const graphs=Object.fromEntries(Object.entries(guides).map(([name,text])=>
      [name,buildProcessGraph([{id:name,name,blocks:[{page:1,text}]}])]));
    return observations.map(item=>{
      const graph=graphs[item.scenario];
      if(graph.stages[item.expected-1]?.title!==item.title) throw new Error('Stage mapping mismatch '+item.id);
      const index=id=>id?graph.stages.findIndex(s=>s.id===id)+1:null;
      const visual=decideVideoStage(graph,{text:'',caption:item.caption,seconds:item.seconds});
      const fused=decideVideoStage(graph,{text:item.ocr,caption:item.caption,seconds:item.seconds});
      const legacy=matchStageText(graph,item.caption);
      const textLegacy=matchStageText(graph,item.ocr+' '+item.caption);
      const {ocr,...display}=item;
      return {...display,captionOnly:index(visual.stageId),captionAndNativeOCR:index(fused.stageId),
        legacyCaption:index(legacy?.stageId),legacyCombined:index(textLegacy?.stageId),
        reason:visual.reason,candidates:visual.candidates};
    });
  },{guides,observations});
  const metrics={};
  for(const method of ['captionOnly','captionAndNativeOCR','legacyCaption','legacyCombined']) {
    const correct=results.filter(v=>v[method]===v.expected).length;
    const incorrect=results.filter(v=>v[method]!==null && v[method]!==v.expected).length;
    metrics[method]={cases:results.length,correct,wrong:incorrect,abstained:results.length-correct-incorrect};
  }
  const times=results.slice(1).map(r=>r.elapsedMs).sort((a,b)=>a-b);
  const output={model:MODEL_ID,revision:MODEL_REVISION,transformers:TRANSFORMERS_VERSION,ort:ORT_VERSION,
    browser:browser.version(),cpu:cpus()[0].model,gpu,prompt,maxTokens:24,frameCount:results.length,
    firstMs:results[0].elapsedMs,warmMedianMs:times[Math.floor(times.length*.5)],warmP95Ms:times[Math.ceil(times.length*.95)-1],
    weightGetCount:requests.filter(path=>path.endsWith('.onnx')).length,forbidden,
    nativeOcrEngine:nativeOcr.ocrEngine||null,metrics,observations:results};
  if(forbidden.length) throw new Error('Unexpected browser network request.');
  await writeFile(args.output,JSON.stringify(output,null,2)+'\n');
  console.log(JSON.stringify({metrics,cold:output.firstMs,warmMedianMs:output.warmMedianMs,warmP95Ms:output.warmP95Ms}));
} finally {
  await browser?.close();
  if(server.listening) await new Promise(done=>server.close(done));
}
