import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import type { ProcessGraph } from '@cueveris/document-intelligence';
import { Button } from '@/components/ui/button';
import { getDeviceEngine } from '@/lib/deviceGuide/import';

interface Props {
  graph: ProcessGraph;
  selectedStageId: string;
  onChange: () => void;
}

/** Only request descriptors when the operator supplies a labelled photo; the raw file stays out of the guide. */
export function StageReferences({ graph, selectedStageId, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const selected = graph.stages.find((stage) => stage.id === selectedStageId);
  const labelled = graph.stages.filter((stage) => counts[stage.id] > 0);
  useEffect(() => {
    if (open) setCounts(getDeviceEngine().stageReferenceCounts(graph));
  }, [open, graph]);
  useEffect(() => {
    setBusy(false);
    setMessage('');
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [graph, selectedStageId]);
  async function add(photo: File) {
    if (!selected || request.current) return;
    const engine = getDeviceEngine();
    const job = new AbortController();
    request.current = job;
    setBusy(true);
    setMessage('Reading reference photo…');
    try {
      await engine.addStageReference(graph, selected.id, photo, job.signal);
      if (job.signal.aborted) return;
      setCounts(engine.stageReferenceCounts(graph));
      setMessage('Reference added for ' + selected.title + '.');
      onChange();
    } catch (error) {
      if (!job.signal.aborted) {
        const detail = error instanceof Error ? error.message : 'Choose another photo.';
        setMessage('Reference could not be added. ' + detail);
      }
    } finally {
      if (request.current === job) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  function clear(id?: string) {
    const engine = getDeviceEngine();
    engine.clearStageReferences(graph, id);
    setCounts(engine.stageReferenceCounts(graph));
    setMessage(
      id
        ? 'References removed for ' + graph.stages.find((stage) => stage.id === id)?.title + '.'
        : 'All stage references cleared.',
    );
    onChange();
  }
  if (!graph.stages.length) return null;
  return (
    <details className="doc-reference-photos" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Stage reference photos</summary>
      {open && (
        <div>
          {selected && (
            <>
              <p>
                Choose a photo showing <strong>{selected.title}</strong>. It helps identify this stage in
                video and stays in this tab.
              </p>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => picker.current?.click()}>
                <ImagePlus aria-hidden="true" />
                Add reference photo
              </Button>
              <input
                ref={picker}
                type="file"
                hidden
                accept="image/*"
                aria-label={'Choose a reference photo for ' + selected.title}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void add(file);
                }}
              />
            </>
          )}
          {!!labelled.length && (
            <ul aria-label="Stages with reference photos">
              {labelled.map((stage) => (
                <li key={stage.id}>
                  <span>
                    <b>{stage.title}</b>
                    <small>
                      {counts[stage.id]} reference {counts[stage.id] === 1 ? 'photo' : 'photos'}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="doc-icon-button"
                    aria-label={'Remove references for ' + stage.title}
                    disabled={busy}
                    onClick={() => clear(stage.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {labelled.length > 1 && (
            <button className="doc-clear-references" type="button" disabled={busy} onClick={() => clear()}>
              Clear all references
            </button>
          )}
          <span className="doc-reference-status" role="status" aria-live="polite">
            {message}
          </span>
        </div>
      )}
    </details>
  );
}
