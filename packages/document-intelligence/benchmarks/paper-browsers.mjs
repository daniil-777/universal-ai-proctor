/** Exercise the shipped photo examples with three actual browser engines.
 * Browser executable overrides follow benchmarks/portability.mjs.
 */
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium,firefox,webkit} from 'playwright-core';
import {exportGuide} from './app-export.mjs';

const source=fileURLToPath(new URL('../examples/real-paper/',import.meta.url));
const results={};
for(const [name,engine] of Object.entries({chromium,firefox,webkit})){
  const executablePath=process.env['CUEVERIS_'+name.toUpperCase()+'_EXECUTABLE'];
  const browser=await engine.launch({headless:true,executablePath,...(name==='chromium' && !executablePath && {channel:'chrome'})});
  try{
    const receipt=await exportGuide(browser,[source+'paper-receipt.jpg']);
    const pairs=receipt.documentFields.map(f=>[f.label.toLowerCase(),f.value]).sort();
    assert.deepEqual(pairs,[['cash','50,000'],['change','4,500'],['total','45,500']]);
    const paper=await exportGuide(browser,[source+'scheduling-note.webp'],undefined,{handwriting:true});
    const blocks=new Map(paper.sources.flatMap(s=>s.blocks.map(b=>[b.id,b])));
    const actions=paper.graph.stages;
    assert.equal(actions.length,4);
    assert.ok(actions.every(s=>s.citations.length && s.citations.every(c=>blocks.get(c.blockId)?.text.slice(c.start,c.end)===c.quote)));
    results[name]={version:browser.version(),exactReceiptFields:pairs.length,citedSchedulingStages:actions.length};
  }finally{await browser.close();}
}
console.log(JSON.stringify(results,null,2));
