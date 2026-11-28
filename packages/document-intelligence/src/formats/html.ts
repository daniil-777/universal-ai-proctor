import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { checkSignal, SourceBuilder } from './types.ts';

type Node = DefaultTreeAdapterMap['childNode'];
type Element = DefaultTreeAdapterMap['element'];
const element = (n:Node):n is Element => 'tagName' in n;
const attr = (e:Element, name:string) => e.attrs.find(a=>a.name===name)?.value;
const hidden = (e:Element) => ['script','style','template','head','noscript'].includes(e.tagName) ||
  attr(e,'hidden')!==undefined || attr(e,'aria-hidden')==='true' || /(?:^|;)\s*display\s*:\s*none\b/i.test(attr(e,'style') || '');
function content(node:Element, skipLists=false):string {
  const stack=[...node.childNodes].reverse(),parts:string[]=[];
  while(stack.length) {
    const n=stack.pop()!;
    if(n.nodeName==='#text' && 'value' in n) parts.push(n.value);
    else if(element(n) && !hidden(n) && !['input','select','textarea'].includes(n.tagName) &&
      !(skipLists && ['ol','ul'].includes(n.tagName))){
      if(n.tagName==='br')parts.push(' ');
      for(let i=n.childNodes.length-1;i>=0;i--)stack.push(n.childNodes[i]);
    }
  }
  return parts.join('').replace(/\s+/gu,' ').trim();
}
function ancestor(e:Element,test:(p:Element)=>boolean) {
  for(let n=e.parentNode;n && 'tagName' in n;n=n.parentNode)if(test(n))return n;
}
function selection(e:Element):string {
  if(e.tagName==='textarea')return content(e);
  if(e.tagName==='select'){
    const options:Element[]=[];
    for(const child of e.childNodes)if(element(child)){
      if(child.tagName==='option')options.push(child);
      if(child.tagName==='optgroup')for(const opt of child.childNodes)if(element(opt)&&opt.tagName==='option')options.push(opt);
    }
    const chosen=options.filter(opt=>attr(opt,'selected')!==undefined);
    if(!chosen.length && attr(e,'multiple')===undefined && options.length)chosen.push(options[0]);
    return chosen.map(opt=>attr(opt,'label') || content(opt)).filter(Boolean).join(', ');
  }
  const type=(attr(e,'type') || 'text').toLowerCase();
  if(['hidden','password','file','submit','reset','button','image'].includes(type))return '';
  if(type==='radio' || type==='checkbox'){
    if(attr(e,'checked')===undefined)return '';
    return attr(e,'value') || 'Checked';
  }
  return attr(e,'value') || '';
}

/** Parse inert HTML5 offline. Native associations take precedence over positional
 * guesses. Placeholders, hidden controls and executable markup supply no values. */
export function readHtml(source:string,out:SourceBuilder,signal?:AbortSignal){
  const tree=parse(source),elements:Element[]=[],stack:Node[]=[...tree.childNodes].reverse();
  const ids=new Map<string,Element>(),labels=new Map<string,string>();
  while(stack.length){
    checkSignal(signal);
    const n=stack.pop()!;
    if(!element(n)||hidden(n))continue;
    if(elements.length>=60_000)throw new Error('Split this HTML document into smaller sections.');
    elements.push(n);
    const id=attr(n,'id');
    if(id && !ids.has(id))ids.set(id,n);
    const control=attr(n,'for');
    if(n.tagName==='label' && control){
      const label=content(n);
      if(label)labels.set(control,[labels.get(control),label].filter(Boolean).join(' '));
    }
    for(let i=n.childNodes.length-1;i>=0;i--)stack.push(n.childNodes[i]);
  }
  const next=new Map<Element,number>(),ordinals=new Map<Element,string>();
  const lastTerm=new Map<Element,string>();
  const field=(label:string,value:string)=>{
    if(label && value)out.add({page:1,kind:'text',method:'native',role:'form-field',text:label+': '+value,formField:{label,value,origin:'html'}});
  };
  for(const e of elements){
    checkSignal(signal);
    if(out.full){out.warn('The text limit was reached. Later HTML content needs review.');break;}
    const tag=e.tagName,parent=e.parentNode;
    if(['input','textarea','select'].includes(tag)){
      const wrapped=ancestor(e,p=>p.tagName==='label');
      const refs=(attr(e,'aria-labelledby') || '').split(/\s+/).map(id=>ids.get(id)).filter((v):v is Element=>!!v);
      const label=refs.map(el=>content(el)).join(' ') || attr(e,'aria-label') || labels.get(attr(e,'id') || '') || (wrapped && content(wrapped));
      if(label)field(label.trim(),selection(e).trim());
    }else if(tag==='dt' || tag==='dd'){
      const dl=ancestor(e,p=>p.tagName==='dl');
      if(dl && tag==='dt')lastTerm.set(dl,content(e));
      if(dl && tag==='dd')field(lastTerm.get(dl)||'',content(e));
    }else if(tag==='tr'){
      const cells=e.childNodes.filter((n):n is Element=>element(n)&&['th','td'].includes(n.tagName));
      const values=cells.map(c=>content(c));
      if(cells.length===2 && cells[0].tagName==='th' && cells[1].tagName==='td' && attr(cells[0],'scope')==='row')field(values[0],values[1]);
      else out.native(1,values.join('\t'),'table',values);
    }else if(/^(?:h[1-6]|p|li|figcaption)$/u.test(tag)){
      if(ancestor(e,p=>['td','th','dt','dd','label','figcaption'].includes(p.tagName) || (p.tagName==='li' && tag!=='li')))continue;
      let text=content(e,true);
      if(tag==='li' && parent && 'tagName' in parent && parent.tagName==='ol'){
        const reverse=attr(parent,'reversed')!==undefined;
        const start=attr(parent,'start') ?? (reverse ? parent.childNodes.filter(n=>element(n)&&n.tagName==='li').length : 1);
        const count=Number(attr(e,'value') ?? next.get(parent) ?? start);
        if(Number.isSafeInteger(count)){
          const outer=ancestor(e,p=>p.tagName==='li');
          const prefix=outer && ordinals.get(outer);
          const index=(prefix ? prefix+'.' : '')+count;
          ordinals.set(e,index);next.set(parent,count+(reverse?-1:1));text=index+'. '+text;
        }
      }
      out.native(1,text,tag.startsWith('h')?'heading':tag==='li'?'list':tag==='figcaption'?'caption':undefined);
    }
  }
}
