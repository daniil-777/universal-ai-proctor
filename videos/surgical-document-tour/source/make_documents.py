"""Build the fictional LC-04 records. Requires ReportLab, Pillow and pdftoppm."""
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import json
import subprocess

from PIL import Image, ImageEnhance
from reportlab.lib.colors import HexColor
from reportlab.pdfgen.canvas import Canvas

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / "frontend/src/assets/surgical-case"
W, H = 612, 792
INK, MUTED, PINE, RIM, WASH = "#152d30", "#456268", "#146760", "#bad0ca", "#e8f1ed"
SAGES = "https://www.sages.org/publications/guidelines/safe-cholecystectomy-multi-society-practice-guideline/"
WHO = "https://www.who.int/teams/integrated-health-services/patient-safety/research/safe-surgery/tool-and-resources"
NIH = "National Institute of Diabetes and Digestive and Kidney Diseases, National Institutes of Health."


def box(c, x, top, w, h, color, stroke=None):
    c.setFillColor(HexColor(color))
    if stroke:
        c.setStrokeColor(HexColor(stroke))
    c.rect(x, H - top - h, w, h, fill=1, stroke=bool(stroke))


def text(c, x, top, value, size=11, font="Helvetica", color=INK):
    c.setFont(font, size)
    c.setFillColor(HexColor(color))
    c.drawString(x, H - top, value)


def rule(c, x, top, width, color=RIM):
    c.setStrokeColor(HexColor(color))
    c.setLineWidth(.8)
    c.line(x, H-top, x+width, H-top)


def image(c, filename, left, top, width, height):
    with Image.open(HERE/filename) as src:
        ratio = min(width / src.width, height / src.height)
        w, h = src.width * ratio, src.height * ratio
    c.drawImage(str(HERE/filename), left+(width-w)/2, H-top-(height+h)/2, w, h)


def frame(c, series, title, subtitle, page):
    box(c, 0, 0, W, 9, PINE)
    text(c, 42, 42, "CUEVERIS   /   SURGICAL TEACHING FILE", 9, "Helvetica-Bold", PINE)
    text(c, 448, 42, "SIMULATION   /   LC-04", 8.7, "Helvetica-Bold", MUTED)
    rule(c, 42, 55, 528)
    text(c, 42, 88, series, 10, "Helvetica-Bold", PINE)
    text(c, 42, 123, title, 28, "Times-Bold")
    text(c, 42, 146, subtitle, 10.5, "Helvetica", MUTED)
    rule(c, 42, 745, 528)
    text(c, 42, 762, "Fictional training record for retrospective document review.", 8.5, color=MUTED)
    text(c, 529, 762, page, 9, "Helvetica-Bold", PINE)


def step(c, y, number, title, action, criterion, prerequisite=None):
    rule(c, 42, y, 528)
    text(c, 42, y+24, f"Step {number} - {title}", 15, "Helvetica-Bold", PINE)
    text(c, 42, y+44, "Actions: " + action, 10.7)
    text(c, 42, y+62, "Criteria: " + criterion, 10.7)
    if prerequisite:
        text(c, 42, y+79, "Prerequisites: Step " + str(prerequisite), 10.1, color=MUTED)


def link(c, x, y, caption, url):
    text(c, x, y, caption, 8.6, color=PINE)
    w = c.stringWidth(caption, "Helvetica", 8.6)
    c.linkURL(url, (x,H-y-2,x+w,H-y+9), relative=0, thickness=0)


def brief():
    c = Canvas(str(OUT/"operative-teaching-brief.pdf"), pagesize=(W,H), invariant=1, pageCompression=1)
    c.setTitle("Laparoscopic cholecystectomy | Operative teaching brief")
    c.setAuthor("Cueveris")
    frame(c, "OPERATIVE TEACHING BRIEF", "Laparoscopic cholecystectomy", "A six-phase map for reviewing a simulated gallbladder operation.", "1 / 2")
    box(c,42,168,528,201,"#f1f5f2")
    text(c,55,192,"CASE CONTEXT",9,"Helvetica-Bold",PINE)
    for j, line in enumerate(["An elective teaching case. The reviewer", "compares phase descriptions with source", "records and any available recording.", "", "The theatre card records the briefing.", "The handover form carries the final", "specimen and count fields."]):
        text(c,55,216+j*16,line,10.6)
    image(c,"theatre.jpg",304,176,246,174)
    text(c,55,355,"Figure 1. Laparoscopic theatre arrangement.",8.2,color=MUTED)
    text(c,42,387,NIH,8.1,color=MUTED)
    step(c,408,1,"Team time-out","Review the recorded pre-incision team pause.","The team, procedure and anticipated concerns are documented.")
    step(c,507,2,"Exposure and orientation","Review the initial laparoscopic view and orientation landmarks.","The record identifies the liver bed and gallbladder.")
    step(c,606,3,"Critical view of safety review","Locate the documented anatomic assessment and team pause.","The review records the three critical-view elements.",2)
    text(c,42,707,"References",9,"Helvetica-Bold",MUTED)
    link(c,42,726,"WHO surgical safety resources",WHO)
    link(c,221,726,"SAGES multi-society guideline",SAGES)
    c.showPage()
    frame(c, "OPERATIVE TEACHING BRIEF", "Anatomy and case completion", "The recorded critical-view assessment precedes the duct and artery control phase.", "2 / 2")
    box(c,42,165,528,190,WASH)
    image(c,"biliary-anatomy.jpg",49,176,260,158)
    text(c,318,189,"CRITICAL VIEW REVIEW",9,"Helvetica-Bold",PINE)
    for j, line in enumerate(["The review looks for a cleared", "hepatocystic triangle, an exposed", "cystic plate at the lower third of the", "gallbladder and only two structures", "entering the gallbladder.", "", "An unclear view stays unresolved in", "the training record."]):
        text(c,318,209+j*15,line,10.4)
    text(c,52,345,"Figure 2. Biliary anatomy reference.",8.3,color=MUTED)
    text(c,42,375,NIH,8.1,color=MUTED)
    step(c,397,4,"Cystic duct and artery control","Locate the recorded duct and artery control phase.","The critical-view review is documented before this phase.",3)
    step(c,504,5,"Gallbladder separation and retrieval","Trace the retrieval entry to the specimen record.","The teaching record identifies the gallbladder specimen.")
    step(c,601,6,"Sign-out and handover","Review the recorded count, specimen label and handover.","The receiving team and count status are documented.")
    text(c,42,701,"References",9,"Helvetica-Bold",MUTED)
    link(c,42,720,"NIDDK theatre illustration", "https://www.niddk.nih.gov/news/media-library/17890")
    link(c,202,720,"NIDDK biliary anatomy illustration","https://www.niddk.nih.gov/news/media-library/18157")
    c.showPage()
    c.save()


