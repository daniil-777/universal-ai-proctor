import type { DocumentGuide, DocumentSource, ImportOptions, ImportProgress, processDocuments } from '../collection.ts';
import { localAssets, type OcrLanguage } from '../formats/types.ts';
import { assessStageReadiness, type ProcessGraph } from '../workflow/index.js';
import { decideVideoStage } from '../decision/index.ts';
import { matchReference } from '../decision/reference.ts';
import {digestHex} from '../digest.ts';
import { EvidenceCache } from './cache.ts';
import { WorkerLane } from './lane.ts';
import { planDocumentPage, selectedPassages, type PageProposal, type PageTask, type ReadingMethod } from './pageEvidence.ts';

export { planDocumentPage, selectedPassages };
export type { PageProposal, PageTask, ReadingMethod };
export type BrowserBackend = 'auto'|'webgpu'|'wasm';
export type ModelPolicy = 'auto'|'off'|'requested';
export type ModelProgress = {phase:'loading'|'generating';file?:string;loaded?:number;total?:number;backend?:'webgpu'|'wasm'};
export interface PageReading {
  proposals:PageProposal[]; method:ReadingMethod; reason:string; unresolved:number;
  backend?:'webgpu'|'wasm'; deferred?:boolean; elapsedMs:number;
}
type Generation = {text:string;backend:'webgpu'|'wasm';elapsedMs:number};
type ModelOptions = {signal?:AbortSignal;policy?:ModelPolicy;onProgress?:(event:ModelProgress)=>void};
type FrameContext = NonNullable<Parameters<typeof decideVideoStage>[2]>;
export interface BrowserOptions {
  assetBase?:string; backend?:BrowserBackend; idleMs?:number;
  /** Supply a worker factory for an application with its own worker build or Content Security Policy. */
  workerFactory?:(kind:'documents'|'semantic')=>Worker;
}

function workerFor(kind:'documents'|'semantic') {
  return kind === 'documents'
    ? new Worker(new URL('./documents.worker.js',import.meta.url),{type:'module',name:'cueveris-documents'})
    : new Worker(new URL('./semantic.worker.js',import.meta.url),{type:'module',name:'cueveris-browser-model'});
}

type DeviceHints = {deviceMemory?:number;connection?:{saveData?:boolean}};
export function modelPolicyReason(policy:ModelPolicy='auto', device:DeviceHints = globalThis.navigator as DeviceHints ?? {}) {
  if (policy === 'off') return 'Advanced reading is off.';
  if (policy === 'auto' && device.connection?.saveData) return 'Data saver is active. Request advanced reading to load the browser model.';
  if (policy === 'auto' && device.deviceMemory !== undefined && device.deviceMemory <= 2) return 'This browser reports limited memory. You can request the advanced reading.';
  return '';
}

async function semanticKey(prompt:string,image?:Blob) {
  if (!image) return prompt;
  if (!['image/jpeg','image/png','image/webp'].includes(image.type) || !image.size || image.size > 8*1024*1024) throw new Error('Use a local JPEG, PNG or WebP preview up to 8 MiB.');
  return prompt+'\n'+await digestHex(new Uint8Array(await image.arrayBuffer()));
}

/** A tab-scoped service. Classical routing runs immediately. OCR and generation occupy separate
 * serial workers so loading a model never blocks file selection, video seeking or source review. */
