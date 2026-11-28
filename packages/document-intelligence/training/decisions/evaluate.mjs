/** Offline retrieval experiment. Labels are read only after all methods decide. Node >=24. */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { buildProcessGraph } from '../../src/workflow/index.js';
import { matchStageText } from '../../src/matching.ts';
import { decideWithOptions, decideVideoStage } from '../../src/decision/index.ts';

const {values: args} = parseArgs({options: {
  'scenario-root': {type:'string'}, 'frame-ocr': {type:'string'}, output: {type:'string'},
}});
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const controlled = read(new URL('./controlled.json', import.meta.url));
const blind = read(new URL('./held-out.json', import.meta.url));
const steps = ['legacy', 'weighted-exact', 'weighted-char', 'weighted-char-temporal'];
const methods = {
  legacy: (g,o) => matchStageText(g,[o.text,o.caption].filter(Boolean).join(' '))?.stageId ?? null,
  'weighted-exact': (g,o,c) => decideWithOptions(g,o,c,{fuzzy:false,temporal:false}).stageId,
  'weighted-char': (g,o,c) => decideWithOptions(g,o,c,{fuzzy:true,temporal:false}).stageId,
  'weighted-char-temporal': (g,o,c) => decideVideoStage(g,o,c).stageId,
};
const rows=[];
function graphFrom(id, text) {
  return buildProcessGraph([{id, name:id, blocks:[{id:'instructions',page:1,kind:'text',text}]}]);
}
function evaluate(group, id, graph, observation, expected, tag, contexts={}) {
  const choices = {};
  for (const method of steps) choices[method] = methods[method](graph,observation,contexts[method] || {});
  const indices = Object.fromEntries(Object.entries(choices).map(([name, choice]) =>
    [name, choice ? graph.stages.findIndex(s=>s.id===choice)+1 : null]));
  rows.push({group, id, tag, expected, predicted:indices});
  return choices;
}
function aggregate(cases, method) {
  const num = (fn) => cases.filter(r=>fn(r.expected,r.predicted[method])).length;
  const labeled = num(e=>e!==null);
  const correctStage = num((e,p)=>e!==null && p===e);
  const wrongStage = num((e,p)=>p!==null && e!==p);
  const missedStage = num((e,p)=>e!==null && p===null);
  const correctAbstention = num((e,p)=>e===null && p===null);
  const rounded = (a,b) => b ? +(a/b).toFixed(4) : null;
  return {count:cases.length, labeled, correctStage, wrongStage, missedStage, correctAbstention,
    precision:rounded(correctStage,correctStage+wrongStage), recall:rounded(correctStage,labeled),
    coverage:rounded(correctStage+wrongStage,cases.length)};
}

