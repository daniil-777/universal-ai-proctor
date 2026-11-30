import { ProcessingFilm } from '@/components/ProcessingFilm';
import {
  AlertCircle,
  Check,
  CheckCheck,
  FileText,
  GitBranch,
  Layers3,
  ListChecks,
  ScanText,
  X,
} from 'lucide-react';
import type { ImportReceipt, IntakeProgress } from '@/lib/deviceGuide/useDeviceGuide';
import type { KeyFindingsHighlights } from './findingsBridge';
import './key-findings.css';

const phaseInfo = {
  reading: { label: 'Read files', short: 'Read', icon: FileText },
  recognizing: { label: 'Recognize text', short: 'OCR', icon: ScanText },
  extracted: { label: 'Extract evidence', short: 'Extract', icon: Layers3 },
  structuring: { label: 'Connect stages', short: 'Connect', icon: GitBranch },
  ready: { label: 'Build guide', short: 'Guide', icon: ListChecks },
} as const;
const phases = ['reading', 'recognizing', 'extracted', 'structuring', 'ready'] as const;
const count = (value: number, word: string) => value + ' ' + word + (value === 1 ? '' : 's');

function progressText(progress: IntakeProgress | null, receipt: ImportReceipt) {
  if (receipt.outcome === 'canceled') return 'Import canceled';
  if (receipt.outcome === 'failed') return 'No files added';
  if (receipt.outcome === 'partial') return 'Import finished with notes';
  if (receipt.outcome === 'complete') return 'Import complete';
  if (!progress || progress.phase === 'preparing') return 'Preparing local files';
  if (progress.phase === 'structuring') return 'Connecting stages and source evidence';
  if (progress.phase === 'ready') return 'Preparing the document guide';
  const action =
    progress.phase === 'recognizing'
      ? 'Recognizing'
      : progress.phase === 'extracted'
        ? 'Extracted'
        : 'Reading';
  const page = progress.page
    ? ' · page ' + progress.page + (progress.pages ? ' of ' + progress.pages : '')
    : '';
  return action + ' ' + progress.name + ' · file ' + progress.index + ' of ' + progress.total + page;
}

