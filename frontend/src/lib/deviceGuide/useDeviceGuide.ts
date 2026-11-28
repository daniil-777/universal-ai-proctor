import { useCallback, useEffect, useRef, useState } from 'react';
import type { DeviceSessionSnapshot } from './session';
import { importFiles, releaseDeviceEngine } from './import';
import { COLLECTION_LIMITS } from '@cueveris/document-intelligence/limits';
import type { DocumentBlock, DocumentGuide, ImportNotice, ImportProgress, OcrLanguage } from '@cueveris/document-intelligence';

type ReaderPhase = ImportProgress['phase'];
export type IntakeProgress = Omit<ImportProgress, 'phase'> & {phase: 'preparing' | ReaderPhase};
interface FileReading {
  name: string;
  started?: boolean;
  recognized?: boolean;
  pages?: number;
  blocks?: number;
  added?: boolean;
}
/** One bounded, session-local account of the latest selection. Worker events can outpace React paints. */
export interface ImportReceipt {
  outcome: 'working' | 'complete' | 'partial' | 'failed' | 'canceled';
  files: FileReading[];
  selected: number;
  phases: ReaderPhase[];
  stages: NonNullable<ImportProgress['stages']>;
}

function recordUpdate(receipt: ImportReceipt, event: ImportProgress): ImportReceipt {
  const phases = receipt.phases.includes(event.phase) ? receipt.phases : [...receipt.phases, event.phase];
  const isFileEvent = ['reading', 'recognizing', 'extracted'].includes(event.phase);
  const files = isFileEvent ? receipt.files.map((file, index) => {
    if (index + 1 !== event.index) return file;
    return {...file, started: true, recognized: file.recognized || event.phase === 'recognizing',
      pages: event.pages ?? file.pages, blocks: event.blocks ?? file.blocks};
  }) : receipt.files;
  return {...receipt, phases, files, stages: event.stages ?? receipt.stages};
}

export function useDeviceGuide() {
  const [guide, setGuide] = useState<DocumentGuide | null>(null);
  const [progress, setProgress] = useState<IntakeProgress | null>(null);
  const [receipt, setReceipt] = useState<ImportReceipt | null>(null);
  const [notices, setNotices] = useState<ImportNotice[]>([]);
  const [language, setLanguage] = useState<OcrLanguage>('eng');
  const [handwriting, setHandwriting] = useState(false);
  const [video, setVideo] = useState<File | null>(null);
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const session = useRef<DeviceSessionSnapshot | null>(null);
  const originals = useRef(new Map<string, File>());
  const current = useRef<DocumentGuide | null>(null);
  const commit = useCallback((next: DocumentGuide | null) => {
    session.current = null;
    current.current = next;
    setGuide(next);
    setRevision(value => value + 1);
  }, []);
  const cancel = useCallback(() => {
    if (controller.current) setReceipt(previous => previous && {...previous, outcome: 'canceled', stages: []});
    controller.current?.abort();
    controller.current = null;
    setProgress(null);
  }, []);
  useEffect(() => () => { controller.current?.abort(); releaseDeviceEngine(); }, []);

  const add = async (selection: FileList | File[]) => {
    const files = Array.from(selection);
    if (!files.length) return;
    cancel();
    const job = new AbortController();
    controller.current = job;
    setProgress({ name: files[0].name, index: 1, total: files.length, phase: 'preparing' });
    setReceipt({outcome: 'working', files: files.slice(0, COLLECTION_LIMITS.files).map(({name}) => ({name})), selected: files.length, phases: [], stages: []});
    setNotices([]);
    try {
      const result = await importFiles(files, {previous: current.current ?? undefined, signal: job.signal, language, handwriting,
        onProgress: event => {
          if (controller.current !== job || job.signal.aborted) return;
          setProgress(event);
          setReceipt(previous => previous && recordUpdate(previous, event));
        }});
      if (job.signal.aborted || controller.current !== job) return;
      for (const {id, index} of result.added) originals.current.set(id, files[index]);
      if (result.added.length) { commit(result.guide); setOpen(true); }
      const added = new Map(result.added.map(item => [item.index, result.guide.sources.find(source => source.id === item.id)]));
      setReceipt(previous => previous && ({...previous,
        outcome: !added.size ? 'failed' : result.notices.length ? 'partial' : 'complete',
        files: previous.files.map((file, index) => {
          const source = added.get(index);
          return {...file, added: !!source, ...(source && {pages: source.pages, blocks: source.blocks.length})};
        }),
        stages: added.size ? result.guide.graph.stages.map(({id, title}) => ({id, title})) : [],
      }));
      setNotices(result.notices);
      return result.added.length > 0;
    } catch (error) {
      if (!job.signal.aborted && controller.current === job) {
        setReceipt(previous => previous && ({...previous, outcome: 'failed', stages: []}));
        setNotices([{ name: 'Document reader', message: error instanceof Error ? error.message : String(error) }]);
      }
    } finally {
      if (controller.current === job) { controller.current = null; setProgress(null); }
    }
  };
  const remove = async (sourceId: string) => {
    cancel();
    const {assembleGuide} = await import('@cueveris/document-intelligence');
    const sources = current.current?.sources.filter(source => source.id !== sourceId) ?? [];
    originals.current.delete(sourceId);
    commit(sources.length ? assembleGuide(sources) : null);
    if (!sources.length) setOpen(false);
    // A receipt belongs to its original guide. Removing a source invalidates that stage list.
    setReceipt(null);
    setNotices([]);
  };
  const edit = async (sourceId: string, blockId: string | null, page: number, text: string, proposal?: DocumentBlock['derivedFrom']) => {
    cancel();
    const {correctBlock} = await import('@cueveris/document-intelligence');
    if (!current.current) return;
    commit(correctBlock(current.current, sourceId, blockId, page, text, proposal));
    setReceipt(null);
  };
  return {guide, session, revision, progress, receipt, notices, add, cancelImport: () => { cancel(); setNotices([{name:"Import canceled",message:"You can select documents again."}]); }, remove, edit, original: (id: string) => originals.current.get(id),
    language, setLanguage, handwriting, setHandwriting, video, setVideo, open, setOpen};
}
export type DeviceGuideState = ReturnType<typeof useDeviceGuide>;
