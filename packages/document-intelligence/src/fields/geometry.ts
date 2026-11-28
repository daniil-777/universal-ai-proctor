import type { DocumentBlock } from '../collection.ts';
import type { FieldLabel } from './labels.ts';

export type LabelType = FieldLabel | {kind:'other';method:'printed-label'};
export type GeometricLink = { label:DocumentBlock; value:DocumentBlock; type:LabelType; layout:'aligned'|'stacked' };
type Placed = {block:DocumentBlock; left:number;top:number;right:number;bottom:number; type?:LabelType};
type Choice = {label:Placed;value:Placed;score:number;layout:GeometricLink['layout']};

const bandSize = 48;
const band = (y:number)=>Math.max(0, Math.min(bandSize-1, Math.floor(y*bandSize)));
const centerY = (p:Placed)=>(p.top+p.bottom)/2;

/** Each label nominates one value. Resolve competing nominations by geometry, so
 * reader emission order cannot assign a distant label to a nearer label's answer. */
export function linkBoxes(blocks:DocumentBlock[], classify:(text:string)=>LabelType|undefined):GeometricLink[] {
  const bands:Placed[][]=Array.from({length:bandSize},()=>[]);
  const labels:Placed[]=[];
  for(const block of blocks){
    const box=block.bbox;
    if(!box || box.length!==4 || !box.every(Number.isFinite))continue;
    const [left,top,right,bottom]=box;
    if(right<=left || bottom<=top)continue;
    const item:Placed={block,left,top,right,bottom,type:classify(block.text)};
    bands[band(centerY(item))].push(item);
    if(item.type)labels.push(item);
  }
  const nominations=new Map<Placed,Choice[]>();
  for(const label of labels){
    const k=band(centerY(label));
    let candidates:Choice[]=[];
    let nextLabelLeft = Infinity;
    for(let row=Math.max(0,k-1);row<=Math.min(bandSize-1,k+1);row++){
      for(const value of bands[row]){
        const dx=value.left-label.right;
        const overlap=Math.min(label.bottom,value.bottom)-Math.max(label.top,value.top);
        if(dx<-.004 || dx>.28 || overlap<.55*Math.min(label.bottom-label.top,value.bottom-value.top))continue;
        if(value.type) {
          if(value!==label)nextLabelLeft=Math.min(nextLabelLeft,value.left);
          continue;
        }
        candidates.push({label,value,score:dx+.5*Math.abs(centerY(value)-centerY(label)),layout:'aligned'});
      }
    }
    // A printed label between the two boxes is a column boundary.
    candidates=candidates.filter(choice=>choice.value.left<nextLabelLeft);
    // A label printed above its answer is common in boxed forms. Reserve this
    // fallback for a narrow, left-aligned column directly underneath the label.
    if(!candidates.length){
      const height=label.bottom-label.top;
      const limit=Math.min(.045,Math.max(.014,height*1.4));
      for(let row=band(label.bottom);row<=band(label.bottom+limit+height);row++){
        for(const value of bands[row]){
          if(value.type)continue;
          const gap=value.top-label.bottom, indent=Math.abs(value.left-label.left);
          if(gap<-.002 || gap>limit || indent>Math.min(.022,Math.max(.009,height)) ||
            value.left>=label.right || value.right<=label.left || value.bottom-value.top>height*2.2)continue;
          candidates.push({label,value,score:gap+indent+.025,layout:'stacked'});
        }
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    const [first,second]=candidates;
    if(!first)continue;
    const margin=first.layout==='aligned' ? .035 : .012;
    if(second && second.score-first.score<margin)continue;
    if(!nominations.has(first.value))nominations.set(first.value,[]);
    nominations.get(first.value)!.push(first);
  }
  const pairs:GeometricLink[]=[];
  for(const nominated of nominations.values()){
    // A tentative stacked pair never displaces direct same-line evidence.
    const aligned=nominated.filter(choice=>choice.layout==='aligned');
    const choices=aligned.length ? aligned : nominated;
    choices.sort((a,b)=>a.score-b.score);
    const [first,second]=choices;
    if(second && second.score-first.score<.012)continue;
    pairs.push({label:first.label.block,value:first.value.block,type:first.label.type!,layout:first.layout});
  }
  return pairs;
}
