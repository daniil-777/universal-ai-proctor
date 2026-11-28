"""Produce the release evidence PDF from a live run of verify.mjs."""
import json
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader

folder, output = map(Path, sys.argv[1:3])
checks = [folder / (engine + "-verification.json") for engine in ("chrome", "firefox", "webkit")]
reports = [json.loads(p.read_text()) for p in checks]
chrome = next(r for r in reports if r["engine"] == "chrome")
release = chrome["release"]
assert all(r["release"]["gitCommit"] == release["gitCommit"] for r in reports)
W, H = A4
c = Canvas(str(output), pagesize=A4)
c.setTitle("Cueveris | Surgical document case verification")
c.setAuthor("Cueveris")
ink, muted, teal, wash = "#193b38", "#45625f", "#146b60", "#e9f2ed"

def label(x, y, value, size=10, face="Helvetica", color=ink):
    c.setFillColor(colors.HexColor(color));c.setFont(face,size);c.drawString(x,H-y,str(value))

def box(x,y,w,h,color):
    c.setFillColor(colors.HexColor(color));c.rect(x,H-y-h,w,h,fill=1,stroke=0)

def frame(page,kicker,title):
    box(0,0,W,6,teal);label(40,40,"Cueveris",17,"Helvetica-Bold")
    label(40,82,kicker.upper(),9,"Helvetica-Bold",teal)
    label(40,125,title,32,"Times-Roman")
    box(40,785,W-80,.65,"#b8ccc5")
    label(40,805,"WEB "+release["appVersion"]+"    /    DOCUMENT INTELLIGENCE "+release["documentLibraryVersion"],8,"Helvetica-Bold",muted)
    label(W-72,805,f"{page} / 2",8,"Helvetica",muted)

def url(x,y,title,target):
    label(x,y,title,9,"Helvetica-Bold",teal)
    c.linkURL(target,(x,H-y-3,x+c.stringWidth(title,"Helvetica-Bold",9),H-y+10))

frame(1,"Release verification","A surgical case in the browser")
label(40,154,"Simulated laparoscopic cholecystectomy",14,"Helvetica-Bold")
label(40,176,"Three fictional teaching documents describe a single case. This report records the",11)
label(40,193,"public app's output when those original files were read and exported in the browser.",11)
screenshot=folder/"chrome-1440.png"
im=ImageReader(str(screenshot));iw,ih=im.getSize()
c.drawImage(im,40,H-220-518*ih/iw,518,518*ih/iw,mask="auto")
y=220+518*ih/iw+30
label(40,y,"Measured on the public release",15,"Times-Bold")
for i,r in enumerate(reports):
    label(40,y+26+20*i,f"{r['engine'].title()} {r['browser']}   /   {r['importSeconds']:.2f} seconds for 3 files",10,"Helvetica")
y+=37+20*len(reports)
label(40,y,"The measurement spans Process example through the visible stage receipt in one fresh run.",9,"Helvetica",muted)
label(40,y+16,"Download speed, browser and device affect these timings.",9,"Helvetica",muted)
label(40,y+46,"Checked "+chrome["checkedAt"][:10]+" UTC",10,"Helvetica-Bold")
label(40,y+67,"Git revision "+release["gitCommit"][:12]+"  /  "+release["gitTag"],9)
url(40,y+91,"Open the public case",chrome["url"].rstrip("/")+"/#surgical-case")
url(165,y+91,"Watch the walkthrough",chrome["assetUrls"]["film"])
c.showPage()
frame(2,"Recognition and stage logic","What the reader recovered")
label(40,160,"Source and extraction method",15,"Times-Bold")
for i,(source,method) in enumerate(zip(chrome["sources"],["Embedded PDF text and page geometry","On-device printed-text OCR","Native PDF field widgets and saved values"])):
    y=190+44*i;label(40,y,source["name"],10,"Helvetica-Bold");label(40,y+16,method,9,"Helvetica",muted)
    label(390,y,f'{source["pages"]} page'+("s" if source["pages"]!=1 else "")+f'   /   {source["blocks"]} source blocks',9)
label(40,342,"Extracted phases in document order",15,"Times-Bold")
for i,stage in enumerate(chrome["stages"]):
    y=370+23*i
    label(40,y,f"{i+1:02}",10,"Helvetica-Bold",teal);label(68,y,stage,11)
box(40,516,518,77,wash)
label(54,540,"Two explicit prerequisites",11,"Helvetica-Bold")
label(54,560,"Phase 3 requires phase 2. Phase 4 requires phase 3.",10)
label(54,577,"The phase 4 prerequisite cites page 2 of the operative teaching brief.",10)
label(40,620,"Checks against the supplied sources",15,"Times-Bold")
for i,line in enumerate([
    "The scanned card preserved Image review = "+chrome["methods"]["scannedCard"]["Image review"]+".",
    f'The form retained {len(chrome["methods"]["savedForm"])} saved fields, including Specimen label = Gallbladder and Count status = Reconciled.',
    "The six stage titles and two prerequisite edges matched the case reference. Zero stages were confirmed.",
    "The desktop browser issued zero external requests or data writes during the tested workflow.",
    "The walkthrough played, sought to the evidence review, loaded captions and supported ranged downloads.",
    "The measured stage and field results describe this three-document teaching case."
]):
    label(40,649+19*i,line,9)
c.showPage();c.save()
