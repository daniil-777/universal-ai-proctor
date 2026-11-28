/** Print the measured release report. Usage: node research/render-report.mjs /path/to/report.pdf
 * Figures are local screenshots. Fail on missing measurements, unbound labels or page overflow. */
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {chromium} from 'playwright-core';
const read=(file,encoding)=>readFile(new URL(file,import.meta.url),encoding);
const data=async file=>JSON.parse(await read(file,'utf8'));
const safe=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const table=(headers,rows)=>'<table><thead><tr>'+headers.map(s=>'<th scope="col">'+safe(s)+'</th>').join('')+
  '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(s=>'<td>'+safe(s)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const med=ns=>ns.toSorted((a,b)=>a-b)[Math.floor(ns.length/2)];
const fmt=n=>n.toLocaleString('en-US'),pct=n=>(n*100).toFixed(1)+'%';
const [old,app,fields,funsd,formats,base,advanced,decision,bench,vision,model]=await Promise.all([
  'results/browser-v0.1.json','results/browser-v0.2.json','results/fields.json','results/funsd.json','results/formats.json',
  'results/handwriting-base.json','results/handwriting-advanced.json','video-decision-results.json','video-decision-browser.json',
  'video-local-vlm-final.json','browser-semantic-model.json',
].map(data));
const sourceImg=async name=>'data:image/png;base64,'+(await read('figures/'+name+'.png')).toString('base64');
const [stageImage,cameraImage,historyImage]=await Promise.all(['stage-evidence','camera-review','import-history'].map(sourceImg));
const uiMeasures=[['Open two-workcard guide',r=>r.nativeMs],['Read additional scan',r=>r.scanMs],
  ['First labelled-figure review',r=>r.figureMs[0]],['Repeat figure review',r=>r.figureMs[1]]];
const fieldMethods=[['English exact keys','englishExact'],['Multilingual aliases','dictionary'],['Statistical alone','statistical'],['Aliases and statistical fallback','hybrid']];
const formMethods=[['Known aliases','dictionary'],['Known types with statistical fallback','hybrid'],['Known types and unfamiliar printed labels','printed']];
const types={'calibration-card.png':'Printed photo','mixed-inspection-guide.pdf':'Mixed PDF · three pages','inspection-workcard.docx':'Word workcard with scan',
  'inspection-flow.pptx':'PowerPoint connectors','upward-packing-flow.png':'Raster arrow','rotated-two-page.tif':'Rotated multipage TIFF'};
const md=vision.metrics, observed=decision.summary, long='weighted-char-temporal';
const nativeOcr=observed.realOCR[long];
const archive=observed.archivedCaptionsAndOCR[long];
const rows=[
  ['Visible text alone',nativeOcr.correctStage,nativeOcr.wrongStage,vision.frameCount-nativeOcr.correctStage-nativeOcr.wrongStage],
  ['Fresh browser captions',md.captionOnly.correct,md.captionOnly.wrong,md.captionOnly.abstained],
  ['Fresh captions and visible text',md.captionAndNativeOCR.correct,md.captionAndNativeOCR.wrong,md.captionAndNativeOCR.abstained],
  ['Archived captions and visible text',archive.correctStage,archive.wrongStage,vision.frameCount-archive.correctStage-archive.wrongStage],
];
const byMode=mode=>model.runs.find(r=>r.mode===mode).cases;
const ms=(mode,id)=>byMode(mode).find(c=>c.id===id).elapsedMs;
const getMedian=(records,f)=>fmt(med(records.runs.map(f)));
const values={css:await read('report.css','utf8'),chrome:app.browser,stageImage,cameraImage,historyImage,
  native:getMedian(app,uiMeasures[0][1]),figure:getMedian(app,uiMeasures[2][1]),worstScan:fmt(Math.max(...app.runs.map(r=>r.scanMs))),
  ctcCold:fmt(base.runs[0].ms),ctcWarm:fmt(base.runs[1].ms),troCold:fmt(advanced.runs[0].ms),troWarm:fmt(advanced.runs[1].ms),
  matchMedian:bench.warm.medianMs,matchP95:bench.warm.p95Ms,
  fieldTable:table(['Method','Correct / 66','Incorrect accepted','Recall'],fieldMethods.map(([name,key])=>{
    const r=fields.results[key];return [name,r.correct,r.wrong,pct(r.recall)];})),
  funsdTable:table(['Method','Correct links','Wrong links','Precision','Recall'],formMethods.map(([name,key])=>{
    const r=funsd.results[key];return [name,r.correctLinks,r.incorrectLinks,pct(r.precision),pct(r.recallAll)];})),
  formatTable:table(['Input','Observed time','Input','Observed time'],Object.entries(formats.elapsedMs).filter((_,i)=>i%2===0).map(([key,value],i)=>{
    const [other,v]=Object.entries(formats.elapsedMs)[i*2+1];return [types[key],fmt(value)+' ms',types[other],fmt(v)+' ms'];})),
  videoTable:table(['Evidence used','Correct','Wrong','Abstained'],rows),
  timingTable:table(['Action','Earlier version','Browser release'],uiMeasures.map(([name,f])=>[name,getMedian(old,f),getMedian(app,f)])),
  modelTable:table(['Measured generation','WebGPU','WASM'],[
    ['Cold text inference',fmt(ms('webgpu','ordered-actions'))+' ms',fmt(ms('wasm','ordered-actions'))+' ms'],
    ['First photo after text',fmt(ms('webgpu','unlabeled-photo'))+' ms',fmt(ms('wasm','unlabeled-photo'))+' ms'],
    ['Warm photo, three repeats',...['webgpu','wasm'].map(mode=>fmt(med([1,2,3].map(i=>ms(mode,'warm-photo-repeat-'+i))))+' ms')],
  ]),
  referenceResult:await read('results/reference-summary.txt','utf8'),
};
const html=(await read('report.html','utf8')).replace(/\{\{(\w+)\}\}/g,(_,key)=>{
  if(values[key]===undefined)throw Error('Missing report value '+key);return values[key];});
const output=resolve(process.argv[2] || '../../output/document-intelligence/Cueveris-browser-document-report.pdf');
await mkdir(dirname(output),{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage();await page.setContent(html);await page.emulateMedia({media:'print'});
  await page.evaluate(async()=>{
    await Promise.all(Array.from(document.images,img=>img.decode()));
    const pages=[...document.querySelectorAll('.sheet')];
    pages.forEach((sheet,i)=>{
      const header=document.createElement('header');header.innerHTML='<b>Cueveris</b><span>Document Intelligence · Engineering report</span>';sheet.prepend(header);
      const footer=document.createElement('footer');footer.innerHTML='<span>Browser release 0.2.0 · November 2026</span><b>'+String(i+1).padStart(2,'0')+' / '+String(pages.length).padStart(2,'0')+'</b>';sheet.append(footer);
    });
    for(const [i,sheet] of pages.entries()){
      const m=sheet.querySelector('main').getBoundingClientRect(),f=sheet.querySelector('footer').getBoundingClientRect();
      if(m.bottom>f.top-5)throw Error('Report page '+(i+1)+' exceeds its print area by '+Math.ceil(m.bottom-f.top+5)+' px');
    }
  });
  await page.pdf({path:output,format:'A4',preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
  console.log(output);
}finally{await browser.close();}
