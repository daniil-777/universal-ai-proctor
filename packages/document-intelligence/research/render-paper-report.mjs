/** Render the real-paper report from the frozen per-image measurements. */
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';

const result=JSON.parse(await readFile(new URL('./results/real-paper-0.4.json',import.meta.url),'utf8'));
const output=resolve(process.argv[2] || 'Cueveris-real-paper-evaluation.pdf');
const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—';
const count=(m)=>m.correct+' / '+m.gold;
const base=result.baseline, final=result.release;
const images=await Promise.all(['scheduling-note.webp','paper-receipt.jpg'].map(async name=>{
  const bytes=await readFile(new URL('../examples/real-paper/'+name,import.meta.url));
  return 'data:image/'+(name.endsWith('webp')?'webp':'jpeg')+';base64,'+bytes.toString('base64');
}));
const css='@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#192c35;font:10.4pt/1.48 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif}section{height:297mm;width:210mm;padding:15mm 17mm 18mm;position:relative;break-after:page}section:last-child{break-after:auto}header,footer{display:flex;justify-content:space-between;align-items:center;color:#4d6267;font-size:9pt}header{border-bottom:1.5pt solid #1a645c;padding-bottom:3mm}header b{letter-spacing:.07em;color:#155c52}footer{position:absolute;bottom:10mm;left:17mm;right:17mm;border-top:1px solid #ccd8d5;padding-top:2mm}h1,h2,h3,p,figure,pre{margin:0}h1{font-size:28pt;line-height:1.08;letter-spacing:-.035em;margin:8mm 0 3mm}h2{font-size:22pt;line-height:1.08;letter-spacing:-.025em;margin:8mm 0 3mm}h3{font-size:13pt;color:#155c52;margin:5mm 0 1.5mm}p+p{margin-top:2.2mm}.lead{font-size:12pt;line-height:1.45;color:#334d55;margin-bottom:5mm}table{width:100%;border-collapse:collapse;margin:3.5mm 0;font-size:9.5pt}th,td{padding:2.1mm 1.8mm;text-align:right;border-bottom:1px solid #d6e0dd;font-variant-numeric:tabular-nums}th{background:#edf3f1;font-size:8.6pt;color:#284f49}th:first-child,td:first-child{text-align:left}td:nth-child(n+2){white-space:nowrap}.note{border-left:3px solid #ae7937;background:#f7f4ed;padding:3mm 4mm;margin-top:4.5mm}.photos{display:grid;grid-template-columns:1.6fr 1fr;gap:4mm;margin:4mm 0 1mm}figure img{width:100%;height:52mm;display:block;object-fit:contain;background:#eaf0ee}figcaption,.small{font-size:9pt;color:#4a6065}figcaption{margin:1mm 0}a{color:#14645b;text-decoration:underline}pre{background:#f0f4f3;padding:3mm;font:8.4pt/1.5 Menlo,monospace;white-space:pre-wrap}';
const header=title=>'<header><b>CUEVERIS</b><span>'+title+'</span></header>';
const footer=n=>'<footer><span>Document Intelligence 0.4.0 · 28 November 2026</span><span>'+n+' / 3</span></footer>';
const heading=(title,body,foot)=>'<section>'+header(title)+'<main>'+body+'</main>'+footer(foot)+'</section>';
const table=(cols,rows)=>'<table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const scores=(name,build,t)=>[name,build,count(t),t.proposed,percent(t.correct,t.proposed),percent(t.correct,t.gold)];
const word=final.testPages.total, receipts=final.testReceipts.total, oldLines=base.testLines.total, newLines=final.testLines.total;
const a='<h1>Reading photographed paper</h1><p class="lead">The browser recovered more handwriting and more exact fields on previously unused photos. Both full-page tasks still need source review.</p>'+
table(['Held-out task','Release','Correct / gold','Emitted','Precision','Recall'],[
  scores('Handwritten words','0.3.0',base.testPages.total),scores('Handwritten words','0.4.0',word),
  scores('Receipt fields','0.3.0',base.testReceipts.total),scores('Receipt fields','0.4.0',receipts)])+
'<p>Six handwritten notes and eight receipts came from the published test splits. The app received the original image bytes. The scorer opened the human annotations after the app exported its guide. A dash indicates zero predictions.</p>'+
'<h3>Reading a line that has already been found</h3>'+
table(['11 held-out handwriting crops','Character errors','Word errors','Exact lines'],[
  ['0.3.0',oldLines.characterErrors+' / '+oldLines.characters,oldLines.wordErrors+' / '+oldLines.words,oldLines.exact+' / '+oldLines.lines],
  ['0.4.0',newLines.characterErrors+' / '+newLines.characters,newLines.wordErrors+' / '+newLines.words,newLines.exact+' / '+newLines.lines]])+
