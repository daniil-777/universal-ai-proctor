/** Paired workcard rendering challenge. Each operation has the same gold readings in
 * four formats. Gold answers are kept in the scorer and never sent with the input. */
import {chromium} from 'playwright-core';
import {exportGuide} from './app-export.mjs';
const tasks=[
  ['Align the projector','Check the white point','Record the display profile'],
  ['Inspect the crate','Pad the corners','Seal the closure'],
  ['Attach the pressure gauge','Read the dial','Log the result'],
  ['Clean the lens','Mount the filter','Check the focus'],
  ['Prepare the counter','Count the parts','Verify the total'],
  ['Fit the probe','Measure the gap','Save the reading'],
];
const people=['Mara Cole','Nora West','Rita Lane','Sara Lake','Lara Hale','Tara Bell'];
const formats=['text','html','png','jpeg'];
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
function metric(expected,found) {
  const remaining=new Map();
  for(const x of expected)remaining.set(x,(remaining.get(x)||0)+1);
  let correct=0;
  for(const x of found){const n=remaining.get(x)||0;if(n){correct++;remaining.set(x,n-1);}}
  return {gold:expected.length,extracted:found.length,correct};
}
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const renderer=await browser.newPage(),results=[];
 for(const format of formats){
  const cards=[];
  for(const [i,stages] of tasks.entries()){
   const fields=[['Lot number',String(456+i*27).padStart(6,'0')],['Operator',people[i]],
     ['Duration',String(12+i)+' min'],['Station code','P-'+(24+i)],['Quantity',String(32+i)]];
   const lines=[...fields.map(([k,v])=>k+': '+v),'',...stages.map((s,j)=>'Step '+(j+1)+' — '+s)];
   let buffer, mimeType;
   if(format==='text'){buffer=Buffer.from(lines.join('\n'));mimeType='text/plain';}
   else if(format==='html'){
    buffer=Buffer.from('<!doctype html><title>Workcard</title><form>'+
      fields.map(([k,v],j)=>j%3===0?'<label for="f'+j+'">'+k+'</label><input value="'+v+'" id="f'+j+'">':
        j%3===1?'<label>'+k+' <textarea>'+v+'</textarea></label>':'<select aria-label="'+k+'"><option selected>'+v+'</option></select>').join('')+
      '</form>'+stages.map((s,j)=>'<h2>Step '+(j+1)+' — '+s+'</h2>').join(''));mimeType='text/html';
   }else{
    const data=await renderer.evaluate(({lines,format,i})=>{
      const c=document.createElement('canvas');c.width=1120;c.height=850;const x=c.getContext('2d');
      x.fillStyle=format==='jpeg'?'#efece6':'white';x.fillRect(0,0,c.width,c.height);
      x.translate(58,70);if(format==='jpeg')x.rotate((i%3-1)*.012);
      x.fillStyle='#202020';x.font=(i%2?'30px Georgia':'30px Arial');
      for(const [row,line] of lines.entries())x.fillText(line,0,row*67);
      return c.toDataURL(format==='jpeg'?'image/jpeg':'image/png',.78).split(',')[1];
    },{lines,format,i});
    buffer=Buffer.from(data,'base64');mimeType='image/'+format;
   }
   const name='workcard-'+(i+1)+'.'+(format==='text'?'txt':format);
   cards.push({name,stages,fields,file:{name,mimeType,buffer}});
  }
  // Process individually so one workcard cannot merge a stage with another source.
  for(const card of cards){
   const guide=await exportGuide(browser,[card.file]);
   const titles=guide.graph.stages.map(s=>norm(s.title));
   const expected=card.stages.map(norm),key=(k,v)=>JSON.stringify([norm(k),norm(v)]);
   results.push({format,card:card.name,stages:metric(expected,titles),ordered:titles.length===expected.length&&titles.every((t,i)=>t===expected[i]),
    fields:metric(card.fields.map(([k,v])=>key(k,v)),guide.documentFields.map(f=>key(f.label,f.value))),
    reviewCandidates:(guide.fieldReviewCandidates||[]).length});
  }
 }
 console.log(JSON.stringify({browser:browser.version(),design:'Six authored procedures in four renderings. Exact normalized stage title and field pair. One-to-one matching. Original punctuation and leading zeroes count.',results},null,2));
}finally{await browser.close();}
