"""Edit real screen recordings, narration, embedded chapters and captions into the finished film."""
import json
import subprocess
import sys
import wave
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

work=Path(sys.argv[1]).resolve()
root=Path(__file__).resolve().parents[2]
assets=root/"frontend/src/assets/surgical-case"
timeline=json.loads((work/"timeline.json").read_text())
W,H,FPS=1600,900,24
fonts=[Path("/System/Library/Fonts/Supplemental"),Path("/usr/share/fonts/truetype/dejavu")]
def font(size, bold=False, serif=False):
    candidates=("Georgia.ttf","DejaVuSerif.ttf") if serif else (("Arial Bold.ttf","DejaVuSans-Bold.ttf") if bold else ("Arial.ttf","DejaVuSans.ttf"))
    for folder in fonts:
        for name in candidates:
            if (folder/name).is_file(): return ImageFont.truetype(str(folder/name),size)
    raise FileNotFoundError("Install DejaVu Sans and Serif or Arial and Georgia.")
def run(*args):
    subprocess.run(["ffmpeg","-nostdin","-hide_banner","-loglevel","error","-y",*map(str,args)],check=True)
def probe(file):
    return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",str(file)]))
def text(draw,pos,value,size,fill,bold=False,serif=False):
    draw.text(pos,value,font=font(size,bold,serif),fill=fill,anchor="lt")
ink="#173a39"; cream="#f6f4ea"; accent="#8ce4c9"; white="#ffffff"
def identity(draw,x,y,dark=False):
    text(draw,(x,y),"Cueveris",31,white if dark else ink,True)
    draw.line((x+144,y+1,x+144,y+26),fill="#6c9288",width=1)
    text(draw,(x+161,y+7),"DOCUMENT WALKTHROUGH",15,accent if dark else "#436761",True)
def editorial_card(end=False):
    scene=Image.new("RGB",(W,H),"#153c3b")
    draw=ImageDraw.Draw(scene)
    poster=Image.open(assets/"case-poster.jpg").convert("RGB")
    scene.paste(ImageOps.fit(poster,(755,720),centering=(.48,.51)),(845,90))
    draw.rectangle((0,0,W,6),fill=accent)
    identity(draw,78,73,True)
    text(draw,(78,220),"SIMULATED SURGICAL CASE",19,accent,True)
    lines=["Reviewing a surgical", "case with Cueveris"] if not end else ["From the case file", "to video review"]
    for k,line in enumerate(lines): text(draw,(75,285+k*88),line,75,white,serif=True)
    desc=["An illustrated operative brief, a scanned theatre card", "and a completed handover form."] if not end else ["Six documented stages with page citations.", "The recording and operator review supply the evidence", "for confirming what happened."]
    for k,line in enumerate(desc): text(draw,(80,510+k*39),line,25,"#deebe4")
    text(draw,(80,790),"Laparoscopic cholecystectomy",24,accent)
    scene.save(work/("end.png" if end else "title.png"))
editorial_card()
editorial_card(True)
with wave.open(str(work/"narration.wav"),"wb") as out:
    for i,_ in enumerate(timeline):
        with wave.open(str(work/f"voice-{i}.wav"),"rb") as src:
            if i==0: out.setparams(src.getparams())
            out.writeframes(src.readframes(src.getnframes()))
frames_before=0
elapsed=0
metadata=[";FFMETADATA1","title=Cueveris surgical document walkthrough","artist=Cueveris","comment=Recorded in the browser using fictional teaching records."]
concat=[]
codec=["-c:v","libx264","-threads","3","-preset","veryfast","-crf","22","-pix_fmt","yuv420p"]
for i,chapter in enumerate(timeline):
    start=elapsed
    elapsed+=chapter["seconds"]
    frames=round(elapsed*FPS)-frames_before
    frames_before+=frames
    dur=frames/FPS
    dest=work/f"edit-{i}.mp4"
    fps=["-framerate",str(FPS)]
    if i==0:
        run("-loop","1",*fps,"-i",work/"title.png","-vf",f"zoompan=z='1+0.016*on/{frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s={W}x{H}:fps={FPS},fade=t=in:d=.30".replace("d=.30","d=0.30"),"-frames:v",frames,*codec,dest)
    else:
        board=Image.new("RGB",(W,H),cream)
        draw=ImageDraw.Draw(board)
        draw.rectangle((0,0,W,5),fill="#358473")
        text(draw,(137,30),chapter["title"],40,ink,serif=True)
        text(draw,(1130,40),"CUEVERIS   /   CASE REVIEW",15,"#40615b",True)
        text(draw,(1420,37),f"{i+1:02} / {len(timeline):02}",18,ink,True)
        draw.rounded_rectangle((135,86,1465,871),radius=12,fill="#d8e1d9")
        background=work/f"frame-{i}.png";board.save(background)
        src=work/f"capture-{i}.mp4"
        closing=3.7 if i==len(timeline)-1 else 0
        active=dur-closing
        length=probe(src)
        filt=f"[1:v]setpts={(active/length):.8f}*PTS,fps={FPS},scale=1320:774:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=1[screen];[0:v][screen]overlay=140:91:shortest=0"
        inputs=["-loop","1",*fps,"-i",background,"-i",src]
        if closing:
            inputs+=["-loop","1",*fps,"-i",work/"end.png"]
            filt+=f"[base];[2:v]format=rgba,fade=t=in:st=0:d=0.35:alpha=1,setpts=PTS+{active:.4f}/TB[end];[base][end]overlay=enable='gte(t,{active:.4f})'"
        run(*inputs,"-filter_complex_threads","2","-filter_complex",filt,"-frames:v",frames,"-an",*codec,dest)
    concat.append("file '"+dest.name+"'")
    metadata+=["[CHAPTER]","TIMEBASE=1/1000",f"START={round(start*1000)}",f"END={round(elapsed*1000)}","title="+chapter["title"]]
    print(chapter["title"],frames,flush=True)
(work/"sequence.ffconcat").write_text("\n".join(concat)+"\n")
(work/"chapters.ffmeta").write_text("\n".join(metadata)+"\n")
# Normalize the video clock before writing the chapter track. Some MP4 muxers
# overflow chapter durations when combining a concat demuxer with WebVTT clocks.
intermediate=work/"captioned.mp4"
run("-f","concat","-safe","0","-i",work/"sequence.ffconcat","-i",work/"narration.wav","-i",assets/"case-walkthrough.vtt","-map","0:v:0","-map","1:a:0","-map","2:s:0","-map_chapters","-1","-c:v","copy","-video_track_timescale","24000","-c:a","aac","-b:a","96k","-c:s","mov_text","-enc_time_base:s","1:1000","-metadata:s:s:0","language=eng","-disposition:s:0","0",intermediate)
run("-i",intermediate,"-f","ffmetadata","-i",work/"chapters.ffmeta","-map","0:v:0","-map","0:a:0","-map","0:s:0","-map_metadata","1","-map_chapters","1","-c","copy","-movflags","+faststart",assets/"case-walkthrough.mp4")
