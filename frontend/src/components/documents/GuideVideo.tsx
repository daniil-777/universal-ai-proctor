import { ProcessingFilm } from '@/components/ProcessingFilm';
import { recapTime } from '@/lib/videoSummaryTypes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Aperture, Camera, Film, ScanLine } from 'lucide-react';
import type { DocumentGuide } from '@cueveris/document-intelligence';
import { Button } from '@/components/ui/button';
import { useApp } from '@/lib/store';
import { getDeviceEngine } from '@/lib/deviceGuide/import';
import { frameImage } from '@/lib/deviceGuide/images';
import { StageReferences } from './StageReferences';

export interface FrameSuggestion {stageId: string; seconds: number; cue: string; method: 'Visible text' | 'Browser vision' | 'Text and vision' | 'Reference photo'; reason:string}
interface Props {
  guide: DocumentGuide;
  file?: File | null;
  fallbackUrl?: string | null;
  resumeAt: number;
  completedIds?:string[];
  selectedStageId: string;
  onTime: (seconds: number) => void;
  onSuggest: (item: FrameSuggestion | null) => void;
}
export function GuideVideo({guide, file, fallbackUrl, resumeAt, completedIds, selectedStageId, onTime, onSuggest}: Props) {
  const app = useApp();
  const d = app.deviceGuide;
  const video = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const previous = useRef<{stageId:string;seconds:number}>();
  const [ranking,setRanking] = useState<{stageId:string;score:number}[]>([]);
  const [fileUrl, setFileUrl] = useState('');
  const [message, setMessage] = useState('');
  const [frameReading, setFrameReading] = useState('');
  const [calculation, setCalculation] = useState<{phase: string; seconds: number} | null>(null);
  const busy = calculation !== null;
  const [automatic, setAutomatic] = useState(false);
  const [localVision, setLocalVision] = useState(true);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const lastScan = useRef(-Infinity);
  const stream = app.liveStream;
  const url = file ? fileUrl : fallbackUrl || '';
  const hasVideo = !!(file || url || stream);
  const cancel = useCallback(() => { request.current?.abort(); request.current = null; setCalculation(null); }, []);
  useEffect(() => {
    const local = file ? URL.createObjectURL(file) : '';
    setFileUrl(local);
    return () => { if (local) URL.revokeObjectURL(local); };
  }, [file]);
  useEffect(() => {
    const element = video.current;
    if (element) element.srcObject = stream;
    return () => { if (element) element.srcObject = null; };
  }, [stream, hasVideo]);
  useEffect(() => () => { request.current?.abort(); }, []);

  const check = useCallback(async () => {
    const element = video.current;
    if (!element || request.current || !guide.graph.stages.length) return;
    const reader=getDeviceEngine();
    const job = new AbortController();
    const time = element.currentTime;
    lastScan.current = time;
    request.current = job;
    const showPhase = (phase: string) => {
      if (request.current === job) setCalculation(current =>
        current?.phase === phase && current.seconds === time ? current : {phase, seconds: time});
    };
    showPhase('Capturing the video frame');
    setMessage(''); setFrameReading(''); setRanking([]); onSuggest(null);
    try {
      let frame = await frameImage(element);
      if (job.signal.aborted) return;
      showPhase('Reading visible frame text');
      let visible = await reader.readFrame(frame, d.language, job.signal);
      // Chromium can report HAVE_CURRENT_DATA before drawing the first paused frame.
      // Retry the same timestamp once with the warm reader after the decoder has painted.
      if (!visible.trim() && !job.signal.aborted && time === 0 && element.paused && element.currentTime === time) {
        frame = await frameImage(element);
        visible = await reader.readFrame(frame, d.language, job.signal);
      }
      if (job.signal.aborted) return;
      setFrameReading(visible.slice(0, 1200));
      showPhase('Comparing stage evidence');
      const decision=await reader.judgeFrame(guide.graph,{text:visible,seconds:time,image:frame},
        {previous:previous.current,completedIds},{policy:localVision?'auto':'off',signal:job.signal,
          onProgress:event=>{ showPhase(event.phase==='loading'?'Loading browser vision':'Checking the scene'); }});
      if (job.signal.aborted) return;
      const item:FrameSuggestion | null = decision.stageId ? {stageId:decision.stageId,seconds:time,cue:decision.cue,reason:decision.reason,
        method:decision.method==='reference'?'Reference photo':decision.method==='combined'?'Text and vision':decision.method==='vision'?'Browser vision':'Visible text'} : null;
      if (item) previous.current={stageId:item.stageId,seconds:time};
      setRanking(decision.candidates.slice(0,3)); onSuggest(item);
      setMessage(item?'':decision.reason);
    } catch (error) {
      if (!job.signal.aborted) { onSuggest(null); setMessage(error instanceof Error ? error.message : String(error)); setAutomatic(false); }
    } finally { if (request.current === job) { request.current = null; setCalculation(null); } }
  }, [guide, d.language, localVision, onSuggest, completedIds]);
  useEffect(() => {
    if (!automatic || !playing || !ready) return;
    const timer = window.setInterval(() => {
      const element = video.current;
      if (!document.hidden && element && !element.paused && !element.seeking && element.currentTime - lastScan.current >= 8) void check();
    }, 650);
    return () => window.clearInterval(timer);
  }, [automatic, check, playing, ready]);
  return <section className="doc-card doc-video" aria-labelledby="local-video-title">
    <div className="doc-card-title"><h2 id="local-video-title"><Film aria-hidden="true"/>Video guidance</h2><span>{stream ? 'Live camera' : file?.name || (url ? app.sourceName : 'On this device')}</span></div>
    {hasVideo ? <video ref={video} playsInline controls autoPlay={!!stream} muted={!!stream} src={stream ? undefined : url || undefined}
      onLoadedMetadata={e => { if (!stream && resumeAt > 0 && Number.isFinite(e.currentTarget.duration)) e.currentTarget.currentTime = Math.min(resumeAt, e.currentTarget.duration); }}
      onLoadedData={() => setReady(true)} onError={() => {cancel(); setReady(false); setMessage('This recording could not be decoded. Try an H.264 MP4 or WebM file.');}}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={e => onTime(e.currentTarget.currentTime)}
      onSeeking={() => { cancel(); onSuggest(null); setMessage(''); setFrameReading(''); setRanking([]); previous.current=undefined; lastScan.current = -Infinity; }}
    /> : <div className="doc-video-empty"><span className="doc-video-aperture" aria-hidden="true"><Aperture size={32}/></span><p>Add the recording that goes with this guide.</p></div>}
    <div className="doc-video-tools">
    {calculation && <ProcessingFilm kind="stages" title={calculation.phase}
      detail={'Frame at ' + recapTime(calculation.seconds) + ' · ' + guide.graph.stages.length + (guide.graph.stages.length === 1 ? ' guide stage' : ' guide stages')}
      action={<button type="button" className="processing-film-action" onClick={() => {
        cancel(); setAutomatic(false); setMessage('Frame check canceled.');
      }}>Cancel check</button>}/>}
    <div className="doc-actions">
      <Button variant="outline" onClick={() => picker.current?.click()}><Film/> {file || url ? 'Change video' : 'Choose local video'}</Button>
      <input type="file" ref={picker} accept="video/*,.m4v,.mkv" hidden aria-label="Choose local video file" onChange={e => {
        const next = e.target.files?.[0]; e.target.value = '';
        if (next) { app.stopLiveVideo(); d.setVideo(next); }
      }}/>
      <Button variant="outline" disabled={cameraBusy} onClick={async () => {
        if (stream) { app.stopLiveVideo(); return; }
        setCameraBusy(true);
        try { if (await app.startLiveVideo('camera')) d.setVideo(null); } finally { setCameraBusy(false); }
      }}><Camera/>{stream ? 'Stop camera' : 'Use camera'}</Button>
      {hasVideo && <Button disabled={!ready || busy || !guide.graph.stages.length} onClick={() => void check()}><ScanLine/>{busy ? 'Reading frame…' : 'Check current frame'}</Button>}
    </div>
    {hasVideo && <div className="doc-switches"><label><input type="checkbox" checked={automatic} onChange={e => {setAutomatic(e.target.checked); if (!e.target.checked) cancel();}}/> Check during playback</label>
      <label><input type="checkbox" checked={localVision} onChange={e => {cancel(); setLocalVision(e.target.checked);}}/> Use browser vision when labels are unclear</label>
      {localVision && <p>Clear labels use text matching. The visual model loads on first use for ambiguous frames.</p>}</div>}
    <StageReferences graph={guide.graph} selectedStageId={selectedStageId} onChange={() => {
      cancel(); previous.current=undefined; setRanking([]); setMessage(''); onSuggest(null);
    }}/>
    {frameReading && <details><summary>Text read from this frame</summary><p>{frameReading}</p></details>}
    {ranking.length>0 && <details><summary>Stage evidence ranking</summary><ol>{ranking.map(candidate=><li key={candidate.stageId}>{guide.graph.stages.find(stage=>stage.id===candidate.stageId)?.title} · {candidate.score.toFixed(2)}</li>)}</ol><small>Relative evidence scores for this frame.</small></details>}
    <p role="status" className={calculation ? "sr-only" : undefined}>{calculation?.phase || message}</p></div>
  </section>;
}
