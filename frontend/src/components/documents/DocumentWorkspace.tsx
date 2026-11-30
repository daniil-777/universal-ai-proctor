import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Download, FileText, ListChecks, ScanEye, Trash2 } from 'lucide-react';
import { assessStageReadiness, retainEligibleConfirmations, type DocumentGuide } from '@cueveris/document-intelligence';
import {analyzeDocumentFields} from '@cueveris/document-intelligence/fields';
import type { DocumentKeyFindings } from '@cueveris/document-intelligence/findings';
import {sourcePart, type Confirmation} from '@/lib/deviceGuide/session';
import { Button } from '@/components/ui/button';
import { Brand } from '@/components/Brand';
import { useApp } from '@/lib/store';
import { DocumentImport } from './DocumentImport';
import { CitationLink, SourceInspector, type SourceLocation } from './SourceInspector';
import { GuideVideo, type FrameSuggestion } from './GuideVideo';
import { KeyFindingsBanner, KeyFindingsPanel } from './KeyFindingsPanel';
import { resolveKeyFindings, type GuideWithDiagnostics } from './findingsBridge';

function saveGuide(
  guide: DocumentGuide,
  confirmations: Confirmation[],
  videoName: string,
  acceptedConditions: string[],
  reviewed: string[],
  findings: DocumentKeyFindings | null,
) {
  const readings = guide.sources.map(source => analyzeDocumentFields(source));
  const enriched = guide as GuideWithDiagnostics;
  const payload = {
    ...guide,
    ...(findings ? { keyFindings: findings } : {}),
    ...(enriched.pipelineDiagnostics ? { pipelineDiagnostics: enriched.pipelineDiagnostics } : {}),
    documentFields: readings.flatMap(r => r.fields),
    fieldReviewCandidates: readings.flatMap(r => r.reviewCandidates),
    video: videoName || null,
    confirmations,
    acceptedConditions,
    reviewedStageIds: reviewed,
  };
  const data = new Blob([JSON.stringify(payload, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url; link.download = 'cueveris-document-guide.json';
  link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const clock = (s:number) => Math.floor(s/60) + ':' + String(Math.floor(s%60)).padStart(2, '0');

export default function DocumentWorkspace() {
  const app = useApp();
  const d = app.deviceGuide;
  const guide = d.guide;
  const [inspected, setInspected] = useState<SourceLocation | null>(null);
  const findings = useMemo(() => resolveKeyFindings(guide), [guide]);
  const file = d.video ?? app.sourceFile;
  const mediaIdentity = app.liveStream?.id || (file ? [file.name, file.size, file.lastModified].join('/') : app.videoUrl || '');
  // Even a replacement with identical file metadata is a new observation context.
  const previous = useRef(file);
  const fileVersion = useRef(0);
  if (previous.current !== file) { previous.current = file; fileVersion.current++; }
  if (!guide) return null;
  const source = guide.sources.find(item => item.id === inspected?.sourceId);
  return <div className="doc-workspace"><div className="doc-header"><Brand/><Button variant="ghost" onClick={() => app.setIntroDone(false)}><ArrowLeft/>Session setup</Button></div>
    <GuideSession key={d.revision + ':' + mediaIdentity + ':' + fileVersion.current} guide={guide} findings={findings} inspect={setInspected}/>
    {source && <SourceInspector key={source.id + ':' + (inspected.page ?? 1) + ':' + (inspected.blockId ?? '')} source={source} location={inspected} findings={findings} close={() => setInspected(null)}/>}
  </div>;
}

function GuideSession({guide, findings, inspect}: {guide:DocumentGuide; findings:DocumentKeyFindings | null; inspect:(where:SourceLocation) => void}) {
  const a = useApp(), d = a.deviceGuide;
  const file = d.video ?? a.sourceFile;
  const media = a.liveStream?.id || (file ? '' : a.videoUrl || '');
  const [saved] = useState(() => {
    const snapshot = d.session.current;
    return snapshot?.revision === d.revision && snapshot.file === file && snapshot.media === media ? snapshot : null;
  });
  const [selected, setSelected] = useState(saved?.selected || guide.graph.stages[0]?.id || '');
  const [confirmations, setConfirmations] = useState<Confirmation[]>(saved?.confirmations ?? []);
  const [reviewed, setReviewed] = useState<string[]>(saved?.reviewed ?? []);
  const [accepted, setAccepted] = useState<string[]>(saved?.accepted ?? []);
  const [suggestion, setSuggestion] = useState<FrameSuggestion | null>(null);
  const [now, setNow] = useState(saved?.seconds ?? 0);
  const [showStages, setShowStages] = useState(true);
  const stageList = useId();
  const briefId = useId();
  const [announcement, setAnnouncement] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  const stageIdSet = useMemo(() => new Set(guide.graph.stages.map(s => s.id)), [guide.graph.stages]);
  useEffect(() => { d.session.current = {revision:d.revision, file, media, selected, confirmations, reviewed, accepted, seconds:now}; },
    [d.session, d.revision, file, media, selected, confirmations, reviewed, accepted, now]);
  useEffect(() => { title.current?.focus({preventScroll:true}); }, []);
  const onSuggest = useCallback((item: FrameSuggestion | null) => setSuggestion(item), []);
  const hasMedia = !!(file || a.liveStream || a.videoUrl);
  const timeline = useMemo(() => [...confirmations].sort((a, b) => (a.seconds ?? -1) - (b.seconds ?? -1)), [confirmations]);
  const upcoming = timeline.findIndex(event => event.seconds !== null && event.seconds > now + .1);
  const visible = upcoming < 0 ? timeline.length : upcoming;
  // Playback ticks within the same confirmed interval must keep the frame reader's context stable.
  const completedIds = useMemo(() => timeline.slice(0, visible).map(event => event.stageId), [timeline, visible]);
  const completed = useMemo(() => new Set(completedIds), [completedIds]);
  const readiness = useMemo(() => assessStageReadiness(guide.graph, completed, {reviewedStageIds:reviewed, acceptedConditions:accepted}), [guide, completed, reviewed, accepted]);
  const stageStates = new Map(readiness.map(item => [item.stageId, item.status]));
  const stage = guide.graph.stages.find(s => s.id === selected);
  const state = readiness.find(s => s.stageId === selected);
  const next = readiness.find(s => s.eligible && s.stageId !== selected)?.stageId;
  const total = guide.graph.stages.length;
  const activeSuggestion = suggestion && guide.graph.stages.find(s => s.id === suggestion.stageId);
  const visibleStages = showStages ? guide.graph.stages : [];
  const stageLabels = {ready: 'Ready', waiting: 'Waiting', decision: 'Decision required', review: 'Needs review', complete: 'Confirmed'};
  const issues = guide.graph.issues.filter(issue => issue.stageIds.includes(selected));
  const links = guide.graph.edges.filter(edge => edge.to === selected || edge.from === selected);
  const revalidate = (history:Confirmation[], conditions:string[]) =>
    retainEligibleConfirmations(guide.graph,history,{reviewedStageIds:reviewed,acceptedConditions:conditions});
  return <main className="doc-main">
    <header className="doc-heading"><div><h1 tabIndex={-1} ref={title}>Document guide</h1>
      <p>{guide.sources.length} {guide.sources.length === 1 ? 'source' : 'sources'} · {total} {total === 1 ? 'stage' : 'stages'} · {completed.size} confirmed</p></div>
      <Button variant="outline" onClick={() => saveGuide(guide, confirmations, file?.name || a.sourceName, accepted, reviewed, findings)}><Download/>Export guide</Button>
    </header>
    {findings && total > 0 && <KeyFindingsBanner findings={findings} targetId={briefId}/>}
    {findings && total === 0 && <KeyFindingsPanel id={briefId} findings={findings} inspect={inspect} prominent/>}
    <div className="doc-layout"><div className="doc-media-column">
      <GuideVideo guide={guide} file={file} fallbackUrl={a.videoUrl} completedIds={completedIds} selectedStageId={selected} resumeAt={saved?.seconds ?? 0} onTime={setNow} onSuggest={onSuggest}/>
      {activeSuggestion && <section className="doc-match" aria-label="Suggested stage" aria-live="polite"><div><span className="doc-match-label"><ScanEye aria-hidden="true"/>Frame suggestion · {clock(suggestion.seconds)}</span>
        <b>{activeSuggestion.title}</b><p>{suggestion.method} · {suggestion.cue}</p>{suggestion.reason && <p>{suggestion.reason}</p>}</div>
        <Button variant="outline" onClick={() => setSelected(activeSuggestion.id)}>Inspect suggestion</Button></section>}
      <section className="doc-card doc-sources"><h2><FileText aria-hidden="true"/>Source library</h2>
        <ul>{guide.sources.map(source => <li key={source.id}><FileText aria-hidden="true"/><button onClick={() => inspect({sourceId:source.id})}><b>{source.name}</b><small>{source.pages} {sourcePart(source.name)}{source.pages === 1 ? '' : 's'} · {source.blocks.length} text blocks{source.warnings.length > 0 && ' · review notes'}</small></button>
          <button className="doc-icon-button" onClick={() => { if (guide.sources.length === 1) a.setIntroDone(false); void d.remove(source.id); }} aria-label={'Remove ' + source.name}><Trash2 size={16}/></button>
          {!!source.warnings.length && <details><summary>Reader notes</summary>{source.warnings.map((warning,i) => <p key={i}>{warning}</p>)}</details>}</li>)}</ul>
        <DocumentImport compact/>
      </section>
    </div>
    <section className="doc-card doc-stages" aria-label="Document stages"><div className="doc-card-title"><h2><ListChecks aria-hidden="true"/>Stages</h2>{total > 0 && <span>{completed.size} / {total} confirmed</span>}</div>
      {total === 0 ? <div className="doc-stage-body"><h3>No stages identified</h3><p>Open a source page to review the reading, or add another document with process instructions.</p></div> : <>
        <progress className="doc-confirm-progress" value={completed.size} max={total} aria-label="Manually confirmed stages"/>
        <div className="doc-stage-picker"><label>Current stage<select value={selected} onChange={e => setSelected(e.target.value)}>{guide.graph.stages.map((s,i) => <option key={s.id} value={s.id}>{i+1}. {s.title}</option>)}</select></label>
          <button aria-controls={stageList} aria-expanded={showStages} onClick={() => setShowStages(!showStages)}>{showStages ? 'Hide stage list' : 'Show all stages'}</button></div>
        <ol className="doc-stage-list" id={stageList} aria-label="Stage outline" hidden={!visibleStages.length}>{visibleStages.map((s,i) => {
          const status = stageStates.get(s.id);
          return <li key={s.id}><button type="button" data-readiness={status} aria-current={selected === s.id ? 'step' : undefined} onClick={() => setSelected(s.id)}>
            <span className="doc-stage-number">{completed.has(s.id) ? <Check aria-hidden="true" size={15}/> : i+1}</span>
            <span className="doc-stage-title">{s.title}<small>{stageLabels[status]}{activeSuggestion?.id === s.id && ' · Suggested by frame'}</small></span><ChevronRight aria-hidden="true" size={15}/>
          </button></li>;})}</ol>
        {stage && state && <div className="doc-stage-body" key={stage.id}><h3>{stage.title}</h3>
          {([['Objective', stage.row.objective], ['Actions', stage.row.actions], ['Tools', stage.row.instruments], ['Completion criteria', stage.row.criteria], ['Duration', stage.row.duration]] as const).map(([label,value]) => value && <div className="doc-field" key={label}><h4>{label}</h4><p>{value}</p></div>)}
          {!!links.length && <details className="doc-relations"><summary>Process connections ({links.length})</summary><ul>{links.map((edge,i) => { const other = guide.graph.stages.find(s => s.id === (edge.from === selected ? edge.to : edge.from)); return <li key={i}>
            <button onClick={() => setSelected(other.id)}>{edge.to === selected ? 'From ' : 'To '}{other.title}<ArrowUpRight size={13}/></button><small>{edge.kind}{edge.condition && ' · ' + edge.condition}{edge.review && ' · needs review'}</small></li>; })}</ul></details>}
          <details className="doc-evidence" open={stage.review || undefined}><summary>Source evidence ({stage.citations.length})</summary>
            {stage.citations.map((citation,i) => <CitationLink key={i} citation={citation} inspect={inspect}/>)}</details>
          {state.reasons.map(reason => <p className="doc-review-note" key={reason}>{reason}</p>)}
          {stage.review && !reviewed.includes(selected) && <Button variant="outline" onClick={() => setReviewed(prior => [...prior,selected])}>I reviewed the source evidence</Button>}
          {Object.entries(stage.alternatives).map(([field,choices]) => <div className="doc-field" key={field}><h4>Conflicting {field}</h4>{choices.map((choice,i) => <p key={i}>{choice.value} · {choice.citations[0]?.sourceName}</p>)}</div>)}
          {state.checks.map(check => <label className="doc-check" key={check.id}><input type="checkbox" checked={accepted.includes(check.id)} onChange={e => {
            const conditions = e.target.checked ? [...accepted,check.id] : accepted.filter(id => id !== check.id);
            setAccepted(conditions);
            setConfirmations(history => revalidate(history,conditions));
          }}/>{check.label}</label>)}
          <div className="doc-confirm"><Button variant={completed.has(selected) ? 'outline' : 'default'} disabled={!completed.has(selected) && !state.eligible}
            onClick={() => {
              if (completed.has(selected)) { setConfirmations(history => revalidate(history.filter(event => event.stageId !== selected),accepted)); setAnnouncement('Confirmation withdrawn.'); }
              else { setConfirmations(previous => [...previous.filter(event => event.stageId !== selected), {stageId:selected, seconds:hasMedia ? now : null, at:new Date().toISOString(), kind:'operator'}]); setAnnouncement(stage.title + ' confirmed by operator.'); }
            }}>{completed.has(selected) ? 'Undo confirmation' : 'Confirm stage manually'}</Button>
            {next && <Button variant="ghost" onClick={() => setSelected(next)}>Next ready stage <ChevronRight/></Button>}</div>
          {completed.has(selected) && <p className="doc-confirmed"><Check size={15}/>Operator confirmed{hasMedia && ' at ' + clock(confirmations.find(event => event.stageId === selected)?.seconds ?? 0)}</p>}
          <span className="sr-only" role="status">{announcement}</span>
          {!!issues.length && <details><summary>Stage review notes</summary>{issues.map((issue,i) => <p key={i}>{issue.message}</p>)}</details>}
        </div>}
      </>}
      {!!guide.graph.principleEvidence.length && <details className="doc-general"><summary>Guidance principles</summary>{guide.graph.principleEvidence.map((p,i) => <div key={i}><b>{p.text}</b>{p.citations[0] && <CitationLink citation={p.citations[0]} inspect={inspect}/>}</div>)}</details>}
      {!!guide.graph.issues.filter(i => !i.stageIds.length).length && <details className="doc-general"><summary>Guide review notes</summary>{guide.graph.issues.filter(i => !i.stageIds.length).map((i,n) => <p key={n}>{i.message}</p>)}</details>}
    </section></div>
    {findings && total > 0 && <KeyFindingsPanel id={briefId} findings={findings} inspect={inspect} onSelectStage={setSelected} availableStageIds={stageIdSet}/>}
  </main>;
}