export function createBrowserDocumentEngine(config:BrowserOptions={}) {
  const make=config.workerFactory ?? workerFor;
  const documents=new WorkerLane(()=>make('documents'),config.idleMs ?? 90_000);
  const semantic=new WorkerLane(()=>make('semantic'),config.idleMs ?? 120_000);
  const generations=new EvidenceCache<Generation>(24,180_000);
  // Separate graph objects (including an edited guide) have independent calibration.
  let referenceBank=new WeakMap<ProcessGraph,{stageId:string;features:number[]}[]>();
  const assetBase=()=>localAssets(config.assetBase);
  let disposed=false;
  function active(signal?:AbortSignal) {
    if (disposed || signal?.aborted) throw new DOMException('Document operation canceled.','AbortError');
  }
  async function generate(prompt:string,image:Blob|undefined,maxTokens:number,options:ModelOptions) {
    active(options.signal);
    const key=await semanticKey(prompt,image);
    active(options.signal);
    const existing=generations.get(key);
    if (existing) return existing;
    const value=await semantic.run<Generation>({assetBase:assetBase(),request:{prompt,image,maxTokens,backend:config.backend || 'auto'}},
      {signal:options.signal,progress:p=>options.onProgress?.(p as ModelProgress)});
    active(options.signal);
    if (value.text.trim()) generations.set(key,value,2*(key.length+value.text.length));
    return value;
  }
  const importDocuments = (files:readonly File[],options:ImportOptions={}) => {
    active(options.signal);
    const {onProgress,signal,previous,...settings}=options;
    return documents.run<Awaited<ReturnType<typeof processDocuments>>>({operation:'import',files,previous,
      settings:{...settings,assetBase:assetBase()}},{signal,progress:p=>onProgress?.(p as ImportProgress)});
  };
  const readFrame = (frame:Blob,language:OcrLanguage='eng',signal?:AbortSignal)=>{
    active(signal);
    return documents.run<string>({operation:'frame',frame,settings:{assetBase:assetBase(),language}}, {signal});
  };
  const describeReference=(frame:Blob,signal?:AbortSignal)=>documents.run<number[]|null>({operation:'reference',frame},{signal});
  async function addStageReference(graph:ProcessGraph,stageId:string,image:Blob,signal?:AbortSignal) {
    active(signal);
    if (!graph.stages.some(s=>s.id===stageId)) throw new Error('Select a stage in this guide.');
    const features=await describeReference(image,signal);
    active(signal);
    if (!features) throw new Error('Choose a photo with visible detail for this stage.');
    const samples=referenceBank.get(graph) || [];
    if(samples.filter(s=>s.stageId===stageId).length>=4 || samples.length>=40) throw new Error('This guide supports four reference photos per stage and 40 in total.');
    samples.push({stageId,features});referenceBank.set(graph,samples);
  }
  function clearStageReferences(graph:ProcessGraph,stageId?:string) {
    if(stageId) referenceBank.set(graph,(referenceBank.get(graph)||[]).filter(s=>s.stageId!==stageId));
    else referenceBank.delete(graph);
  }
  function stageReferenceCounts(graph:ProcessGraph):Record<string,number> {
    const counts:Record<string,number>=Object.create(null);
    for(const sample of referenceBank.get(graph)||[]) counts[sample.stageId]=(counts[sample.stageId]||0)+1;
    return counts;
  }
  async function reviewPage(source:DocumentSource,page:number,task:PageTask,options:ModelOptions & {
    graph?:ProcessGraph;image?:Blob;remaining?:boolean;
  }={}):Promise<PageReading> {
    active(options.signal);
    const start=performance.now();
    if (!Number.isInteger(page) || page<1 || page>source.pages) throw new Error('Select a page in this source.');
    const plan=planDocumentPage(source,page,task,options.graph);
    const result=(proposals:PageProposal[],reason:string,backend?:Generation['backend']):PageReading=>({
      proposals,method:proposals[0]?.method ?? 'abstained',reason,unresolved:plan.unresolved.length,backend,elapsedMs:performance.now()-start
    });
    if (!options.remaining && !plan.needsModel) return result(plan.supported,plan.reason);
    const limited=modelPolicyReason(options.policy);
    if (limited) return {...result(options.remaining?[]:plan.supported,limited),deferred:options.policy!=='off'};
    if (task==='figure') {
      if (!options.image) return result(plan.supported,'Open a page image to interpret the figure.');
      let answer:Generation;
      try { answer=await generate('Describe the main visible objects or action in this image in one short sentence. Only describe what is visible.',options.image,24,options); }
      catch(error) {
        if (error instanceof Error && error.name==='InsufficientVisualEvidenceError') return result([],error.message);
        throw error;
      }
      const quote=answer.text.trim().slice(0,480);
      return result(quote ? [{method:'browser-model',quote}]:[], 'Compare the visual description with the original page.',answer.backend);
    }
    if (!plan.unresolved.length) return result(options.remaining?[]:plan.supported,plan.reason);
    const choices=plan.unresolved.map(c=>c.id+'. '+c.quote).join('\n');
    const answer=await generate('Which numbered sentences describe a person or machine carrying out a work action? Skip background, examples and opening hours. Reply with only the matching numbers separated by commas, or 0.\n'+choices,undefined,12,options);
    return result(selectedPassages(plan,answer.text),'Selected source sentences retain their original conditions and wording.',answer.backend);
  }
  async function judgeFrame(graph:ProcessGraph,observation:{text:string;seconds:number;image?:Blob},context:FrameContext={},options:ModelOptions={}) {
    active(options.signal);
    const direct=decideVideoStage(graph,observation,context);
    if (direct.stageId || !observation.image || !direct.mayUseVisualEvidence) return direct;
    const samples=referenceBank.get(graph);
    if (samples?.length) {
      const features=await describeReference(observation.image,options.signal);
      if (!features) return {...direct,reason:'The frame has too little detail to compare with the reference photos.'};
      const match=matchReference(samples,features);
      if (match) {
        const stage=assessStageReadiness(graph,context.completedIds).find(s=>s.stageId===match.stageId);
        const gate=stage && !stage.eligible && stage.status!=='complete' ? ' '+stage.reasons.join(' ') : '';
        return {stageId:match.stageId,method:'reference' as const,cue:'Operator-labelled reference photo',
          candidates:[{stageId:match.stageId,score:match.similarity}],
          reason:'The scene resembles a reference photo supplied for this stage. Check the visible work before confirming.'+gate};
      }
    }
    if (modelPolicyReason(options.policy)) return direct;
    try {
      const answer=await generate('Describe the visible action and distinctive objects in this video frame in one short sentence.',observation.image,24,options);
      return decideVideoStage(graph,{text:observation.text,caption:answer.text,seconds:observation.seconds},context);
    } catch (error) {
      active(options.signal);
      const detail=error instanceof Error ? error.message : 'The browser could not interpret the image.';
      if (error instanceof Error && error.name==='InsufficientVisualEvidenceError') return {...direct,reason:detail};
      return {...direct,reason:direct.reason + ' Visual reading unavailable. ' + detail};
    }
  }
  return {importDocuments,readFrame,reviewPage,judgeFrame,addStageReference,clearStageReferences,stageReferenceCounts,
    dispose() { disposed=true; documents.dispose(); semantic.dispose(); generations.clear(); referenceBank=new WeakMap(); }};
}
export type BrowserDocumentEngine=ReturnType<typeof createBrowserDocumentEngine>;
