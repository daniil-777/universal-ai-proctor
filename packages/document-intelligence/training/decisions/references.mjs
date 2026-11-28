/** Local reference matching on frozen natural footage and a separate rendered viewport. */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {parseArgs} from 'node:util';
import {describeReferencePixels,matchReference} from '../../src/decision/reference.ts';
const {values:args}=parseArgs({options:{'evaluation-root':{type:'string'},output:{type:'string'}}});
if(!args['evaluation-root']||!args.output) throw new Error('Pass the Cueveris --evaluation-root and --output.');
const root=args['evaluation-root'], natural=join(root,'open-video-scenarios');
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const caselist=json(join(natural,'qa/recognition-question-bank.json')).cases.filter(x=>x.channel==='stage');
const pack=new Map(json(join(natural,'qa/adaptive-v2-frame-pack.json')).cases.map(c=>[c.id,c.frames]));
function color(rgba) {
  const bins=new Array(64).fill(0);
  for(let i=0;i<rgba.length;i+=4) bins[(rgba[i]>>6)*16+(rgba[i+1]>>6)*4+(rgba[i+2]>>6)]++;
  return bins.map(v=>v/(rgba.length/4));
}
const intersection=(a,b)=>a.reduce((v,x,i)=>v+Math.min(b[i],x),0);
const similarity=(a,b)=>1-Math.sqrt(a.reduce((v,x,i)=>v+(x-b[i])**2,0)/2);
const cache=new Map(), featureTimes=[];
function loadImage(path,expected) {
  if(cache.has(path)) return cache.get(path);
  const bytes=readFileSync(path);
  const hash=createHash('sha256').update(bytes).digest('hex');
  if(expected && expected!==hash) throw new Error('Frozen image changed '+path);
  const rgb=execFileSync('ffmpeg',['-v','error','-i','pipe:0','-vf','scale=128:128:flags=area',
    '-frames:v','1','-pix_fmt','rgba','-f','rawvideo','pipe:1'],{input:bytes});
  const pixels=new Uint8ClampedArray(rgb.buffer,rgb.byteOffset,rgb.byteLength);
  const start=performance.now(), features=describeReferencePixels(pixels,128,128);
  featureTimes.push(performance.now()-start);
  const result={features,color:color(pixels),hash};
  cache.set(path,result);return result;
}
const scoreTimes=[], rows=[];
function evaluate(group,id,source,gallery,query,expected) {
  const candidates=gallery.filter(s=>s.features);
  const scores=key=>candidates.map(s=>({stageId:s.stageId,score:key==='color'?intersection(s.color,query.color):
    query.features?similarity(s.features,query.features):0})).sort((a,b)=>b.score-a.score);
  const colors=scores('color'),spatial=scores('features');
  const nearest=sorted=>sorted[0]?.score>0 && sorted[0].score>(sorted[1]?.score||0)+1e-8?sorted[0].stageId:null;
  // A conventional histogram 1-NN baseline and the same absolute/margin/ratio
  // thresholds applied to histogram-intersection scores. Its scale is independent.
  const c=colors[0],next=colors[1]?.score||0;
  const guarded=c&&c.score>=.78&&c.score-next>=.045&&1-c.score<=.72*(1-next)?c.stageId:null;
  const time=performance.now();
  const match=query.features?matchReference(candidates,query.features):null;
  scoreTimes.push(performance.now()-time);
  rows.push({group,id,source,expected,identicalReference:gallery.some(s=>s.hash===query.hash),
    predicted:{colorNearest:nearest(colors),colorGuarded:guarded,spatialNearest:query.features?nearest(spatial):null,reference:match?.stageId??null},
    winningSimilarity:match?.similarity??null,runnerUp:match?.runnerUp??null});
}
const seconds=t=>t.split(':').reduce((sum,n)=>sum*60+Number(n),0);
const naturalCases=[];
for(const c of caselist) {
  const frozen=pack.get(c.id).filter(f=>f.timestamp_s<=c.timestamp_s+.05).sort((a,b)=>a.timestamp_s-b.timestamp_s);
  const query=frozen.at(-1);
  const eligible=frozen.filter(f=>c.guide_time_window.some(w=>f.timestamp_s>=seconds(w.start)-.05 && f.timestamp_s<=seconds(w.end)+.05));
  const far=eligible.find(f=>query.timestamp_s-f.timestamp_s>=2);
  const near=eligible.filter(f=>query.timestamp_s-f.timestamp_s>=.5).at(-1);
  const get=f=>f?loadImage(join(natural,f.file),f.sha256):null;
  naturalCases.push({id:c.id,scenario:c.scenario_id,stageId:c.expected_step_id,query:get(query),
    far:get(far),near:get(near),refDelta:far?query.timestamp_s-far.timestamp_s:null});
}
const scenarios=[...new Set(naturalCases.map(c=>c.scenario))];
for(const kind of ['near','far']) {
  const galleries=new Map(scenarios.map(s=>[s,naturalCases.filter(c=>c.scenario===s&&c[kind])
    .map(c=>({...c[kind],stageId:c.stageId}))]));
  for(const c of naturalCases) {
    const gallery=galleries.get(c.scenario);
    evaluate('natural-'+kind,c.id,c.scenario,gallery,c.query,c.stageId);
    if(kind==='far') {
      const foreign=scenarios[(scenarios.indexOf(c.scenario)+1)%scenarios.length];
      evaluate('foreign-source',c.id,c.scenario,galleries.get(foreign),c.query,null);
    }
  }
}
// Two independently encoded synthetic viewports show the same scripted artwork.
// The scene facts are documented in evaluation/dataset.json, sampled at 2 FPS.
const card=(direction,frame)=>loadImage(join(root,'assets','packaging-'+direction+'-'+frame+'.jpg'));
for(const source of ['landscape','portrait']) {
  const other=source==='landscape'?'portrait':'landscape';
  const gallery=[1,5,9].map((n,i)=>({...card(source,n),stageId:'S'+(i+1)}));
  for(const [n,expected] of [[1,'S1'],[2,'S1'],[5,'S2'],[6,'S2'],[9,'S3'],[10,'S3'],[13,null]])
    evaluate('separate-rendered-viewport',source+'-to-'+other+'-'+n,other,gallery,card(other,n),expected);
}
const summary={};
for(const group of [...new Set(rows.map(r=>r.group)),'natural-far-distinct-bytes']) {
  const selected=rows.filter(r=>group==='natural-far-distinct-bytes'?r.group==='natural-far'&&!r.identicalReference:r.group===group);
  summary[group]={};
  for(const method of ['colorNearest','colorGuarded','spatialNearest','reference']) {
    const classified=selected.filter(c=>c.predicted[method]!==null), correct=classified.filter(c=>c.expected===c.predicted[method]).length;
    summary[group][method]={n:selected.length,correct,wrong:classified.length-correct,
      missed:selected.filter(c=>c.expected!==null&&c.predicted[method]===null).length,
      correctlyRejected:selected.filter(c=>c.expected===null&&c.predicted[method]===null).length};
  }
}
function time(samples) {
  const s=[...samples].sort((a,b)=>a-b);return {n:s.length,median:+s[Math.floor(s.length*.5)].toFixed(3),p95:+s[Math.ceil(s.length*.95)-1].toFixed(3)};
}
const output={method:'one operator-labeled sample per observed stage',dimensions:370,
  imageConditions:'Same source camera for natural positives. Foreign-source negatives rotate to a different video gallery.',
  registeredFar:naturalCases.filter(c=>c.far).length,registeredNear:naturalCases.filter(c=>c.near).length,
  exactDuplicates:naturalCases.filter(c=>c.far&&c.far.hash===c.query.hash).length,
  frameSeparations:naturalCases.map(c=>({id:c.id,seconds:c.refDelta})),summary,
  timingMs:{descriptor:time(featureTimes),matcher:time(scoreTimes)},cases:rows};
writeFileSync(args.output,JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({summary,far:output.registeredFar,near:output.registeredNear,exactDuplicates:output.exactDuplicates,timing:output.timingMs}));
