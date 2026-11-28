/** A repeatable geometry stress test with unambiguous origin IDs and repeated labels. */
import {classifyFieldLabel,extractDocumentFields} from '../src/fields/index.ts';
const blocks=[],expected=new Set();
for(let page=1;page<=4;page++)for(let row=0;row<48;row++)for(let col=0;col<3;col++){
  const x=.018+.33*col,y=.015+.020*row,id=[page,row,col].join('-');
  const label=['Rack code:','Operator:','Lot number:'][col];
  const value=['R-'+row,'M. Vale',String(42+row).padStart(6,'0')][col];
  const block=(suffix,text,bbox)=>({id:id+suffix,text,bbox,page,kind:'text',method:'native'});
  blocks.push(block('k',label,[x,y,x+.10,y+.014]),block('v',value,[x+.12,y,x+.21,y+.014]));
  expected.add(id+'k/'+id+'v');
}
const source={name:'dense.pdf',id:'form',pages:4,bytes:0,warnings:[],blocks};
const runs=[];
for(let round=0;round<6;round++){
  let calls=0;const start=performance.now();
  const fields=extractDocumentFields(source,undefined,label=>{calls++;return classifyFieldLabel(label);});
  const correct=fields.filter(f=>expected.has(f.labelBlockId+'/'+f.valueBlockId)).length;
  runs.push({ms:+(performance.now()-start).toFixed(2),classifierCalls:calls,correct,extracted:fields.length});
}
console.log(JSON.stringify({blocks:blocks.length,gold:expected.size,warmup:runs.shift(),runs},null,2));