/** The event trail and final stage titles survive a fast job, batched React updates, and entering the workspace. */
export function ImportProgress({
  receipt,
  progress,
  cancel,
  compact,
  stageLimit = 4,
  findingsHighlights,
}: {
  receipt: ImportReceipt;
  progress: IntakeProgress | null;
  cancel: () => void;
  compact: boolean;
  stageLimit?: number;
  findingsHighlights?: KeyFindingsHighlights | null;
}) {
  const working = receipt.outcome === 'working';
  const added = receipt.files.filter((file) => file.added);
  const read = receipt.files.filter((file) => file.blocks !== undefined).length;
  const blocks = added.reduce((sum, file) => sum + (file.blocks ?? 0), 0);
  const name = progressText(progress, receipt);
  const hasGuide = (!!added.length || working) && !!receipt.stages.length;
  const phase = progress?.phase ?? 'preparing';
  const connecting = phase === 'structuring' || phase === 'ready';
  const activityTitle = {
    preparing: 'Preparing local files',
    reading: 'Reading the document',
    recognizing: 'Recognizing page text',
    extracted: 'Collecting source evidence',
    structuring: 'Connecting document stages',
    ready: 'Preparing the guide',
  }[phase];
  const visiblePhases = phases.filter((phase) => phase !== 'recognizing' || receipt.phases.includes(phase));
  const icon =
    receipt.outcome === 'complete' ? (
      <CheckCheck />
    ) : receipt.outcome === 'canceled' ? (
      <X />
    ) : (
      <AlertCircle />
    );
  const summary = added.length
    ? count(added.length, 'source') + ' added · ' + count(blocks, 'evidence block')
    : count(receipt.selected, 'file') + ' selected';
  return (
    <section className="doc-audit" aria-label="Document processing history" data-outcome={receipt.outcome}>
      {working ? (
        <ProcessingFilm
          kind={connecting ? 'stages' : 'document'}
          title={activityTitle}
          detail={
            progress && !connecting && phase !== 'preparing'
              ? progress.name +
                ' · File ' +
                progress.index +
                ' of ' +
                progress.total +
                (progress.page
                  ? ' · Page ' + progress.page + (progress.pages ? ' of ' + progress.pages : '')
                  : '')
              : summary
          }
          action={
            <button type="button" className="processing-film-action" onClick={cancel}>
              Cancel reading
            </button>
          }
        />
      ) : (
        <div className="doc-audit-head">
          <span className="doc-audit-glyph" aria-hidden="true">
            {icon}
          </span>
          <div>
            <h4>{name}</h4>
            <p>{summary}</p>
          </div>
        </div>
      )}
      <span className="sr-only" role="status" aria-atomic="true">
        {name}
        {working
          ? ''
          : '. ' +
            summary +
            (added.length ? '. ' + count(receipt.stages.length, 'stage') + ' in this guide.' : '.')}
      </span>
      {working && (
        <div className="doc-file-meter">
          <div>
            <span>Files read</span>
            <b>
              {read} / {receipt.selected}
            </b>
          </div>
          <progress aria-label="Files read" value={read} max={Math.max(1, receipt.selected)} />
        </div>
      )}
      <ol className="doc-pipeline" aria-label="Processing steps">
        {visiblePhases.map((phase) => {
          const observed = receipt.phases.includes(phase);
          const active = working && progress?.phase === phase;
          const status = active ? 'active' : observed ? 'done' : working ? 'pending' : 'unreached';
          const Icon = phaseInfo[phase].icon;
          return (
            <li key={phase} data-phase={phase} data-state={status} aria-current={active ? 'step' : undefined}>
              <span className="doc-phase-icon" aria-hidden="true">
                <Icon />
                {observed && !active && <Check className="doc-phase-check" />}
              </span>
              <span className="doc-phase-label" aria-hidden="true">
                {phaseInfo[phase].label}
              </span>
              <span className="doc-phase-short" aria-hidden="true">
                {phaseInfo[phase].short}
              </span>
              <span className="sr-only">
                {phaseInfo[phase].label}
                {active ? ' in progress' : observed ? ' observed' : working ? ' queued' : ' not run'}
              </span>
            </li>
          );
        })}
      </ol>
      {!working && (
        <details className="doc-reading-details">
          <summary>Processing details</summary>
          <ul>
            {receipt.files.map((file, index) => (
              <li key={index}>
                <FileText aria-hidden="true" />
                <span>{file.name}</span>
                <small>
                  {file.added
                    ? [
                        count(file.pages ?? 0, 'page'),
                        count(file.blocks ?? 0, 'block'),
                        file.recognized && 'OCR',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : receipt.outcome === 'canceled'
                      ? 'Canceled'
                      : 'Not added'}
                </small>
              </li>
            ))}
          </ul>
          {receipt.selected > receipt.files.length && (
            <p>{count(receipt.selected - receipt.files.length, 'file')} exceeded the selection limit.</p>
          )}
        </details>
      )}
      {hasGuide &&
        (compact ? null : (
          <div className="doc-receipt-stages">
            <h5>{count(receipt.stages.length, 'stage')} in this guide</h5>
            <ol aria-label="Extracted stage titles">
              {receipt.stages.slice(0, stageLimit).map((stage, index) => (
                <li key={stage.id}>
                  <span>{index + 1}</span>
                  {stage.title}
                </li>
              ))}
            </ol>
            {receipt.stages.length > stageLimit && (
              <p>Review the guide to see {receipt.stages.length - stageLimit} more.</p>
            )}
          </div>
        ))}
      {!working && !!added.length && !receipt.stages.length && (
        <p className="doc-no-stage">No stages identified in this guide.</p>
      )}
      {!working && !!added.length && findingsHighlights && (
        <div className="doc-findings-strip" aria-label="Key findings summary">
          <span className="doc-findings-strip-label">Key findings</span>
          {findingsHighlights.checkpoints > 0 && (
            <span className="kf-pill kf-pill--primary">
              {count(findingsHighlights.checkpoints, 'checkpoint')}
            </span>
          )}
          {findingsHighlights.hazards > 0 && (
            <span className="kf-pill kf-pill--danger">
              {count(findingsHighlights.hazards, 'hazard')}
            </span>
          )}
          {findingsHighlights.hitlCount > 0 ? (
            <span className="kf-pill kf-pill--warning">
              {count(findingsHighlights.hitlCount, 'HITL review')}
            </span>
          ) : (
            <span className="kf-pill kf-pill--success">Auto-accept ready</span>
          )}
          <span className="kf-pill kf-pill--muted">
            {Math.round(findingsHighlights.calibratedConfidence * 100)}% conf.
          </span>
        </div>
      )}
    </section>
  );
}
