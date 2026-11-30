import { ProcessingFilm } from '@/components/ProcessingFilm';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  BookOpenText,
  ClipboardList,
  FolderOpen,
  ScanLine,
  Play,
  ScanText,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useApp } from '@/lib/store';
import { documentTypes } from '@/lib/deviceGuide/import';
import { loadSurgicalFile, surgicalFiles, surgicalSourceId } from '@/lib/deviceGuide/surgicalCase';
import poster from '@/assets/surgical-case/case-poster.jpg?url&no-inline';
import { SurgicalWalkthrough } from './SurgicalWalkthrough';
import { ImportProgress } from './ImportProgress';
import { resolveKeyFindings, summarizeFindingsHighlights } from './findingsBridge';
import './surgical-case.css';

const sourceIcons = { brief: BookOpenText, scan: ScanLine, form: ClipboardList };

export function SurgicalCase({ onWatchChange }: { onWatchChange: (open: boolean) => void }) {
  const app = useApp();
  const d = app.deviceGuide;
  const activity = useRef<HTMLDivElement>(null);
  const revealOnStart = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');
  const [names, setNames] = useState<string[]>([]);
  const [watching, setWatching] = useState(false);
  const sources = new Set(d.guide?.sources.map((s) => s.id));
  const missing = surgicalFiles.filter((file) => !sources.has(surgicalSourceId(file)));
  const busy = fetching || !!d.progress;
  const receipt =
    d.receipt &&
    names.length === d.receipt.selected &&
    d.receipt.files.every((file, i) => file.name === names[i])
      ? d.receipt
      : null;
  const added = receipt?.files.some((file) => file.added);
  const findingsHighlights = useMemo(
    () =>
      receipt && receipt.outcome !== 'working'
        ? summarizeFindingsHighlights(resolveKeyFindings(d.guide))
        : null,
    [d.guide, receipt],
  );
  useEffect(() => () => request.current?.abort(), []);

  // A selection started elsewhere takes precedence over a still-downloading example.
  useEffect(() => {
    if (d.progress) request.current?.abort();
  }, [d.progress]);

  function openGuide() {
    d.setOpen(true);
    app.setIntroDone(true);
  }
  // Reveal only the import the visitor just started, once, without stealing keyboard focus.
  useEffect(() => {
    if (revealOnStart.current && (fetching || receipt)) {
      revealOnStart.current = false;
      const panel = activity.current;
      if (
        panel &&
        (panel.getBoundingClientRect().top < 0 ||
          panel.getBoundingClientRect().top > window.innerHeight * 0.6)
      )
        panel.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [fetching, receipt]);

  async function read(files: File[]) {
    if (!files.length) return;
    setError('');
    setNames(files.map((f) => f.name));
    await d.add(files);
  }
  async function processExample() {
    if (!missing.length) {
      openGuide();
      return;
    }
    if (busy || request.current) return;
    const job = new AbortController();
    request.current = job;
    revealOnStart.current = true;
    setFetching(true);
    setError('');
    setNames([]);
    try {
      const files = await Promise.all(missing.map((file) => loadSurgicalFile(file, job.signal)));
      if (!job.signal.aborted) {
        request.current = null;
        setFetching(false);
        await read(files);
      }
    } catch (cause) {
      if (!job.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'The case files could not be loaded. Try again.');
      job.abort();
    } finally {
      if (request.current === job) {
        request.current = null;
        setFetching(false);
      }
    }
  }
  function watch(open: boolean) {
    setWatching(open);
    onWatchChange(open);
  }

  return (
    <section className="surgical-case" id="surgical-case" aria-labelledby="surgical-title">
      <div className="surgical-case-grid">
        <div className="surgical-copy">
          <p className="surgical-kicker">
            <span aria-hidden="true" />
            Surgical training case
          </p>
          <h2 id="surgical-title">Laparoscopic cholecystectomy</h2>
          <p className="surgical-dek">
            Follow a simulated gallbladder operation across an illustrated operative brief, a scanned theatre
            card and a completed handover form.
          </p>
          <h3 className="surgical-file-heading">Case documents</h3>
          <ul className="surgical-files">
            {surgicalFiles.map((file) => {
              const Icon = sourceIcons[file.kind];
              return (
                <li key={file.name} data-kind={file.kind}>
                  <a href={file.url} download={file.name} aria-label={'Download ' + file.title}>
                    <Icon aria-hidden="true" />
                    <span>
                      <strong>{file.title}</strong>
                      <small>{file.description}</small>
                    </span>
                    <ArrowDownToLine aria-hidden="true" />
                  </a>
                </li>
              );
            })}
          </ul>
          <div className="surgical-actions">
            <button
              type="button"
              className="surgical-primary"
              disabled={busy}
              onClick={() => void processExample()}
            >
              {!missing.length ? <ArrowRight /> : <ScanText />}
              {!missing.length ? 'Open case guide' : 'Process example'}
            </button>
            <button type="button" disabled={busy} onClick={() => picker.current?.click()}>
              <FolderOpen />
              Upload documents
            </button>
            <input
              ref={picker}
              hidden
              type="file"
              multiple
              accept={documentTypes}
              aria-label="Upload surgical case documents"
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = '';
                revealOnStart.current = files.length > 0;
                void read(files);
              }}
            />
          </div>
          <p className="surgical-help">
            Process these three files here, or download them and try the upload yourself. Processing runs in
            your browser.
          </p>
        </div>
        <div className="surgical-visual">
          <Dialog open={watching} onOpenChange={watch}>
            <DialogTrigger asChild>
              <button
                type="button"
                className="surgical-cover"
                aria-label="Watch the surgical document walkthrough"
              >
                <img src={poster} width="1280" height="770" alt="" loading="lazy" />
                <span className="surgical-watch">
                  <span className="surgical-play">
                    <Play fill="currentColor" aria-hidden="true" />
                  </span>
                  <span>
                    Watch the walkthrough<small>1 min 47 sec</small>
                  </span>
                </span>
              </button>
            </DialogTrigger>
            <DialogContent className="surgical-player">
              <DialogTitle>Surgical document walkthrough</DialogTitle>
              <DialogDescription>
                Follow the upload, recognition, stage review and evidence export for this case.
              </DialogDescription>
              {watching && <SurgicalWalkthrough />}
            </DialogContent>
          </Dialog>
          <p className="surgical-caption">
            Illustrations courtesy of the National Institute of Diabetes and Digestive and Kidney Diseases,
            National Institutes of Health.
          </p>
        </div>
      </div>
      <div ref={activity}>
        {fetching && (
          <div className="surgical-receipt">
            <ProcessingFilm
              kind="document"
              title="Opening the case documents"
              detail="Loading the original case files."
              action={
                <button
                  type="button"
                  className="processing-film-action"
                  onClick={() => request.current?.abort()}
                >
                  Cancel
                </button>
              }
            />
            <span role="status" className="sr-only">
              Opening the case documents…
            </span>
          </div>
        )}
        {error && (
          <p className="surgical-error" role="alert">
            {error}
          </p>
        )}
        {receipt && (
          <div className="surgical-receipt">
            <ImportProgress
              progress={d.progress}
              receipt={receipt}
              cancel={d.cancelImport}
              compact={false}
              stageLimit={6}
              findingsHighlights={findingsHighlights}
            />
            {!!d.notices.length && (
              <ul aria-label="Case import notes">
                {d.notices.map((notice, i) => (
                  <li key={i}>
                    {notice.name} · {notice.message}
                  </li>
                ))}
              </ul>
            )}
            {added && !d.progress && (
              <button type="button" className="surgical-result" onClick={openGuide}>
                Review extracted stages <ArrowRight size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
