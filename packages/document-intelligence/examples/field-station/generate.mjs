/** A small real AcroForm. Values live in widgets, separate from the printed page content.
 * All names and records are synthetic. Run with plain Node to regenerate the fixture. */
import {writeFile} from 'node:fs/promises';
const objects=[];
const object=body=>{objects.push(body);return objects.length;};
const literal=text=>'('+text.replace(/[\\()]/g,'\\$&')+')';
const line=(x,y,size,value)=>'BT /F1 '+size+' Tf '+x+' '+y+' Td '+literal(value)+' Tj ET\n';
const labels=[['Lot number','000042'],['Operator','R. Lake'],['Cycle time','02 min'],['Station zone','C-07']];
const content=line(48,723,24,'Dispatch release card')+line(48,687,13,'Step 1 - Scan blue barcode')+
  line(48,662,11,'Tool: Barcode scanner')+line(48,634,13,'Step 2 - Attach green label')+
  line(48,613,11,'Actions: Attach the dispatch label')+line(48,594,11,'Criteria: The green label is visible on the carton')+
  line(48,574,11,'Prerequisites: Step 1')+
  labels.map(([key],i)=>line(48,525-i*45,12,key)+('0.8 G 184 '+(517-i*45)+' 290 27 re S\n')).join('');
object('<< /Type /Catalog /Pages 2 0 R /AcroForm 6 0 R >>');
object('<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 580 775] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [7 0 R 8 0 R 9 0 R 10 0 R] >>');
object('<< /Length '+Buffer.byteLength(content)+' >>\nstream\n'+content+'endstream');
object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
object('<< /Fields [7 0 R 8 0 R 9 0 R 10 0 R] /NeedAppearances true /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 5 0 R >> >> >>');
labels.forEach(([key,value],i)=>object('<< /Type /Annot /Subtype /Widget /FT /Tx /T '+literal('release'+i)+
  ' /TU '+literal(key)+' /V '+literal(value)+' /Rect [185 '+(518-i*45)+' 473 '+(543-i*45)+'] /F 4 /P 3 0 R >>'));
let document='%PDF-1.7\n';
const offsets=[0];
objects.forEach((body,i)=>{offsets.push(Buffer.byteLength(document));document+=(i+1)+' 0 obj\n'+body+'\nendobj\n';});
const xref=Buffer.byteLength(document);
document+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
document+='trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
await writeFile(new URL('./dispatch-release.pdf',import.meta.url),Buffer.from(document));
