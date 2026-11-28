/** Rebuild the measured pipeline audit as a tagged PDF. Usage: node research/render-pipeline-audit.mjs output.pdf */
import {readFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {chromium} from 'playwright-core';
const data=JSON.parse(await readFile(new URL('./results/pipeline-audit-0.3.json',import.meta.url),'utf8'));
const safe=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const link=(url,label)=>'<a href="'+safe(url)+'">'+safe(label)+'</a>';
const pct=(a,b)=>b?(100*a/b).toFixed(1)+'%':'—';
const count=(rows,key)=>rows.reduce((s,r)=>s+r[key],0);
const table=(headers,rows)=>'<table><thead><tr>'+headers.map(v=>'<th scope="col">'+safe(v)+'</th>').join('')+'</tr></thead><tbody>'+
 rows.map(row=>'<tr>'+row.map(v=>'<td>'+safe(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const p=t=>'<p>'+t+'</p>',h=t=>'<h2>'+safe(t)+'</h2>';
const outcome=(name,gold,found,correct)=>[name,correct+' / '+gold,found,pct(correct,found),pct(correct,gold)];
const sumStage=rows=>[count(rows,'gold'),count(rows,'extracted'),count(rows,'matched')];
const pub=[...data.fillablePDF.release,...data.fillablePDF.routingValidationRelease,...data.fillablePDF.heldOutRelease];
const pdfStage=[...data.stagePDF.release,...data.stagePDF.heldOutRelease],forms=pub.map(x=>({...x,...x.allExportedFields}));
const topic=data.dita,scan=data.scans.release,extra=data.scans.transfer;
const work=Object.values(data.workcards.release);
const secs=ms=>(ms/1000).toFixed(1)+' s';
const sheet=(section,title,body)=>({section,title,body});
const sheets=[
 sheet('Performance against the 90% target','Stages and fields from source documents',
 p('Cueveris 0.3.0 reads documents in the browser and exports the source evidence behind each proposed stage and field. This audit measures the complete upload-to-export path for PDFs, workcards and raw scans. DITA also has an independent library benchmark.')+
 table(['Evaluation','Correct / expected','Exported','Precision','Recall'],[
 outcome('Repair stages · eight original PDFs',...sumStage(pdfStage)),
 outcome('Technical steps · 40 DITA topics',topic.authoredSteps,topic.extracted,topic.exactMatched),
 outcome('Filled text fields · six public PDFs',count(forms,'gold'),count(forms,'extracted'),count(forms,'correct')),
 ...[['stages','Workcard stages · 24 files'],['fields','Workcard fields · 24 files']].map(([k,label])=>outcome(label,...['gold','extracted','correct'].map(m=>work.reduce((s,w)=>s+w[k][m],0)))),
 outcome('Exact fields · eight noisy scans',scan.totals.gold,scan.totals.exported,scan.totals.matched),
 outcome('Exact fields · eight transfer scans',extra.totals.gold,extra.totals.exported,extra.totals.matched)])+
 h('What the numbers cover')+
 p('A field match requires both the correct label and its complete value on the same page. Each reference answer can match once. For repair guides, an ordinal also needs supporting instruction text. The workcard test requires exact normalized stage titles and retains leading zeroes in field values.')+
 p('The workcards use six authored procedures rendered as text, saved HTML controls, PNG print and simulated JPEG camera pages. The six public PDFs use real form designs filled with fictional values. The 16 historical scans use the authors’ original pixels and annotations. The document types have separate error rates.')+
 '<aside><strong>Release limit</strong> Unfamiliar, degraded scans remain below the target. A review candidate and a missed item both count as missed for the automatic field result.</aside>'),
 sheet('Reading order and stage decisions','Recovering the intended procedure',
 h('Original repair PDFs')+
 p('Some publishers simulate bold by drawing the same words twice with a small offset. The earlier reader treated the repeated word “Step” as a table header. On pages with a photo beside a short heading, a two-column layout could place the next step before the current instruction.')+
 table(['Build and sample','Expected','Proposed','Correct'],Object.entries(data.stagePDF).map(([key,rows])=>[
 ({baseline:'0.2.0 · five guides',afterExactCoordinateDeduplication:'First layout revision · same guides',release:'0.3.0 · same guides',heldOutRelease:'0.3.0 · three previously unused guides'})[key],...sumStage(rows)]))+
 p('The released reader removes overlapping copies with a small positional tolerance. Native numbered headings partition the page before any full-page column cut. Figure text stays available in the source inspector. A bare numbered heading looks for its instruction and skips running headers and incidental photo text. All matched stages were in source order. '+link(data.sources.repairPDF,'iFixit PDF exports')+' · '+link(data.sources.repairAPI,'Official step annotations'))+
 h('Native technical instructions')+
 p('The DITA reader uses the author’s task commands, substeps, prerequisites and results. Independent XML scoring counted '+topic.authoredSteps+' top-level steps in '+topic.documents+' unchanged topics. '+topic.exactMatched+' commands had local text and matched exactly. The remaining '+topic.commandsWithoutLocalText+' refer to publishing-map resources. Each unresolved command counts as a miss. '+link(data.sources.ditaCorpus,'Pinned DITA-OT source corpus'))+
 h('Video confirmation')+
 p('Withdrawing a prerequisite replays the operator’s confirmations in video time. A valid earlier alternative preserves its dependents. Future observations cannot validate an earlier step. Mutually exclusive guards and mandatory prerequisites are checked again. These tests cover guidance state and user actions. The document-stage scores above do not measure recognition of unlabeled video frames.')),
 sheet('Field extraction','Reading what the form author labeled',
 p('A fillable PDF can store a value under an internal identifier and place its human label in a separate form template. The release reads that static caption locally, preserves the original identifier and gives the operator a value-only editor. Text printed outside a saved control remains inspectable as a candidate.')+
 table(['Original form','Text controls filled','Exact label and value','Other automatic fields'],pub.map(row=>[row.file.replace('-filled.pdf','').toUpperCase(),row.gold,row.allExportedFields.correct,row.allExportedFields.extracted-row.allExportedFields.correct]))+
 p('The first two forms exposed the missing captions. A second pair exposed printed examples on a form with ordinary accessible controls. The final two forms were evaluated after that fix and contributed '+count(data.fillablePDF.heldOutRelease,'gold')+' untouched text controls. An independent PDF writer populated the controls and an independent XML parser read the author labels. No taxpayer records were used. '+data.sources.forms.map((u,i)=>link(u,['W-9','8822','4506-T','843','8821','2848'][i])).join(' · '))+
 h('Native records and operator corrections')+
 p('HTML5 form associations, selected options and definition lists supply named values directly. The CSV reader respects quoted separators, line breaks and spreadsheet delimiter declarations. Spreadsheet parsing preserves zero-padded identifiers and validates shared-string references. An oversized structured row is omitted with a source warning so later cells cannot appear without evidence. '+link(data.sources.html,'HTML forms')+' · '+link(data.sources.csv,'CSV quoting')+' · '+link(data.sources.spreadsheet,'Open XML cell semantics'))+
 p('An edited widget keeps its label, original text and source block ID. The export records the corrected value and the supporting page. Geometric and low-confidence alternatives can be inspected from both their label and value readings.')),
 sheet('OCR and layout experiments','Where raw scans still fail',
 p('FUNSD presents two distinct problems. First, can the system connect a known text region to its answer? Second, can it read the original image well enough to emit the complete pair? The image test supplies only a PNG to the browser. The scorer reads the annotations after the guide is exported. '+link(data.sources.funsd,'FUNSD authors and dataset'))+
 table(['Eight original test scans','Exact / gold','Exported','Precision','Batch time'],['baseline','twoPass','singlePass2xBeforeReview','singlePass1_5x','release','optionalLineModels'].map((name,i)=>{
  const r=data.scans[name],t=r.totals;return [['0.2.0','Two-pass scale retry','2× single pass before review routing','1.5× scale and review routing','Released automatic reader','Additional English line models'][i],t.matched+' / '+t.gold,t.exported,pct(t.matched,t.exported),secs(r.scanMs)];
 }))+
 p('Small-print pages can use a bounded enlargement and sparse-text recognition. Ordinary workcards use the standard OCR path. The optional PP-OCR and TrOCR path recovered more exact pairs and took longer. Including the released reader’s tentative candidates yielded '+scan.withReview.matched+' matches across '+scan.withReview.exported+' proposed pairs. It also increases the operator’s review load.')+
 h('Gold text and boxes supplied')+
 table(['Split and method','Correct','Wrong','Precision','Recall'],[
 ['50 pages · baseline',data.geometry.iterations[0]],['50 pages · automatic',data.geometry.releaseDevelopment.printed],
 ['50 pages · include candidates',data.geometry.releaseDevelopment.withReview],['149 pages · baseline',data.geometry.baselineTransfer.printed],
 ['149 pages · automatic',data.geometry.releaseTransfer.printed],['149 pages · include candidates',data.geometry.releaseTransfer.withReview]
 ].map(([name,r])=>[name,r.correctLinks,r.incorrectLinks,pct(r.correctLinks,r.correctLinks+r.incorrectLinks),pct(r.correctLinks,r.goldQuestionAnswerLinks)]))+
 p('The gold-box test removes OCR and grouping error. Vertical pairings increased recall and reduced precision on the 149-page transfer split, so they appear in review. The project distributes aggregate research measurements and reproducible scripts. '+link(data.sources.funsdTerms,'Dataset terms'))),
 sheet('Reproduction and verification','What was exercised in the browser',
 table(['Check','Observed result'],[
 ['Library regression tests',data.tests.library+' passed, including input decoding, geometry, evidence and workflow state'],
 ['Frontend unit tests',data.tests.frontend+' passed'],
 ['Production Chrome scenarios',data.tests.productionChrome+' passed with the local visual-model scenario enabled'],
 ['Firefox and WebKit','Native stages, blocked prerequisite, scan OCR and local source review passed'],
 ['Mixed-document formats','Mixed PDF, image, DOCX, PPTX, raster arrows and rotated TIFF passed'],
 ['Blank 1200 × 900 PNG',data.scans.baseline.blankPage.ocrAssets+' OCR asset requests before and '+scan.blankPage.ocrAssets+' after'],
 ['Dense form linking',data.denseLinking.release.correct+' / '+data.denseLinking.release.gold+' exact pairs. Classifier calls fell from '+data.denseLinking.baseline.classifierCalls+' to '+data.denseLinking.release.classifierCalls],
 ['Type checking and lint','Type checks passed. ESLint reported zero errors and '+data.tests.existingLintWarnings+' warnings.']])+
 h('Repeat the experiments')+
 p('The package’s benchmarks directory contains workcards.mjs, repair-pdfs.mjs, public-pdf-fields.mjs, dita-guides.py, scanned-forms.mjs, funsd.mjs and dense-fields.mjs. The companion audit data includes source digests, revisions, split counts, browser versions and per-page scan aggregates. Browser benchmarks use the production upload and JSON export controls with application APIs offline.')+
 p('The camera suite uses a simulated camera stream. Physical camera optics, low-light capture and latency on phones were outside this run. Batch timings are local elapsed measurements and varied with machine load. Model or OCR confidence is a routing signal. It does not estimate completeness.')+
 h('Interpretation')+
 p('Both requested tasks exceeded 90% precision and recall on the stated native document and controlled workcard benchmarks. Noisy unstructured scans did not. Testing a deployment against its own forms requires a labeled sample that represents its devices, print quality and templates.'))
];
const css='@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font:11.25pt/1.4 Arial,sans-serif;color:#192d3a}section{position:relative;width:210mm;height:297mm;padding:15mm 16mm 17mm;break-after:page}section:last-child{break-after:auto}header,footer{display:flex;align-items:center;justify-content:space-between;font-size:8pt;color:#48636b}header{border-bottom:1px solid #a7c4c2;padding-bottom:3mm}header b{font-size:13pt;letter-spacing:-.5px;color:#134d50}footer{position:absolute;bottom:10mm;left:16mm;right:16mm;border-top:1px solid #a7c4c2;padding-top:2mm}main{padding-top:6mm}h1{font-size:26pt;line-height:1.09;letter-spacing:-.8px;margin:0 0 5mm;color:#143e43}h2{font-size:13pt;margin:5mm 0 1.5mm;color:#165b60}p{font-size:10.6pt;line-height:1.43;margin:2.8mm 0}table{border-collapse:collapse;width:100%;font-size:9.3pt;margin:4mm 0 4mm;text-align:left}th{background:#e7f1ef;color:#184b4e;font-size:8.9pt}th,td{padding:2.1mm 1.9mm;border-bottom:1px solid #c9d8d7;vertical-align:top}td:first-child{font-weight:600}a{color:#175c65;text-decoration:underline}aside{margin-top:5mm;padding:4mm 5mm;background:#fff3de;border-left:3px solid #a86c18;font-size:10.4pt}aside strong{display:block;margin-bottom:1mm}';
const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cueveris document pipeline audit</title><style>'+css+'</style></head><body>'+sheets.map((s,i)=>'<section><header><b>Cueveris</b><span>'+s.section+'</span></header><main><h1>'+s.title+'</h1>'+s.body+'</main><footer><span>Document Intelligence 0.3.0 · 28 November 2026</span><b>'+(i+1)+' / '+sheets.length+'</b></footer></section>').join('')+'</body></html>';
const out=resolve(process.argv[2]||'../../output/document-intelligence/Cueveris-document-pipeline-audit.pdf');
await mkdir(dirname(out),{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const page=await browser.newPage();await page.setContent(html);await page.emulateMedia({media:'print'});
 await page.evaluate(()=>{for(const [i,s] of [...document.querySelectorAll('section')].entries()){
   if(s.querySelector('main').getBoundingClientRect().bottom>s.querySelector('footer').getBoundingClientRect().top-6)throw Error('Content overflows report page '+(i+1));
 }});
 await page.pdf({path:out,format:'A4',preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
 console.log('Verified '+sheets.length+' report pages.');
}finally{await browser.close();}

