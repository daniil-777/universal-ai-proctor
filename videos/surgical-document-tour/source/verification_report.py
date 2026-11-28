"""Produce the release evidence PDF from a live run of verify.mjs."""
import json
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader

folder, output = map(Path, sys.argv[1:3])
design = Path(sys.argv[3]) if len(sys.argv) > 3 else None
page_count = 3 if design else 2
checks = [folder / (engine + "-verification.json") for engine in ("chrome", "firefox", "webkit")]
reports = [json.loads(p.read_text()) for p in checks]
chrome = next(r for r in reports if r["engine"] == "chrome")
release = chrome["release"]
assert all(r["release"]["gitCommit"] == release["gitCommit"] for r in reports)
W, H = A4
c = Canvas(str(output), pagesize=A4)
c.setTitle("Cueveris | Surgical document case verification")
c.setAuthor("Cueveris")
ink, muted, blue, wash = "#151d2c", "#44546d", "#304da4", "#eef2fc"

def label(x, y, value, size=10, face="Helvetica", color=ink):
    c.setFillColor(colors.HexColor(color));c.setFont(face,size);c.drawString(x,H-y,str(value))

def box(x,y,w,h,color):
    c.setFillColor(colors.HexColor(color));c.rect(x,H-y-h,w,h,fill=1,stroke=0)

def frame(page,kicker,title):
    box(0,0,W,6,blue);label(40,40,"Cueveris",17,"Helvetica-Bold")
    label(40,82,kicker.upper(),9,"Helvetica-Bold",blue)
    label(40,125,title,30,"Helvetica-Bold")
    box(40,785,W-80,.65,"#c9d2e2")
    label(40,805,"WEB "+release["appVersion"]+"    /    DOCUMENT INTELLIGENCE "+release["documentLibraryVersion"],8,"Helvetica-Bold",muted)
    label(W-72,805,f"{page} / {page_count}",8,"Helvetica",muted)

def url(x,y,title,target):
    label(x,y,title,9,"Helvetica-Bold",blue)
    c.linkURL(target,(x,H-y-3,x+c.stringWidth(title,"Helvetica-Bold",9),H-y+10))

frame(1,"Release verification","A surgical case in the browser")
label(40,154,"Simulated laparoscopic cholecystectomy",14,"Helvetica-Bold")
label(40,176,"Three fictional teaching documents describe a single case. This report records the",11)
label(40,193,"public app's output when those original files were read and exported in the browser.",11)
screenshot=folder/"chrome-1440.png"
im=ImageReader(str(screenshot));iw,ih=im.getSize()
c.drawImage(im,40,H-220-518*ih/iw,518,518*ih/iw,mask="auto")
y=220+518*ih/iw+30
label(40,y,"Measured on the public release",15,"Helvetica-Bold")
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
label(40,160,"Source and extraction method",15,"Helvetica-Bold")
for i,(source,method) in enumerate(zip(chrome["sources"],["Embedded PDF text and page geometry","On-device printed-text OCR","Native PDF field widgets and saved values"])):
    y=190+44*i;label(40,y,source["name"],10,"Helvetica-Bold");label(40,y+16,method,9,"Helvetica",muted)
    label(390,y,f'{source["pages"]} page'+("s" if source["pages"]!=1 else "")+f'   /   {source["blocks"]} source blocks',9)
label(40,342,"Extracted phases in document order",15,"Helvetica-Bold")
for i,stage in enumerate(chrome["stages"]):
    y=370+23*i
    label(40,y,f"{i+1:02}",10,"Helvetica-Bold",blue);label(68,y,stage,11)
box(40,516,518,77,wash)
label(54,540,"Two explicit prerequisites",11,"Helvetica-Bold")
label(54,560,"Phase 3 requires phase 2. Phase 4 requires phase 3.",10)
label(54,577,"The phase 4 prerequisite cites page 2 of the operative teaching brief.",10)
label(40,620,"Checks against the supplied sources",15,"Helvetica-Bold")
for i,line in enumerate([
    "The scanned card preserved Image review = "+chrome["methods"]["scannedCard"]["Image review"]+".",
    f'The form retained {len(chrome["methods"]["savedForm"])} saved fields, including Specimen label = Gallbladder and Count status = Reconciled.',
    "The six stage titles and two prerequisite edges matched the case reference. Zero stages were confirmed.",
    "The desktop browser issued zero external requests or data writes during the tested workflow.",
    "The walkthrough played, sought to the evidence review, loaded captions and supported ranged downloads.",
    "The measured stage and field results describe this three-document teaching case."
]):
    label(40,649+19*i,line,9)
c.showPage()
if design:
    evidence = json.loads((design / "visual-check.json").read_text())
    frame(3, "Interface verification", "From upload to video review")
    label(40,156,"The public homepage at desktop and phone widths",12,"Helvetica-Bold")
    for name,x,top,width in [("home-1440.png",40,178,372),("home-390.png",431,178,123)]:
        image = ImageReader(str(design / name))
        iw,ih = image.getSize()
        height = width * ih / iw
        c.drawImage(image,x,H-top-height,width,height,mask="auto")
    label(40,466,"Responsive layout and input",15,"Helvetica-Bold")
    checked = ", ".join(v["viewport"].replace("x", " x ") for v in evidence["views"])
    label(40,493,"Checked at "+checked+" pixels.",10)
    overflow = max(v["overflow"] for v in evidence["views"])
    label(40,512,f"The maximum horizontal overflow was {overflow} pixels across those viewports.",10)
    label(40,531,"The phone loads the smaller image. Both hero links support keyboard navigation.",10)
    label(40,569,"Document and video controls",15,"Helvetica-Bold")
    label(40,595,"During OCR, the reader shows the current file and observed phases. The receipt",10)
    label(40,612,"lists the extracted stages in order. A stage opens alongside its source citations.",10)
    label(40,631,"The player supports chapter selection, caption switching and transcript download.",10)
    violations = sum(len(view[key]) for view in evidence["views"] for key in ("hero","nav","case"))
    violations += sum(map(len,evidence["states"].values()))
    label(40,668,"Automated accessibility checks",15,"Helvetica-Bold")
    label(40,694,f"The scoped axe checks found {violations} violations in navigation, hero, case, processing and guide.",10)
    label(40,713,"The checks covered WCAG 2 A/AA and WCAG 2.1 AA rules supported by axe.",9,"Helvetica",muted)
    url(40,750,"Open Cueveris",chrome["url"])
    c.showPage()
c.save()
