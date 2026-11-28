import type { DocumentBlock, DocumentSource } from '../collection.ts';
import type { ProcessGraph } from '../workflow/index.js';
import { actionPhrase, fieldLine, isConstraint, isMetadata, stageHeading, unmark } from '../workflow/language.js';
import { narrativeActivity } from '../workflow/activity.js';

export type PageTask = 'passages' | 'figure';
export type ReadingMethod = 'structure' | 'activity' | 'ocr' | 'diagram' | 'browser-model' | 'abstained';
export interface PageProposal { quote:string; blockId?:string; method:ReadingMethod }
export interface PagePlan {
  supported: PageProposal[];
  unresolved: {id:number;blockId:string;quote:string}[];
  needsModel:boolean;
  reason:string;
}
const segmenter = new Intl.Segmenter(undefined,{granularity:'sentence'});
const background = /\b(?:desk|office|station|building|facility|store)\s+(?:opens|closes|is staffed)\s+(?:at|from|during|on)\b|^(?:revision|document id|copyright|figure\s+\d+|page \d+)\b/iu;

function sentences(block:DocumentBlock) {
  if (!block.text.trim() || block.text.length > 6_000) return [];
  return Array.from(segmenter.segment(block.text),s=>s.segment.trim()).filter(Boolean);
}
function adequate(block:DocumentBlock) {
  return block.method !== 'ocr' || (block.confidence ?? 0) >= .75;
}

/** Route a page using its original source blocks. Every text option retains a verbatim sentence. */
export function planDocumentPage(source:DocumentSource, page:number, task:PageTask, graph?:ProcessGraph):PagePlan {
  const blocks = source.blocks.filter(b=>b.page === page);
  const supported:PageProposal[] = [], unresolved: PagePlan['unresolved'] = [];
  const seen = new Set<string>(), witnessed = new Set<string>();
  for (const stage of graph?.stages ?? []) {
    for (const c of [...(stage.evidence.actions ?? []), ...(stage.evidence.step ?? [])]) {
      if (c.sourceId === source.id && c.page === page) witnessed.add(c.blockId);
    }
  }
  const add = (block:DocumentBlock,quote:string,method:ReadingMethod) => {
    const key = block.id+'\n'+quote;
    if (seen.has(key) || supported.length >= 12) return;
    seen.add(key); supported.push({blockId:block.id,quote,method});
  };
  for (const block of blocks) {
    if (supported.length >= 12 && unresolved.length >= 12) break;
    if (!adequate(block)) continue;
    // Tables need their schema. The graph has already associated actions with the exact physical row.
    if (block.kind === 'table' || block.cells) {
      if (witnessed.has(block.id)) add(block,block.text,'structure');
      continue;
    }
    if (block.kind === 'diagram' && /(?:-+>|[→➜⟶])/u.test(block.text)) {
      add(block,block.text,'diagram'); continue;
    }
    for (const quote of sentences(block)) {
      if (quote.length > 1200 || background.test(quote) || isMetadata(quote)) continue;
      const clean = unmark(quote), field = fieldLine(clean);
      const direct = stageHeading(clean) || block.role === 'activity' || field?.name === 'actions' || actionPhrase(clean) || isConstraint(clean);
      if (direct || (!field && !background.test(clean) && narrativeActivity(clean))) {
        add(block,quote,block.method === 'ocr' ? 'ocr' : direct ? 'structure' : 'activity');
      } else if (!field && clean.length >= 22 && clean.length <= 700 && clean.split(/\s+/u).length >= 5 && unresolved.length < 12) {
        unresolved.push({id:unresolved.length+1,blockId:block.id,quote});
      }
    }
  }
  const needsModel = !supported.length && (task === 'figure' || unresolved.length > 0);
  const reason = supported.length ? 'The source contains legible instructions or directed connections.'
    : needsModel ? task === 'figure' ? 'The image needs visual interpretation.' : 'These sentences have no explicit action structure.'
    : 'This page contains no supported action or reviewable passage.';
  return {supported,unresolved,needsModel,reason};
}

/** The decoder selects source sentence numbers. It has no channel for writing or shortening an action. */
export function selectedPassages(plan:PagePlan, answer:string):PageProposal[] {
  const normalized = answer.trim().replace(/^\s*(?:ids?|sentences?)\s*:\s*/iu,'').replace(/^\[|\]$/gu,'');
  if (!/^\d+(?:\s*[,;]\s*\d+)*[.]?$/u.test(normalized)) return [];
  const ids = new Set((normalized.match(/\d+/g) ?? []).map(Number));
  return plan.unresolved.filter(p=>ids.has(p.id)).slice(0,5).map(({blockId,quote})=>({blockId,quote,method:'browser-model'}));
}