'<p>The held-out character error rate fell from '+percent(oldLines.characterErrors,oldLines.characters)+' to '+percent(newLines.characterErrors,newLines.characters)+'. On the ten development crops it fell from '+percent(base.developmentLines.total.characterErrors,base.developmentLines.total.characters)+' to '+percent(final.developmentLines.total.characterErrors,final.developmentLines.total.characters)+'. Cropping supplies the line location in advance.</p>'+
'<div class="note"><strong>What counts as correct</strong><p>A full-page word needs matching text and overlapping source coordinates. A receipt field needs its printed label and the complete value, including currency punctuation. Every automatic proposal counts. Each reference can match once.</p></div>';
const variants=result.developmentVariants.map(v=>[v.method,v.photographedWords ? count(v.photographedWords):'—',v.receiptFields ? count(v.receiptFields):'—']);
const b='<h2>Experiments and routing</h2><p class="lead">Six handwriting pages and eight receipts were used for development. The same scorer, references and image bytes were kept across variants.</p>'+
table(['Development variant','Located words','Exact fields'],variants)+
'<h3>Finding ink on paper</h3><p>A small same-origin PP-OCRv5 detector finds text regions outside the original print boxes. The worker aligns each region to the writing and uses a CTC line reader. Illumination correction hurt when applied to every page. The release retries a small number of uncertain crops and keeps their original page coordinates. <a href="https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/tree/e6f4fa85f00e168c862bc462aebca69eef9b3d3d">Published detector</a> · <a href="https://arxiv.org/abs/1911.08947">Differentiable Binarization</a></p>'+
'<h3>Bounding work on the device</h3><p>The model is 4.83 MB and runs in one WebAssembly thread. A page uses a 960-pixel detector input, up to 72 regions, up to 16 contrast retries and up to two optional TrOCR patches. The frame sampler bypasses the extra paper pass. Weak generative readings stay available for source review. <a href="https://huggingface.co/microsoft/trocr-small-handwritten">TrOCR model card</a></p>'+
'<h3>Pairing exact fields</h3><p>A printed payment label can link across a receipt to one aligned amount. An intervening label or a second amount makes the pairing ambiguous. Currency, signs and separators survive export. Low-confidence readings carry the source page and block IDs into review.</p>';
const example=result.schedulingDevelopmentCase;
const c='<h2>From a note to a cited guide</h2><div class="photos"><figure><img src="'+images[0]+'"><figcaption>GNHK handwritten scheduling note</figcaption></figure><figure><img src="'+images[1]+'"><figcaption>CORD photographed receipt</figcaption></figure></div>'+
'<p>The development note contains four scheduling actions. The earlier reader matched '+example.baseline.correct+' of four by the activity criteria. The release matched '+example.release.correct+' in source order, with valid character offsets for every citation. Joining a wrapped instruction kept its purpose attached. Some words are still misspelled. GNHK supplies the transcription. The four activity anchors were annotated for this audit.</p>'+
'<h3>Reproducing the measurements</h3><p>The test archive contains 28 original pages, 21 diagnostic PNG crops, per-page hashes and four reference manifests. The sources are licensed under CC BY 4.0. <a href="https://github.com/GoodNotes/GNHK-dataset">Lee, Chung and Lee, GNHK</a> · <a href="https://github.com/clovaai/cord">Park and colleagues, CORD</a> · <a href="https://creativecommons.org/licenses/by/4.0/">License</a></p>'+
'<pre>node benchmarks/real-paper.mjs ./data hand-test pages\nnode benchmarks/real-paper.mjs ./data hand-test lines\nnode benchmarks/real-paper.mjs ./data receipt-test pages\nnode benchmarks/paper-procedure.mjs ./data</pre>'+
'<h3>Release checks</h3><p>The library passed 118 tests, the frontend passed 403, and all 14 production Chrome scenarios passed. Three original repair PDFs retained 22 ordered stages. Two fillable PDFs retained 103 exact text fields. The two example photos also passed in Firefox and WebKit. The full corpus ran in desktop Chrome. Physical camera optics and phone latency were outside this evaluation.</p>'+
'<p class="small">The paper examples were resized for display. The evaluation preserves original source bytes. Per-image results and reproduction instructions ship in the library’s research directory.</p>';
const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>Cueveris evaluation of real paper and handwriting</title><style>'+css+'</style><body>'+heading('Held-out evaluation',a,1)+heading('Browser methods',b,2)+heading('Examples and verification',c,3)+'</body></html>';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage();
  await page.setContent(html,{waitUntil:'load'});
  // Embed print-sized derivatives in the PDF. Keep the full-resolution samples in the library.
  await page.evaluate(async()=>Promise.all([...document.images].map(async img=>{
    await img.decode();
    const scale=Math.min(1,900/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);
    canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
    img.src=canvas.toDataURL('image/jpeg',.88);await img.decode();
  })));
  await page.emulateMedia({media:'print'});
  const positions=await page.locator('section').evaluateAll(pages=>pages.map(p=>p.querySelector('footer').getBoundingClientRect().top-p.querySelector('main').getBoundingClientRect().bottom));
  if(positions.some(gap=>gap<8))throw Error('Report content overlaps a footer: '+positions);
  await page.pdf({path:output,printBackground:true,preferCSSPageSize:true,tagged:true});
  console.log(output,positions);
}finally{await browser.close();}

