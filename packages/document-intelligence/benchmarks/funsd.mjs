/** Evaluate form geometry on an official FUNSD split. Reads the authors' ZIP locally.
 * Gold text and bounding boxes isolate linking from OCR. Entity type and links are used only for scoring.
 * Usage: node benchmarks/funsd.mjs /path/to/dataset.zip [testing|training] */
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync,strFromU8} from 'fflate';
import {analyzeDocumentFields,classifyFieldLabel} from '../src/fields/index.ts';
const bytes=await readFile(process.argv[2]);
const split=process.argv[3] || 'testing';
if(!['testing','training'].includes(split))throw Error('Choose the testing or training split.');
const prefix='dataset/'+split+'_data/';
const files=unzipSync(bytes,{filter:f=>f.name.startsWith(prefix) && /\.(json|png)$/u.test(f.name)});
const names=Object.keys(files).filter(n=>n.endsWith('.json')).sort();
if (names.length!==(split==='testing' ? 50 : 149)) throw Error('Expected the complete original FUNSD split.');
const results={}; const elapsed={};
for(const mode of ['dictionary','hybrid','printed','withReview']){
  let gold=0,recognizable=0,correct=0,wrong=0,covered=0;const start=performance.now();
  const includePrinted=['printed','withReview'].includes(mode);
  const classify=label=>classifyFieldLabel(label,includePrinted?'hybrid':mode);
  for(const name of names){
    const {form}=JSON.parse(strFromU8(files[name]));
    const png=files[name.replace('annotations/','images/').replace('.json','.png')];
    const dv=new DataView(png.buffer,png.byteOffset,png.length);
    const width=dv.getUint32(16),height=dv.getUint32(20);
    const byId=new Map(form.map(entity=>[entity.id,entity]));
    const links=new Set(),supported=new Set();
    for(const e of form) for(const [a,b] of e.linking){
      let lhs=byId.get(a),rhs=byId.get(b);
      if(lhs?.label==='answer') [lhs,rhs]=[rhs,lhs];
      if(lhs?.label!=='question'||rhs?.label!=='answer')continue;
      const key=lhs.id+'-'+rhs.id;links.add(key);if(classify(lhs.text))supported.add(key);
    }
    // Strip all gold entity roles and links before passing blocks to the production library.
    const blocks=form.map(e=>({id:String(e.id),page:1,kind:'text',method:'native',text:e.text,
      bbox:e.box.map((v,i)=>v/(i%2?height:width))}));
    const {fields,reviewCandidates}=analyzeDocumentFields({id:name,name,pages:1,bytes:0,warnings:[],blocks},{page:1,classify,includePrintedLabels:includePrinted});
    const predictions=mode==='withReview' ? [...fields,...reviewCandidates] : fields;
    const pairs=new Set(predictions.filter(f=>f.labelBlockId!==f.valueBlockId).map(f=>f.labelBlockId+'-'+f.valueBlockId));
    gold+=links.size;recognizable+=supported.size;let pageCorrect=0;
    for(const key of pairs) {if(links.has(key)){correct++;pageCorrect++;}else wrong++;}
    if(pageCorrect)covered++;
  }
  results[mode]={pages:names.length,pagesWithCorrectLink:covered,goldQuestionAnswerLinks:gold,linksWithRecognizedHeader:recognizable,
    correctLinks:correct,incorrectLinks:wrong,precision:correct/(correct+wrong||1),recallAll:correct/(gold||1),
    ...(!includePrinted && {recallRecognizedHeaders:correct/(recognizable||1)})};
  elapsed[mode]=Math.round(performance.now()-start);
}
console.log(JSON.stringify({dataset:'FUNSD official '+split+' split, original 2019 labels',sha256:createHash('sha256').update(bytes).digest('hex'),
  task:'Directed question to answer entity linking. Gold text and grouping supplied. No images or source values retained.',results,elapsedMs:elapsed},null,2));
