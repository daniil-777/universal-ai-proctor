/** Supply unchanged PDFs from /GuidePDF/link/{id}/en and matching /api/2.0/guides/{id}
 * JSON as guide-{id}.pdf and guide-{id}.json in one directory. No guide content is retained here. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {exportGuide} from './app-export.mjs';
const dir=process.argv[2],ids=process.argv[3]==='holdout' ? [143667,169519,3677] : [120635,4758,130572,183846,140354];
const norm=t=>t.toLowerCase().normalize('NFKD').replace(/<[^>]*>/gu,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const browser=await chromium.launch({channel:'chrome',headless:true}),runs=[];
try{
 for(const id of ids){
  const pdf=join(dir,'guide-'+id+'.pdf'),doc=JSON.parse(await readFile(join(dir,'guide-'+id+'.json'),'utf8'));
  const start=performance.now(),guide=await exportGuide(browser,[pdf]);
  const elapsedMs=Math.round(performance.now()-start),seen=new Set(),ordered=[];
  for(const stage of guide.graph.stages){
    const marker=(stage.evidence.step || stage.citations).map(c=>/^step\s+(\d+)\b/iu.exec(c.quote.trim())).find(Boolean);
    if(!marker)continue;
    const index=Number(marker[1])-1,ref=doc.steps[index];
    if(!ref || seen.has(index))continue;
    // An ordinal alone earns nothing. Require the author's title or the first
    // six normalized words of an authored instruction in the cited stage content.
    const evidence=norm(stage.title+' '+stage.row.actions);
    const targets=[ref.title,...ref.lines.map(l=>l.text_rendered)].map(norm).filter(Boolean);
    if(targets.some(t=>evidence.includes(t.split(' ').slice(0,6).join(' ')))){
      seen.add(index);ordered.push(index);
    }
  }
  runs.push({id,revision:doc.revisionid,pdfSha256:createHash('sha256').update(await readFile(pdf)).digest('hex'),
    gold:doc.steps.length,extracted:guide.graph.stages.length,matched:seen.size,inSourceOrder:ordered.every((v,i)=>i===0||v>ordered[i-1]),elapsedMs});
 }
 console.log(JSON.stringify({browser:browser.version(),source:'iFixit public English guide PDFs and authors’ API steps',runs},null,2));
}finally{await browser.close();}
