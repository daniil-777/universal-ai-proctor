/** Browser-first, sequential ingestion. Only extracted evidence and the graph leave this function. */
import { digestHex, reviewId } from './digest.ts';
import { EvidenceCache } from './browser/cache.ts';
import { createDocumentReader } from './formats/index.ts';
import type { ExtractedDocument, ExtractOptions } from './formats/types.ts';
import { READER_LIMITS, checkSignal } from './formats/types.ts';
import { buildProcessGraph } from './workflow/index.js';
import type { ProcessGraph, WorkflowBlock } from './workflow/index.js';
import type { DocumentKeyFindings } from './findings/types.ts';
import {
  analyzeDocumentPipeline,
  type PipelineDiagnosticsSummary,
} from './pipeline/intelligence.ts';

import { COLLECTION_LIMITS } from './limits.ts';
export { COLLECTION_LIMITS };
export interface DocumentBlock extends WorkflowBlock {
  id: string;
  page: number;
  kind: string;
  method: string;
  /** Preserved when an operator corrects the reading. */
  originalText?: string;
  derivedFrom?: { method: "local-model" | "source-evidence" | "browser-model"; blockId?: string; quote: string };
}
export interface DocumentSource {
  id: string;
  name: string;
  bytes: number;
  pages: number;
  blocks: DocumentBlock[];
  warnings: string[];
}
export interface DocumentGuide {
  version: 1;
  sources: DocumentSource[];
  graph: ProcessGraph;
  /** Grounded 8-section Key Findings & Proctor Supervision Brief synthesized across Layers 1–5. */
  keyFindings?: DocumentKeyFindings;
  /** Compact structuredClone-safe telemetry across cascade routing, ML core, and faithfulness. */
  pipelineDiagnostics?: PipelineDiagnosticsSummary;
}
export interface ImportNotice { name: string; message: string }
export type ImportProgress = { name: string; index: number; total: number; page?: number; pages?: number; phase: 'reading' | 'recognizing' | 'extracted' | 'structuring' | 'ready'; blocks?: number; stages?: {id:string;title:string}[] };
export type ImportOptions = Omit<ExtractOptions, 'onProgress'> & { previous?: DocumentGuide; onProgress?: (progress: ImportProgress) => void };

export function assembleGuide(sources: DocumentSource[]): DocumentGuide {
  const baseGuide: DocumentGuide = { version: 1, sources, graph: buildProcessGraph(sources) };
  const { keyFindings, diagnostics } = analyzeDocumentPipeline(baseGuide);
  return {
    ...baseGuide,
    keyFindings,
    pipelineDiagnostics: diagnostics,
  };
}

function usage(sources: DocumentSource[]) {
  return sources.reduce((total, source) => ({
    bytes: total.bytes + source.bytes,
    blocks: total.blocks + source.blocks.length,
    characters: total.characters + source.blocks.reduce((sum, block) => sum + block.text.length, 0),
  }), { bytes: 0, blocks: 0, characters: 0 });
}

type SessionOptions = Omit<ExtractOptions, 'signal' | 'onProgress'>;
type BatchOptions = Pick<ImportOptions, 'signal' | 'onProgress' | 'previous'>;
type Reader = ReturnType<typeof createDocumentReader>;