for(const [split, fixtures] of [['controlled', controlled], ['heldOut', blind]]) for(const subject of fixtures) {
  const guide=subject.guide.map(([title,tools,actions,criteria],i)=>
    'Step '+(i+1)+': '+title+'\nTools: '+tools+'\nActions: '+actions+'\nCriteria: '+criteria).join('\n');
  const graph=graphFrom(subject.id, guide);
  if(graph.stages.length!==subject.guide.length) throw new Error(subject.id+' guide did not parse.');
  subject.observations.forEach((s,i)=>evaluate(split,subject.id+'/'+s.id,graph,
    {text:s.text||'',caption:s.caption||'',seconds:i*10},s.stage,s.tag));
}
const stationPath=fileURLToPath(new URL('../../examples/label-station/',import.meta.url));
const station=graphFrom('label-station',readFileSync(join(stationPath,'work-instruction.md'),'utf8'));
// Fixed observation sequences test continuation, switches, rewind, repeated timestamps and absent evidence.
const sequence=read(new URL('./serial.json',import.meta.url));
for(const track of sequence) {
  const history={};
  for(const item of track.observations) {
    const contexts=Object.fromEntries(steps.map(method=>[method,{previous:history[method],completedIds:
      (item.completed||[]).map(n=>station.stages[n-1].id)}]));
    const matches=evaluate('serial',track.id+'/'+item.id,station,
      {text:item.text||'',caption:item.caption,seconds:item.seconds},item.stage,item.tag,contexts);
    for(const method of steps) history[method]=matches[method] ? {stageId:matches[method],seconds:item.seconds} : undefined;
  }
}
// Two actual decoded frames provide a small positive control for frame OCR with legible printed labels.
const temp=mkdtempSync(join(tmpdir(),'cueveris-decision-'));
try {
  for (const [n,t] of [[1,.65],[2,2.65]]) {
    const dest=join(temp,'station-'+n+'.png');
    execFileSync('ffmpeg',['-v','error','-ss',String(t),'-i',join(stationPath,'stations.webm'),'-frames:v','1',dest],{stdio:'pipe'});
    const text=execFileSync('tesseract',[dest,'stdout','-l','eng','--psm','11'],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
    evaluate('cardVideo','station-'+n,station,{text,seconds:t},n,'real-decoding');
  }
} finally {rmSync(temp,{recursive:true,force:true});}

const metadata={};
if (args['scenario-root'] || args['frame-ocr']) {
  if (!args['scenario-root'] || !args['frame-ocr']) throw new Error('Provide both scenario-root and frame-ocr.');
  const root=args['scenario-root'], bank=read(join(root,'qa/recognition-question-bank.json'));
  const stored=read(join(root,'qa/model-astra-frozen-results.json')), frameData=read(args['frame-ocr']);
  const graphs=new Map(bank.scenarios.map(s=>[s.id,graphFrom(s.id,readFileSync(join(root,s.guidance_file),'utf8'))]));
  const captured=new Map(frameData.frames.map(f=>[f.id,f]));
  const captions=new Map(stored.results.map(r=>[r.id,r.guardian?.observation?.summary||'']));
  Object.assign(metadata,{ocr:frameData.ocrEngine,frameHashes:frameData.frames.map(f=>f.frameHash),
    captionSource:stored.model,captionContext:stored.protocol});
  for(const item of bank.cases.filter(c=>c.channel==='stage')) {
    const graph=graphs.get(item.scenario_id), expected=Number(item.expected_step_id.slice(1)), frame=captured.get(item.id);
    if(!frame || !graph || graph.stages[expected-1]?.title!==item.expected_step_name) throw new Error('Invalid evidence or label mapping for '+item.id);
    const caption=captions.get(item.id)||'';
    evaluate('realOCR',item.id,graph,{text:frame.text,seconds:frame.seconds},expected,item.scenario_id);
    evaluate('archivedCaptions',item.id,graph,{text:'',caption,seconds:frame.seconds},expected,item.scenario_id);
    evaluate('archivedCaptionsAndOCR',item.id,graph,{text:frame.text,caption,seconds:frame.seconds},expected,item.scenario_id);
  }
}
const summary={}, breakdown={};
for(const group of new Set(rows.map(r=>r.group))) {
  const members=rows.filter(r=>r.group===group);
  summary[group]=Object.fromEntries(steps.map(m=>[m,aggregate(members,m)]));
  breakdown[group]=Object.fromEntries([...new Set(members.map(r=>r.tag))].map(tag=>
    [tag,aggregate(members.filter(r=>r.tag===tag),'weighted-char-temporal')]));
}
const stressGuide=Array.from({length:100},(_,i)=>
  'Stage: Inspect assembly K'+(100+i)+'\nCriteria: Code K'+(100+i)+' appears on the assembly plate.').join('\n');
const stress=graphFrom('timing',stressGuide);
if(stress.stages.length!==100) throw new Error('Timing guide did not parse.');
const observation={text:'Code K139 on the assembly plate',caption:'The K139 code on the assembly plate is legible.',seconds:3.5};
function timed(fn,n) {
  const samples=[];
  for(let i=0;i<n;i++) {const t=performance.now(); fn(); samples.push(performance.now()-t);}
  samples.sort((a,b)=>a-b);
  return {medianMs:+samples[Math.floor(n*.5)].toFixed(3),p95Ms:+samples[Math.min(n-1,Math.ceil(n*.95)-1)].toFixed(3)};
}
const cold=Array.from({length:24},()=>structuredClone(stress));
const coldTime=timed(()=>decideVideoStage(cold.pop(),observation),cold.length);
decideVideoStage(stress,observation);
const warmTime=timed(()=>decideVideoStage(stress,observation),200);
const baseline=timed(()=>methods.legacy(stress,observation),200);
const output={summary,breakdown,metadata,latency:{environment:process.version+' '+process.platform+' '+process.arch,
  stages:stress.stages.length,coldN:24,warmN:200,cold:coldTime,warm:warmTime,legacy:baseline},cases:rows};
if(args.output) writeFileSync(args.output,JSON.stringify(output,null,2)+'\n');
for(const [group,table] of Object.entries(summary)) {
  console.log(group);
  for(const [name,m] of Object.entries(table)) console.log(name,m.correctStage,m.wrongStage,m.missedStage,m.correctAbstention);
}
console.log('Latency',output.latency);
