import { ProcessingFilm } from '@/components/ProcessingFilm';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Citation, DocumentSource, DocumentBlock } from '@cueveris/document-intelligence';
import { previewDocumentPage, READER_LIMITS } from '@cueveris/document-intelligence/formats';
import type {PageProposal, ModelProgress} from '@cueveris/document-intelligence/browser';
import { analyzeDocumentFields } from '@cueveris/document-intelligence/fields';
import type { DocumentKeyFindings } from '@cueveris/document-intelligence/findings';
import './field-review.css';
import './key-findings.css';
import { assetBase, getDeviceEngine } from '@/lib/deviceGuide/import';
import { sourcePart } from '@/lib/deviceGuide/session';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useApp } from '@/lib/store';
import {
  extractBlockDiagnostics,
  extractPageDiagnostics,
  resolveKeyFindings,
  type BlockAnomalySummary,
  type BlockDiagnostics,
} from './findingsBridge';

export type SourceLocation = {sourceId: string; page?: number; blockId?: string};
type Props = {source: DocumentSource; location: SourceLocation; findings?: DocumentKeyFindings | null; close: () => void};

export function SourceInspector({source, location, findings, close}: Props) {
  const d = useApp().deviceGuide;
  const file = d.original(source.id);
  const [page, setPage] = useState(location.page ?? 1);
  const [selected, setSelected] = useState(location.blockId ?? '');
  const [preview, setPreview] = useState<{url: string; blob: Blob} | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [editing, setEditing] = useState<string | null | undefined>();
  const [draft, setDraft] = useState('');
  const [origin, setOrigin] = useState<DocumentBlock['derivedFrom']>();
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState('');
  const [proposals, setProposals] = useState<PageProposal[]>([]);
  const [additionalVisual,setAdditionalVisual]=useState(false);
  const [deferred, setDeferred] = useState<'figure'|'passages'|null>(null);
  const [unresolved, setUnresolved] = useState(0);
  const [progress, setProgress] = useState<ModelProgress | null>(null);
  const job = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const blocks = useMemo(() => source.blocks.filter(block => block.page === page), [source.blocks, page]);
  const {fields,reviewCandidates}=useMemo(()=>analyzeDocumentFields(source,{page}),[source,page]);
  const activeFindings = useMemo(() => findings ?? resolveKeyFindings(d.guide), [findings, d.guide]);
  const blockDiagnostics = useMemo(() => {
    const map = new Map<string, BlockDiagnostics>();
    for (const block of blocks) {
      const diag = extractBlockDiagnostics(source, page, block, activeFindings);
      if (diag) map.set(block.id, diag);
    }
    return map;
  }, [blocks, source, page, activeFindings]);
  const pageDiagnostics = useMemo(
    () => extractPageDiagnostics(source, page, activeFindings),
    [source, page, activeFindings],
  );
  const current = blocks.find(block => block.id === selected);
  const currentDiag = current ? blockDiagnostics.get(current.id) ?? null : null;
  const combinedAnomalies = useMemo(() => {
    const seen = new Set<string>();
    const out: BlockAnomalySummary[] = [];
    for (const item of [...(currentDiag?.anomalies ?? []), ...(pageDiagnostics?.pageAnomalies ?? [])]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }, [currentDiag, pageDiagnostics]);
  const widget = editing ? blocks.find(block => block.id === editing)?.formField : undefined;
  const box = current?.bbox;
  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    setPreview(null); setPreviewError(''); setEditing(undefined); setProposals([]); setMessage(''); setReading(false); setProgress(null); setUnresolved(0); setDeferred(null); setAdditionalVisual(false);
    if (file) void previewDocumentPage(file, page, {assetBase: assetBase(), signal:controller.signal}).then(blob => {
      if (blob && !controller.signal.aborted) { url = URL.createObjectURL(blob); setPreview({url, blob}); }
    }).catch(error => { if (!controller.signal.aborted) setPreviewError(String(error)); });
    return () => { controller.abort(); job.current?.abort(); if (url) URL.revokeObjectURL(url); };
  }, [file, page]);
  useEffect(() => {
    // Suggestions cite a particular reading. Editing that reading invalidates the pending proposals.
    job.current?.abort();
    setProposals([]); setDeferred(null); setUnresolved(0); setReading(false); setProgress(null); setAdditionalVisual(false);
  }, [source.blocks]);
  useEffect(() => {
    if (selected) list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({block:'nearest'});
  }, [selected]);
  const edit = (id: string | null, text: string, proposal?: DocumentBlock['derivedFrom']) => { setEditing(id); setOrigin(proposal); setDraft(text); setMessage(''); };
  const save = async () => {
    const text = widget ? widget.label + ': ' + draft.trim() : draft;
    try { await d.edit(source.id, editing ?? null, page, text, origin); setEditing(undefined); setMessage('Source updated. The stage list has been rebuilt.'); }
    catch (error) { setMessage(String(error)); }
  };
  const ask = async (visual:boolean, remaining=false, requested=false) => {
    job.current?.abort();
    const controller=new AbortController(); job.current=controller;
    setReading(true); setProposals([]); setMessage(''); setProgress(null); setUnresolved(0); setDeferred(null); setAdditionalVisual(false);
    try {
      const result=await getDeviceEngine().reviewPage(source,page,visual ? 'figure':'passages',{
        graph:d.guide?.graph, image:visual ? preview?.blob : undefined, signal:controller.signal,
        remaining, policy:remaining||requested?'requested':'auto',
        onProgress:event=>{ if (!controller.signal.aborted) setProgress(event); },
      });
      if (controller.signal.aborted) return;
      if (visual && !remaining && result.proposals.some(proposal=>proposal.method!=='browser-model')) setAdditionalVisual(true);
      if (result.deferred) setDeferred(visual?'figure':'passages');
      setProposals(result.proposals); setMessage(result.reason + (result.backend ? ' · ' + result.backend.toUpperCase() : ''));
      setUnresolved(!visual && !remaining && result.unresolved && result.proposals.some(p=>p.method!=='browser-model') ? result.unresolved : 0);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'This browser could not finish reading the page.');
    } finally {
      if (!controller.signal.aborted) { setReading(false); setProgress(null); }
    }
  };
  const cancelReading=()=>{ job.current?.abort(); setReading(false); setProgress(null); setMessage('Reading canceled.'); };
  const activity = (progress?.phase === 'loading' ? 'Loading the browser model' + (progress.total ? ' · ' + Math.round(100*(progress.loaded || 0)/progress.total) + '% of ' + (progress.file?.split('/').pop() || 'file') : '…') : progress?.phase === 'generating' ? 'Interpreting the evidence in this browser…' : 'Reading the source…');
  return <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent className="doc-dialog">
    <DialogHeader><DialogTitle>{source.name}</DialogTitle><DialogDescription>Inspect the source and correct a reading to update the stages.</DialogDescription></DialogHeader>
    <div className="doc-page-nav"><label>Source {sourcePart(source.name)} <select value={page} onChange={e => {setPage(Number(e.target.value)); setSelected('');}}>{Array.from({length:Math.min(source.pages, READER_LIMITS.pages)},(_,i) => <option value={i+1} key={i}>{i+1}</option>)}</select> of {source.pages}</label></div>
    <div className="doc-inspect-scroll">
      {preview && <figure className="doc-page-image"><img src={preview.url} alt={'Original page ' + page + ' of ' + source.name}/>
        {box && <span aria-hidden="true" style={{left:(box[0]*100)+'%',top:(box[1]*100)+'%',width:((box[2]-box[0])*100)+'%',height:((box[3]-box[1])*100)+'%'}}/>}</figure>}
      {previewError && <p role="status">{previewError}</p>}
      {fields.length>0 && <details className="doc-field-review"><summary>Document fields ({fields.length})</summary>
        <dl>{fields.map((field,i)=><div key={i}><dt>{field.label}</dt><dd><button type="button" onClick={()=>{setSelected(field.valueBlockId); setEditing(undefined);}}>{field.value}</button></dd></div>)}</dl>
      </details>}
      {reviewCandidates.length>0 && <details className="doc-field-review"><summary>Possible field pairs ({reviewCandidates.length})</summary>
        <p>Select the label and value to check the reading against the page.</p>
        <dl>{reviewCandidates.map(field=><div key={field.labelBlockId+'-'+field.valueBlockId}>
          <dt><button type="button" onClick={()=>{setSelected(field.labelBlockId);setEditing(undefined);}}>{field.label}</button></dt>
          <dd><button type="button" onClick={()=>{setSelected(field.valueBlockId);setEditing(undefined);}}>{field.value}</button><small>{{'uncertain-ocr':'Check transcription','vertical-layout':'Value below label','missing-label':'Check printed label','printed-on-form':'Printed outside a saved control'}[field.reviewReason!]}</small></dd>
        </div>)}</dl></details>}
      <div className="doc-source-blocks" ref={list}>
        {blocks.map(block => {
          const diag = blockDiagnostics.get(block.id);
          return <button type="button" key={block.id} aria-current={block.id === selected ? 'true' : undefined}
            onClick={() => {setSelected(block.id); setEditing(undefined);}}>
            <span className="doc-block-head">
              <small>{block.kind} · {block.method}{block.confidence === undefined ? '' : ' · recognition score ' + Math.round(block.confidence*100) + '%'}</small>
              {diag && <span className="doc-diag-pills">
                {diag.assertionLabel && <span className={'doc-diag-pill doc-diag-pill--' + diag.assertionLabel.toLowerCase()}>{diag.assertionLabel}</span>}
                {diag.calibratedConfidence !== undefined && <span className="doc-diag-pill">Calibrated {Math.round(diag.calibratedConfidence * 100)}%</span>}
                {diag.anomalies.length > 0 && <span className="doc-diag-pill doc-diag-pill--alert">Anomaly</span>}
                {diag.conflicts.length > 0 && <span className="doc-diag-pill doc-diag-pill--alert">Conflict</span>}
              </span>}
            </span>
            <span>{block.text}</span>
          </button>;
        })}
        {!blocks.length && <p>No readable text on this page. Inspect the image and add a stage if you can identify one.</p>}
      </div>
      {(currentDiag || combinedAnomalies.length > 0) && (
        <section className="doc-diag-panel" aria-label="Block pipeline diagnostics">
          <div className="doc-diag-panel-head">
            <strong>{currentDiag ? 'Block diagnostics' : 'Page anomaly diagnostics'}</strong>
            <span className="doc-diag-pills">
              {currentDiag?.assertionLabel && (
                <span className={'doc-diag-pill doc-diag-pill--' + currentDiag.assertionLabel.toLowerCase()}>
                  {currentDiag.assertionLabel}
                </span>
              )}
              {currentDiag?.calibratedConfidence !== undefined && (
                <span className="doc-diag-pill">
                  Calibrated confidence {Math.round(currentDiag.calibratedConfidence * 100)}%
                </span>
              )}
              {pageDiagnostics?.qualityGrade && (
                <span className="doc-diag-pill">
                  Quality: {pageDiagnostics.qualityGrade}
                </span>
              )}
            </span>
          </div>
          {currentDiag && currentDiag.conflicts.length > 0 && (
            <ul className="doc-diag-items" aria-label="Detected conflicts">
              {currentDiag.conflicts.map(conflict => (
                <li key={conflict.id}>
                  <span className="doc-diag-pill doc-diag-pill--alert">{conflict.code.replace(/-/g, ' ')}</span>{' '}
                  {conflict.message}
                </li>
              ))}
            </ul>
          )}
          {combinedAnomalies.length > 0 && (
            <ul className="doc-diag-items" aria-label="Detected anomalies">
              {combinedAnomalies.map(anomaly => (
                <li key={anomaly.id}>
                  <div>
                    <span className="doc-diag-pill doc-diag-pill--alert">
                      {anomaly.severity} anomaly · {anomaly.score.toFixed(2)}
                    </span>{' '}
                    {anomaly.summary}
                  </div>
                  {anomaly.attributions.length > 0 && (
                    <div className="kf-diffi-list">
                      {anomaly.attributions.map(attr => (
                        <div key={attr.feature} className="kf-diffi-row">
                          <div className="kf-diffi-top">
                            <span>{attr.feature}</span>
                            <span className="kf-num">{Math.round(attr.importance * 100)}% · z={attr.zScore.toFixed(1)}</span>
                          </div>
                          <span>{attr.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {currentDiag && currentDiag.reasonCodes.length > 0 && (
            <div className="kf-reason-list" aria-label="Feature attribution reason codes">
              {currentDiag.reasonCodes.map(reason => {
                const sign = reason.contribution >= 0 ? '+' : '';
                const tone = reason.direction === 'negative' ? 'negative' : reason.direction === 'positive' ? 'positive' : 'neutral';
                return (
                  <span key={reason.code} className="kf-reason-chip" title={reason.code}>
                    <span>{reason.label}</span>
                    <span className={'kf-reason-delta kf-reason-delta--' + tone}>
                      {sign}{reason.contribution.toFixed(2)}
                    </span>
                  </span>
                );
              })}
            </div>
          )}
        </section>
      )}
      {current?.derivedFrom && <p>{current.derivedFrom.method === 'source-evidence' ? 'Reviewed source passage' : 'Reviewed model suggestion'} · {current.derivedFrom.quote}</p>}
      {current?.originalText && <details><summary>Original reading</summary><p>{current.originalText}</p></details>}
      <div className="doc-actions">
        {current && <Button variant="outline" onClick={() => edit(current.id, current.formField?.value ?? current.cells?.join('\t') ?? current.text)}>Correct this reading</Button>}
        <Button variant="outline" onClick={() => edit(null, 'Stage: ')}>Add a stage from this page</Button>
      </div>
      {editing !== undefined && <div className="doc-edit"><label>{widget ? 'Reviewed value for ' + widget.label : 'Reviewed source text'}<textarea autoFocus rows={widget ? 2 : 4} value={draft} maxLength={widget ? 5998 - widget.label.length : 6000} onChange={e => setDraft(e.target.value)}/></label>
        <div className="doc-actions"><Button onClick={() => void save()} disabled={!draft.trim()}>Save reading</Button><Button variant="ghost" onClick={() => setEditing(undefined)}>Cancel edit</Button></div></div>}
      <details className="doc-model-settings"><summary>Analyze this page</summary>
        <p>Reads source text and connectors first. Ambiguous passages and images can use a model in this browser.</p>
        <div className="doc-actions">
          <Button variant="outline" disabled={reading || !blocks.length} onClick={() => void ask(false)}>Find action passages</Button>
          {(preview || blocks.some(b=>b.kind==='diagram')) && <Button variant="outline" disabled={reading} onClick={() => void ask(true)}>Describe this figure</Button>}
          {additionalVisual && <Button variant="outline" disabled={reading} onClick={()=>void ask(true,true)}>Inspect image with model</Button>}
          {unresolved>0 && <Button variant="outline" disabled={reading} onClick={()=>void ask(false,true)}>Review remaining passages ({unresolved})</Button>}
          {deferred && <Button variant="outline" disabled={reading} onClick={()=>void ask(deferred==='figure',false,true)}>Load advanced reader</Button>}
          {reading && <Button variant="ghost" onClick={cancelReading}>Cancel analysis</Button>}
        </div>
        <ul className="doc-proposals">{proposals.map((item,i) => <li key={i}><small>{({'diagram':'Diagram connector','ocr':'Recognized text','structure':'Source structure','activity':'Activity classifier','browser-model':'Browser model','abstained':''})[item.method]}</small><p>{item.quote}</p><Button size="sm" variant="outline" onClick={() => { if (item.blockId) setSelected(item.blockId); edit(null, 'Stage: ' + item.quote, {method:item.method === 'browser-model' ? 'browser-model' : 'source-evidence',blockId:item.blockId,quote:item.quote}); }}>Review as a stage</Button></li>)}</ul>
      </details>
      {reading && <ProcessingFilm kind="document" title={activity} detail={source.name + ' · Page ' + page}/>}
      <p role="status" className={reading ? 'sr-only' : undefined}>{reading ? activity : message}</p>
    </div>
  </DialogContent></Dialog>;
}

export function CitationLink({citation, inspect}: {citation: Citation; inspect:(location: SourceLocation) => void}) {
  return <button type="button" className="doc-citation" onClick={() => inspect({sourceId:citation.sourceId, page:citation.page, blockId:citation.blockId})}>
    <span>{citation.sourceName} · {sourcePart(citation.sourceName)} {citation.page}, line {citation.line}</span><q>{citation.quote}</q>
  </button>;
}