/** A session pins the OCR language and adapter. Await operations in order, then dispose it. */
export function createDocumentSession(settings: SessionOptions = {}) {
  let reader: Reader | undefined;
  let progress: ExtractOptions['onProgress'];
  let busy = false;
  const lifetime = new AbortController();
  const sourcesCache = new EvidenceCache<ExtractedDocument>(5, 1_500_000);
  const frames = new EvidenceCache<string>(12, 48_000);

  function closeReader() { reader?.dispose(); reader = undefined; }
  function getReader() {
    return reader ??= createDocumentReader({...settings, onProgress: page => progress?.(page)});
  }
  async function run<T>(signal:AbortSignal | undefined, work:(active:AbortSignal)=>Promise<T>) {
    const active = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
    checkSignal(active);
    if (busy) throw new Error('Await the current operation before using this document session again.');
    busy = true;
    active.addEventListener('abort', closeReader, {once:true});
    try { const result = await work(active); checkSignal(active); return result; }
    finally { active.removeEventListener('abort', closeReader); progress = undefined; busy = false; }
  }
  return {
    process(files:readonly File[], options: BatchOptions = {}) {
      return run(options.signal, async active => {
        const sources = [...(options.previous?.sources ?? [])], notices: ImportNotice[] = [];
        const added: {id:string; index:number}[] = [];
        const ids = new Set(sources.map(source => source.id)), retained = usage(sources);
        const selection = files.slice(0, COLLECTION_LIMITS.files);
        if (selection.length < files.length) notices.push({name:'Selection',message:'Only the first 12 files in this selection were read.'});
        for (const [index,file] of selection.entries()) {
          checkSignal(active);
          const position = {name:file.name,index:index+1,total:selection.length};
          try {
            if (sources.length >= COLLECTION_LIMITS.files) throw new Error('A guide holds up to 12 sources.');
            if (!file.size) throw new Error('This file is empty.');
            if (file.size > READER_LIMITS.bytes) throw new Error('The file exceeds the 24 MiB document limit.');
            options.onProgress?.({...position,phase:'reading'});
            // Hash the same bytes we parse. Even a repeated filename can have entirely different contents.
            const bytes = new Uint8Array(await file.arrayBuffer()), id = await digestHex(bytes);
            checkSignal(active);
            if (ids.has(id)) throw new Error('These file contents are already in this guide.');
            if (retained.bytes + file.size > COLLECTION_LIMITS.bytes) throw new Error('The documents exceed the 64 MiB collection limit.');
            const suffix = /\.[a-z0-9]+$/iu.exec(file.name)?.[0].toLowerCase() || '';
            const key = id + '/' + suffix + '/' + file.type;
            progress = page => options.onProgress?.({...position,...page});
            let result = sourcesCache.get(key);
            if (!result) {
              result = await getReader().read(file, bytes);
              checkSignal(active);
              const weight = result.blocks.reduce((n,b) => n + b.text.length*2 + 160 + (b.cells || []).reduce((v,c) => v + c.length*2,0), 0);
              // Warnings can be caused by a missing asset that becomes available on a later attempt.
              if (!result.warnings.length) sourcesCache.set(key,result,weight);
            }
            const count = result.blocks.reduce((n,b) => n+b.text.length,0);
            if (retained.blocks + result.blocks.length > COLLECTION_LIMITS.blocks || retained.characters + count > COLLECTION_LIMITS.characters) throw new Error('This source exceeds the remaining guide capacity. Split it or remove another source.');
            const blocks = result.blocks.map((b,i) => ({...b,id:'b'+(i+1),...(b.bbox && {bbox:[...b.bbox]}),
              ...(b.cells && {cells:[...b.cells]}),...(b.formField && {formField:{...b.formField}})}));
            sources.push({id,name:file.name,bytes:file.size,pages:result.pages,blocks,warnings:[...result.warnings]});
            ids.add(id); retained.bytes += file.size; retained.blocks += blocks.length; retained.characters += count;
            added.push({id,index});
            options.onProgress?.({...position,phase:'extracted',blocks:blocks.length,pages:result.pages});
          } catch (error) {
            checkSignal(active);
            notices.push({name:file.name,message:error instanceof Error ? error.message : String(error)});
          }
        }
        checkSignal(active);
        const position = {name: selection.length === 1 ? selection[0].name : 'Document collection',index:selection.length,total:selection.length};
        let guide = options.previous;
        if (added.length || !guide) {
          options.onProgress?.({...position,phase:'structuring',blocks:retained.blocks});
          guide = assembleGuide(sources);
        }
        options.onProgress?.({...position,phase:'ready',blocks:retained.blocks,stages:guide.graph.stages.map(({id,title})=>({id,title}))});
        return {guide,added,notices};
      });
    },
    readFrame(frame:Blob, signal?:AbortSignal) {
      return run(signal, async active => {
        if (!frame.size || frame.size > READER_LIMITS.bytes) throw new Error('The video frame is empty or exceeds the image limit.');
        const bytes = new Uint8Array(await frame.arrayBuffer()), key = await digestHex(bytes);
        checkSignal(active);
        const cached = frames.get(key);
        if (cached !== undefined) return cached;
        const source = await getReader().read(new File([frame],'frame.jpg',{type:frame.type || 'image/jpeg'}),bytes,'frame');
        const text = source.blocks.filter(b => b.method === 'ocr' && (b.confidence ?? 0) >= .65).map(b=>b.text).join(' ').slice(0,12_000);
        checkSignal(active);
        if (!source.warnings.length || text) frames.set(key,text,text.length*2);
        return text;
      });
    },
    dispose() { lifetime.abort(); closeReader(); sourcesCache.clear(); frames.clear(); }
  };
}