def theatre_card():
    with TemporaryDirectory() as temporary:
        source = Path(temporary)/"card.pdf"
        c = Canvas(str(source), pagesize=(W,H), invariant=1)
        frame(c,"SCANNED THEATRE RECORD","Theatre observation card","Retrospective log for simulation LC-04. The entries below belong to the training team.", "1 / 1")
        box(c,42,173,528,174,"#f3f4ef")
        text(c,60,203,"Briefing record",18,"Times-Bold")
        for j,line in enumerate(["Room reference: Theatre B", "Case reference: SIM-LC-04","Team pause: Recorded","Image review: Pending"]):
            text(c,60,234+25*j,line,13.2)
        image(c,"theatre.jpg",353,180,190,155)
        text(c,42,370,"Observation log",18,"Times-Bold")
        rows=[("Period","Observation"),("Before incision","Team pause recorded in the briefing log."),("Orientation","Gallbladder and liver bed identified in the notes."),("Anatomy review","Surgeon review of the recorded view is pending."),("Sign-out","Count and specimen details are on the handover form.")]
        for i,(a,b) in enumerate(rows):
            y=392+i*42
            if i==0: box(c,42,y,528,32,WASH)
            text(c,54,y+21,a,11.0,"Helvetica-Bold")
            text(c,205,y+21,b,10.7)
            rule(c,42,y+33,528)
        text(c,42,627,"Observer note",15,"Times-Bold")
        text(c,42,652,"A recorded pause alone cannot establish the anatomy seen on video.",11.4)
        text(c,42,706,NIH,8.1,color=MUTED)
        c.showPage(); c.save()
        stem=Path(temporary)/"page"
        subprocess.run(["pdftoppm","-r","150","-png","-singlefile",str(source),str(stem)],check=True)
        with Image.open(stem.with_suffix(".png")) as original:
            page=ImageEnhance.Color(original.convert("RGB")).enhance(.28)
            page.save(OUT/"theatre-observation-scan.jpg","JPEG",quality=90,optimize=True,subsampling=0)


def handover():
    c=Canvas(str(OUT/"specimen-handover.pdf"),pagesize=(W,H),invariant=1,pageCompression=1)
    c.setTitle("Specimen and handover | Completed simulation form")
    c.setAuthor("Cueveris")
    frame(c,"COMPLETED SIMULATION FORM","Specimen and handover","Saved form values accompany the final phase of the simulated procedure.","1 / 1")
    text(c,42,196,"Handover record",18,"Times-Bold")
    fields=[("Case reference","SIM-LC-04"),("Specimen label","Gallbladder"),("Count status","Reconciled"),("Receiving team","Recovery simulation team"),("Review status","Awaiting faculty review")]
    for i,(label,value) in enumerate(fields):
        y=216+i*72
        text(c,44,y+15,label,11,"Helvetica-Bold",PINE)
        c.acroForm.textfield(name=label,tooltip=label,value=value,x=44,y=H-y-53,width=516,height=29,
            fontName="Helvetica",fontSize=12,textColor=HexColor(INK),fillColor=HexColor("#f0f4f1"),
            forceBorder=True,borderWidth=.6,borderColor=HexColor(RIM),fieldFlags="readOnly")
    rule(c,42,595,528)
    text(c,42,626,"Debrief note",17,"Times-Bold")
    text(c,42,650,"The saved values describe this fictional handover. Clinical interpretation",11)
    text(c,42,668,"of the operation remains with the responsible team.",11)
    c.showPage(); c.save()


if __name__ == "__main__":
    OUT.mkdir(parents=True,exist_ok=True)
    brief()
    theatre_card()
    handover()
    files = ("operative-teaching-brief.pdf", "theatre-observation-scan.jpg", "specimen-handover.pdf")
    sums = {name: hashlib.sha256((OUT/name).read_bytes()).hexdigest() for name in files}
    (OUT/"checksums.json").write_text(json.dumps(sums, indent=2)+"\n")
