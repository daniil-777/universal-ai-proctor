/** Compatibility entry for browser consumers. New integrations should share a browser engine per tab. */
import {createBrowserDocumentEngine} from './browser/index.ts';
import type {DocumentSource} from './collection.ts';
import type {ProcessGraph} from './workflow/index.js';
let engine:ReturnType<typeof createBrowserDocumentEngine> | undefined;
const reader=()=>engine ??= createBrowserDocumentEngine();
function imageBlob(image:string) {
  const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z\d+/]+=*)$/u.exec(image);
  if (!match || image.length>1_500_000) throw new Error('Choose a smaller local image.');
  return new Blob([Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0))],{type:match[1]});
}
export async function findActionPassages(source:DocumentSource,page:number,signal?:AbortSignal) {
  return (await reader().reviewPage(source,page,'passages',{signal})).proposals.filter(p=>p.blockId).map(p=>({blockId:p.blockId!,quote:p.quote}));
}
export async function readFigure(image:string,signal?:AbortSignal) {
  const source:DocumentSource={id:'figure',name:'figure.png',pages:1,bytes:0,blocks:[],warnings:[]};
  return (await reader().reviewPage(source,1,'figure',{image:imageBlob(image),signal})).proposals[0]?.quote ?? '';
}
export async function suggestFrameStage(graph:ProcessGraph,image:string,signal?:AbortSignal) {
  const result=await reader().judgeFrame(graph,{image:imageBlob(image),text:'',seconds:0},{},{signal});
  return result.stageId ? {stageId:result.stageId,cue:result.cue} : null;
}
