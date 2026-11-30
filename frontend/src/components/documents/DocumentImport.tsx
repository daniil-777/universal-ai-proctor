import { useId, useMemo, useRef, useState } from 'react';
import { Files, FolderPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useApp } from '@/lib/store';
import { documentTypes } from '@/lib/deviceGuide/import';
import { COLLECTION_LIMITS } from '@cueveris/document-intelligence/limits';
import type { OcrLanguage } from '@cueveris/document-intelligence';
import { DocumentCapture } from './DocumentCapture';
import { ImportProgress } from './ImportProgress';
import { resolveKeyFindings, summarizeFindingsHighlights } from './findingsBridge';
import './documents.css';

const languages: [OcrLanguage, string][] = [['eng','English'], ['deu','German'], ['fra','French'], ['ita','Italian'], ['spa','Spanish']];

export function DocumentImport({ compact = false }: { compact?: boolean }) {
  const a = useApp();
  const d = a.deviceGuide;
  const picker = useRef<HTMLInputElement>(null);
  const description = useId();
  const id = useId();
  const status = d.progress;
  const sources = d.guide?.sources.length ?? 0;
  const [openingExample, setOpeningExample] = useState(false);
  const [exampleError, setExampleError] = useState('');
  const findingsHighlights = useMemo(
    () =>
      d.receipt && d.receipt.outcome !== 'working'
        ? summarizeFindingsHighlights(resolveKeyFindings(d.guide))
        : null,
    [d.guide, d.receipt],
  );
  const addFiles = (files: File[]) => {
    if (!files.length) return;
    setExampleError('');
    if (a.introDone && !d.open) { a.setRunning(false); a.setMonitor({active:false}); }
    void d.add(files);
  };
  const tryExample = async () => {
    setOpeningExample(true);
    setExampleError('');
    try {
      const {loadPackingExample} = await import('@/lib/deviceGuide/packingExample');
      const sample = await loadPackingExample();
      if (await d.add(sample.sources)) {
        d.setVideo(prior => prior ?? sample.video);
        a.setIntroDone(true);
      }
    } catch (error) {
      setExampleError(error instanceof Error ? error.message : 'The packing example could not be opened.');
    } finally {
      setOpeningExample(false);
    }
  };
  return <section className={'doc-import' + (compact ? ' doc-import-compact' : '')} aria-label="On-device document import">
    <div className="doc-import-main">
      {!compact && <span className="doc-icon"><Files size={22} aria-hidden="true"/></span>}
      {(!compact || !sources) && <div>
        {!compact && <h3>Build a guide from your documents</h3>}
        <p id={description}>Read PDFs, Office files, text, scans and photos together on this device.</p>
        {!compact && !sources && !a.sourceKind && !d.video &&
          <button className="doc-example" type="button" disabled={openingExample || !!status} onClick={() => void tryExample()}>Try packing example</button>}
      </div>}
      <input ref={picker} id={id} type="file" hidden multiple accept={documentTypes} aria-label="Choose local documents" data-testid="local-document-input"
        onChange={event => {const files = Array.from(event.target.files ?? []); event.target.value = ''; addFiles(files);}}/>
      <div className="doc-import-buttons">
        <Button type="button" variant={compact ? 'outline' : 'default'} disabled={openingExample || !!status} aria-describedby={!compact || !sources ? description : undefined} onClick={() => picker.current?.click()}>
          <FolderPlus aria-hidden="true"/>{sources ? 'Add more documents' : 'Add documents'}
        </Button>
        <DocumentCapture disabled={openingExample || !!status} available={COLLECTION_LIMITS.files - sources} liveStream={a.liveStream} onRead={addFiles}/>
      </div>
    </div>
    <details className="doc-read-options"><summary>Recognition settings</summary>
      <div><label>Printed text language <select value={d.language} disabled={!!status} onChange={e => d.setLanguage(e.target.value as OcrLanguage)}>{languages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label><input type="checkbox" checked={d.handwriting} disabled={!!status} onChange={e => d.setHandwriting(e.target.checked)}/> Read English handwriting</label></div>
    </details>
    {d.receipt && <ImportProgress receipt={d.receipt} progress={status} cancel={d.cancelImport} compact={compact} findingsHighlights={findingsHighlights}/>}
    <div className="doc-import-status">
      {exampleError && !sources && <span>{exampleError}</span>}
      {!status && !compact && sources > 0 && <span>{sources} {sources === 1 ? 'source' : 'sources'} · {d.guide.graph.stages.length} {d.guide.graph.stages.length === 1 ? 'stage' : 'stages'}</span>}
    </div>
    {!!d.notices.length && <ul className="doc-notices" aria-label="Import details">{d.notices.map((notice,i) => <li key={i}><b>{notice.name}</b> · {notice.message}</li>)}</ul>}
    {sources > 0 && !a.introDone && <Button variant="outline" onClick={() => { d.setOpen(true); a.setIntroDone(true); }}>Review document guide</Button>}
  </section>;
}
