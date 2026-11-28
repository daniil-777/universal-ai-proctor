/** Read authored captions from the static XFA template of a hybrid PDF. No form
 * scripts, datasets, external resources or XFA layout engine are evaluated. */
import {DOMParser,type Element as XmlElement} from '@xmldom/xmldom';
import {READER_LIMITS,checkSignal} from './types.ts';

type Entry={path:string[];label:string;source:'caption'|'accessibility'};
type Labels=Map<string,Entry[]>;
const child=(el:XmlElement,name:string)=>Array.from(el.childNodes).find((n):n is XmlElement=>n.nodeType===1 && (n as XmlElement).localName===name);
const words=(el:XmlElement|undefined)=>(el?.textContent || '').replace(/\s+/gu,' ').trim();
export function templateLabels(xml:string):Labels {
  if(/<!\s*(?:ENTITY|DOCTYPE)\b/iu.test(xml))throw new Error('Unsupported template declaration.');
  const root=new DOMParser({onError(level){if(level!=='warning')throw new Error('Invalid form template.');}}).parseFromString(xml,'application/xml');
  const result:Labels=new Map();
  for(const el of Array.from(root.getElementsByTagNameNS('*','field')).slice(0,READER_LIMITS.blocks)){
    const leaf=el.getAttribute('name');
    if(!leaf)continue;
    const captionNode=child(el,'caption');
    const caption=words(captionNode && child(captionNode,'value'));
    const assist=child(el,'assist');
    const label=caption || (assist && (words(child(assist,'toolTip')) || words(child(assist,'speak'))));
    if(!label || label.length>READER_LIMITS.lineChars)continue;
    const path=[leaf];
    for(let n=el.parentNode;n?.nodeType===1;n=n.parentNode){
      const ancestor=n as XmlElement;
      if(ancestor.localName==='subform' || ancestor.localName==='exclGroup'){
        const name=ancestor.getAttribute('name');if(name)path.unshift(name);
      }
    }
    const list=result.get(leaf) || [];
    list.push({path,label,source:caption?'caption':'accessibility'});result.set(leaf,list);
  }
  return result;
}
export function findTemplateLabel(fields:Labels,name:string){
  const path=name.split('.').map(part=>part.replace(/\[\d+\]$/u,''));
  const choices=fields.get(path.at(-1) || '') || [];
  const scored=choices.map(entry=>{
    let depth=0;
    while(depth<path.length && depth<entry.path.length && path.at(-depth-1)===entry.path.at(-depth-1))depth++;
    return {entry,depth};
  }).sort((a,b)=>b.depth-a.depth);
  const best=scored[0];
  if(!best || scored.some(c=>c.depth===best.depth && c.entry.label!==best.entry.label))return;
  return best.entry;
}
async function packet(bytes:Uint8Array,compressed:boolean,signal?:AbortSignal){
  if(bytes.length>READER_LIMITS.xmlBytes)throw new Error('The form template exceeds the local limit.');
  let data=bytes;
  if(compressed){
    const stream=new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    const reader=stream.getReader(),chunks:Uint8Array[]= [];
    let size=0;
    try{
      while(true){
        checkSignal(signal);
        const {value,done}=await reader.read();if(done)break;
        size+=value.length;
        if(size>READER_LIMITS.xmlBytes)throw new Error('The expanded form template exceeds the local limit.');
        chunks.push(value);
      }
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    data=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
  }
  const encoding=data[0]===0xff && data[1]===0xfe ? 'utf-16le' : data[0]===0xfe && data[1]===0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding,{fatal:true}).decode(data);
}
export async function readTemplateLabels(bytes:Uint8Array,signal?:AbortSignal):Promise<Labels>{
  checkSignal(signal);
  const {PDFDocument,PDFDict,PDFName,PDFArray,PDFRawStream,PDFString,PDFHexString}=await import('pdf-lib');
  const pdf=await PDFDocument.load(bytes,{updateMetadata:false});
  checkSignal(signal);
  const form=pdf.catalog.lookupMaybe(PDFName.of('AcroForm'),PDFDict);
  const xfa=form?.lookup(PDFName.of('XFA'));
  let template=xfa instanceof PDFRawStream ? xfa : undefined;
  if(xfa instanceof PDFArray){
    for(let i=0;i+1<xfa.size() && i<256;i+=2){
      const name=xfa.lookup(i);
      if((name instanceof PDFString || name instanceof PDFHexString) && name.decodeText()==='template'){
        template=xfa.lookupMaybe(i+1,PDFRawStream);break;
      }
    }
  }
  if(!template)return new Map();
  let filter=template.dict.lookup(PDFName.of('Filter'));
  if(filter instanceof PDFArray && filter.size()===1)filter=filter.lookup(0);
  if(filter && String(filter)!=='/FlateDecode')return new Map();
  return templateLabels(await packet(template.getContents(),!!filter,signal));
}