/** One-shot convenience API. Reuse createDocumentSession for consecutive imports or video frames. */
export async function processDocuments(files: readonly File[], options: ImportOptions = {}) {
  const session = createDocumentSession(options);
  try { return await session.process(files, options); }
  finally { session.dispose(); }
}

/** Retain the original evidence alongside a correction. The graph is rebuilt as one transaction. */
export function correctBlock(guide: DocumentGuide, sourceId: string, blockId: string | null, page: number, text: string, proposal?: DocumentBlock['derivedFrom']): DocumentGuide {
  const source = guide.sources.find(item => item.id === sourceId);
  if (!source || !Number.isInteger(page) || page < 1 || page > Math.min(source.pages, READER_LIMITS.pages)) {
    throw new Error('Select a source page within the reading limit.');
  }
  const previous = blockId === null ? undefined : source.blocks.find(block => block.id === blockId && block.page === page);
  if (blockId !== null && !previous) throw new Error('This source block has changed.');
  const cells = previous?.cells ? text.split('\t').map(cell => cell.trim()) : undefined;
  if (cells && cells.length !== previous?.cells?.length) throw new Error('Preserve the tab separators between the source columns.');
  const value = cells ? cells.join('\t') : text.trim();
  if (!value.trim() || value.length > READER_LIMITS.lineChars) throw new Error('Enter between 1 and 6,000 characters.');
  let formField;
  if (previous?.formField) {
    const label = previous.formField.label, prefix = label + ': ';
    if (!value.startsWith(prefix) || !value.slice(prefix.length).trim()) throw new Error('Keep the printed field label and enter its reviewed value.');
    formField = {...previous.formField,label,value:value.slice(prefix.length)};
  }
  const retained = usage(guide.sources);
  if (retained.characters + value.length - (previous?.text.length ?? 0) > COLLECTION_LIMITS.characters ||
      (!previous && retained.blocks >= COLLECTION_LIMITS.blocks)) throw new Error('The guide has reached its capacity.');
  const parent = proposal?.blockId && source.blocks.find(block => block.id === proposal.blockId && block.page === page && block.text.includes(proposal.quote));
  if (proposal && (proposal.quote.length > READER_LIMITS.lineChars || (proposal.blockId && !parent))) throw new Error('This proposal no longer matches its source page.');
  const bbox = previous?.bbox || (parent && parent.bbox);
  const derivedFrom = proposal ?? previous?.derivedFrom;
  // Keep the original table columns and native node role when replacing a reading.
  // Dropping them can silently remove a prerequisite or detach the following work instructions.
  const replacement: DocumentBlock = {
    id: previous?.id ?? reviewId(), page, text: value, kind: previous?.kind ?? 'text', method: 'operator',
    standalone: previous ? previous.standalone ?? previous.method === 'operator' : true,
    originalText: previous?.originalText ?? previous?.text ?? '',
    ...(cells && {cells}), ...(formField && {formField}), ...(previous?.role && {role: previous.role}),
    ...(previous?.stepNumber && {stepNumber:previous.stepNumber}),
    ...(bbox && {bbox}), ...(derivedFrom && {derivedFrom}),
  };
  const blocks = previous ? source.blocks.map(block => block.id === previous.id ? replacement : block) : [...source.blocks, replacement];
  return assembleGuide(guide.sources.map(item => item.id === sourceId ? { ...source, blocks } : item));
}
