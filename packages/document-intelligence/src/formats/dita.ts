import {DOMParser, type Element as XmlElement} from '@xmldom/xmldom';
import {checkSignal, SourceBuilder} from './types.ts';

const children=(n:XmlElement)=>Array.from(n.childNodes).filter((c):c is XmlElement=>c.nodeType===1);
const text=(n:XmlElement)=> (n.textContent || '').replace(/\s+/gu,' ').trim();

/** A DITA task declares its own procedure boundaries. Read only local command
 * content. A key or content reference needs its publishing map to resolve it. */
export function readDita(source:string,out:SourceBuilder,signal?:AbortSignal){
  if(/<!ENTITY\b|<!DOCTYPE[^>]*\[/iu.test(source))throw new Error('Entity declarations are unsupported in DITA tasks.');
  // DITA editors usually save a standards identifier here. Strip that declaration
  // before parsing so the XML reader has no external DTD or catalog to resolve.
  const local=source.replace(/<!DOCTYPE\s+[\w:.-]+\s+(?:PUBLIC\s+(?:"[^"]*"|'[^']*')\s+)?(?:(?:SYSTEM\s+)?(?:"[^"]*"|'[^']*'))\s*>/iu,'');
  const root=new DOMParser({onError(level){if(level!=='warning')throw new Error('The DITA task XML is malformed.');}})
    .parseFromString(local,'application/xml').documentElement;
  if(!root)throw new Error('The DITA file contains no document element.');
  const tasks=root.localName==='task'?[root]:Array.from(root.getElementsByTagName('task'));
  if(!tasks.length)out.warn('This DITA topic contains no task steps.');
  for(const task of tasks){
    const body=children(task).find(e=>e.localName==='taskbody');
    if(!body)continue;
    const prereq=children(body).find(e=>e.localName==='prereq');
    const prerequisite=prereq && text(prereq);
    for(const group of children(body)){
      if(!['steps','steps-unordered'].includes(group.localName || ''))continue;
      let ordinal=0;
      for(const step of children(group)){
        if(step.localName!=='step')continue;
        checkSignal(signal);ordinal++;
        if(out.full){out.warn('The text limit was reached. Later DITA stages need review.');return;}
        const parts=children(step),cmd=parts.find(e=>e.localName==='cmd');
        const command=cmd && text(cmd);
        if(!command){out.warn('A task command has no local text. Consult its publishing map or source.');continue;}
        out.add({page:1,kind:'list',method:'native',role:'procedure-step',text:command,
          ...(group.localName==='steps' && {stepNumber:ordinal})});
        if(prerequisite && (ordinal===1 || group.localName==='steps-unordered'))
          out.add({page:1,kind:'text',method:'native',role:'procedure-prerequisite',text:prerequisite});
        for(const detail of parts){
          if(detail.localName==='substeps'){
            for(const sub of children(detail))for(const item of children(sub)){
              if(item.localName==='cmd' || item.localName==='stepresult')out.add({page:1,kind:'text',method:'native',
                role:item.localName==='cmd'?'procedure-detail':'procedure-check',text:text(item)});
            }
          }else if(detail.localName==='stepresult'){
            out.add({page:1,kind:'text',method:'native',role:'procedure-check',text:text(detail)});
          }else if (['choices','choicetable'].includes(detail.localName || '')) {
            out.native(1,text(detail),'caption');
            out.warn('This task includes alternative choices. Check the cited source before selecting a route.');
          }
        }
      }
    }
  }
}
