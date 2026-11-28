import { alignedAmounts, inlineAmount, isAmountLabel } from './receipt.ts';
import { linkBoxes, type LabelType } from './geometry.ts';
import type { DocumentBlock, DocumentSource } from '../collection.ts';
import { classifyFieldLabel, type FieldKind, type FieldLabel } from './labels.ts';
export { classifyFieldLabel, trainFieldClassifier, fieldExamples } from './labels.ts';
export type { FieldKind, FieldLabel } from './labels.ts';

export interface DocumentField {
  kind: FieldKind|'other';
  label: string;
  value: string;
  sourceId: string;
  page: number;
  labelBlockId: string;
  valueBlockId: string;
  layout: 'inline'|'table'|'aligned'|'stacked'|'widget';
  method: FieldLabel['method']|'printed-label';
  reviewReason?: 'vertical-layout'|'uncertain-ocr'|'missing-label'|'printed-on-form';
}
type Classifier = (label:string)=>FieldLabel|undefined;
const inline = /^(.{2,55}?)(?:\s*[:：=]\s*|\s*\.{3,}\s*)(\S.*)$/u;
const printed = {kind:'other',method:'printed-label'} as const;
function looksLikeLabel(text:string) {
  return text.length<=54 && text.trim().split(/\s+/u).length<=6 && /^\p{L}[\p{L}\p{N}\s\-()/’'.,&#%]+[?:：]?$/u.test(text.trim());
}

/** Raw values retain punctuation, leading zeroes and units. OCR pairing needs two
 * aligned boxes on the same page. Ambiguous neighbours remain unassigned. */
export function analyzeDocumentFields(source:DocumentSource, options:{page?:number;classify?:Classifier;includePrintedLabels?:boolean}={}) {
  const {page,classify=classifyFieldLabel,includePrintedLabels=true}=options;
  const fields:DocumentField[]=[];
  const reviewCandidates:DocumentField[]=[];
  // In a designed PDF form, footnotes and printed examples often resemble filled
  // values. The template identifies the actual saved controls across all its pages.
  const hasPdfControls=source.blocks.some(b=>b.formField && (b.formField.origin==='pdf' || (!b.formField.origin && /\.pdf$/iu.test(source.name))));
  const pages=new Map<number,DocumentBlock[]>();
  for (const block of source.blocks) {
    if (page!==undefined && block.page!==page) continue;
    if (block.method==='ocr' && (block.confidence??0)<.65) continue;
    if (!pages.has(block.page)) pages.set(block.page,[]);
    pages.get(block.page)!.push(block);
  }
  type Detected = LabelType|undefined;
  // Values repeat across dense forms and record tables. Scope the memo to this call
  // so operator-specific classifier configuration and source lifetimes stay isolated.
  const labels=new Map<string,FieldLabel|undefined>();
  function lookup(label:string) {
    if (!labels.has(label)) labels.set(label,classify(label));
    return labels.get(label);
  }
  const recognize=(label:string,explicit:boolean):Detected=>lookup(label) ?? (includePrintedLabels && explicit && looksLikeLabel(label) ? printed : undefined);
  function pair(label:string,value:string,a:DocumentBlock,b:DocumentBlock,layout:DocumentField['layout'],type:Detected=lookup(label)) {
    if (!type || !value.trim()) return;
    const uncertain=[a,b].some(block=>block.method==='ocr' && (block.confidence??0)<.8);
    let reviewReason:DocumentField['reviewReason'];
    if(a.formField?.labelSource==='machine-id') reviewReason='missing-label';
    else if(hasPdfControls && layout!=='widget' && b.method!=='operator') reviewReason='printed-on-form';
    else if(uncertain) reviewReason='uncertain-ocr';
    else if(layout==='stacked') reviewReason='vertical-layout';
    const target=reviewReason ? reviewCandidates : fields;
    target.push({...type,label:label.trim(),value:value.trim(),layout,sourceId:source.id,page:a.page,
      labelBlockId:a.id,valueBlockId:b.id,...(reviewReason && {reviewReason})});
  }
  for (const blocks of pages.values()) {
    let header:{block:DocumentBlock;labels:readonly string[];kinds:(FieldLabel|undefined)[]}|undefined;
    const loose:DocumentBlock[]=[];
    for (const block of blocks) {
      if (block.formField) {
        const {label,value}=block.formField;
        pair(label,value,block,block,'widget',lookup(label) ?? (includePrintedLabels ? printed : undefined));
        header=undefined;continue;
      }
      const cells=block.cells;
      if (cells && cells.length>=2) {
        const kinds=cells.map(lookup);
        if (kinds.filter(Boolean).length>=2 && kinds.filter(Boolean).length/cells.length>=.6) {header={block,labels:cells,kinds};continue;}
        if (header && cells.length===header.labels.length) {
          const schema=header;
          cells.forEach((value,i)=>{if (schema.kinds[i]) pair(schema.labels[i],value,schema.block,block,'table',schema.kinds[i]);});
        } else if (cells.length===2) pair(cells[0],cells[1],block,block,'table',kinds[0]);
        continue;
      }
      header=undefined;
      const amount = includePrintedLabels && inlineAmount(block.text);
      if (amount) {
        pair(amount.label, amount.value, block, block, 'inline', printed);
        continue;
      }
      const match=inline.exec(block.text.trim());
      if (match && !/^(?:https?|file|mailto|ftp)$/iu.test(match[1].trim())) {
        pair(match[1],match[2],block,block,'inline',recognize(match[1],true));
        continue;
      }
      if (block.bbox) loose.push(block);
    }
    const linkedAmounts = includePrintedLabels ? alignedAmounts(loose) : [];
    const used = new Set<DocumentBlock>(linkedAmounts.flatMap(({label,value})=>[label,value]));
    for (const {label,value} of linkedAmounts) pair(label.text, value.text, label, value, 'aligned', printed);
    const remaining=loose.filter(b=>!used.has(b) && !(includePrintedLabels && isAmountLabel(b.text)));
    for(const {label,value,type,layout} of linkBoxes(remaining,text=>recognize(text,/[?:：]\s*$/u.test(text)))) {
      pair(label.text,value.text,label,value,layout,type);
    }
  }
  return {fields,reviewCandidates};
}

/** Extract routine fields. analyzeDocumentFields also returns vertically adjacent
 * label/value candidates for source review. A candidate never becomes a stage. */
export function extractDocumentFields(source:DocumentSource,page?:number,classify:Classifier=classifyFieldLabel,includePrintedLabels=true):DocumentField[] {
  return analyzeDocumentFields(source,{page,classify,includePrintedLabels}).fields;
}
