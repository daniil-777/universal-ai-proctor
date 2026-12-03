import { useState } from 'react'

import { useModelCall } from '@/api/hooks'
import { API_MODE } from '@/api/runtime'
import type { Decision, Element, StageRun } from '@/api/types'
import { Button } from '@/components/Button'
import { ConfidenceBar } from '@/components/ConfidenceBar'
import { EmptyState } from '@/components/EmptyState'
import { JsonView } from '@/components/JsonView'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { StatusChip } from '@/components/StatusChip'
import { TabPanel, Tabs } from '@/components/Tabs'
import { Tooltip } from '@/components/Tooltip'
import { useLocale, useT, type Translate } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { diffWords } from '@/lib/diffWords'
import { formatNumber, formatSeconds } from '@/lib/format'
import { roleOf, ROLE_META } from '@/product/PageViewer'

import { RerunDialog } from './RerunDialog'

type DetailTab = 'output' | 'alternatives' | 'decisions' | 'model' | 'json'

function ElementOutput({ element, t }: { element: Element; t: Translate }) {
  if (element.kind === 'table') {
    const rows = Array.from({ length: element.n_rows }, (_, row) => element.cells.filter((cell) => cell.row === row).sort((a, b) => a.col - b.col))
    return (
      <div className="overflow-auto">
        <table className="border-collapse text-dense">
          <tbody>
            {rows.map((cells, row) => (
              <tr key={row}>
                {cells.map((cell) => {
                  const Cell = cell.header ? 'th' : 'td'
                  return (
                    <Cell key={cell.col} rowSpan={cell.row_span} colSpan={cell.col_span} scope={cell.header ? 'col' : undefined} className={cx('h-8 border border-outline-variant px-3 text-left font-regular', cell.header && 'bg-surface-container-low font-medium')}>
                      {cell.text}
                    </Cell>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  if (element.kind === 'key_value') {
    return (
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-on-surface-variant">{element.key}</dt>
        <dd className="m-0 text-body-lg">{element.value}</dd>
      </dl>
    )
  }
  if (element.kind === 'figure') {
    return (
      <p className="m-0">
        <span className="text-on-surface-variant">{t('inspect.figure', { type: element.figure_type })}</span> {element.description}
      </p>
    )
  }
  return <p className={cx('m-0 max-w-[80ch] whitespace-pre-wrap', element.kind === 'formula' && 'font-mono text-code')}>{element.kind === 'formula' ? element.latex : element.text}</p>
}

function Alternatives({ element, t }: { element: Element; t: Translate }) {
  if (element.alternatives.length === 0) {
    return <EmptyState icon="rule" size="xs" headingLevel={3} title={t('inspect.alternatives.empty')}>{t('inspect.alternatives.empty.body')}</EmptyState>
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      <li className="grid grid-cols-[220px_1fr] gap-4 text-dense">
        <span className="flex flex-col">
          <span className="font-mono text-code">{element.provenance.engine}</span>
          <span className="text-body-sm text-on-surface-variant">{t('inspect.alternatives.chosen')}</span>
        </span>
        <span className="whitespace-pre-wrap">{element.text}</span>
      </li>
      {element.alternatives.map((reading, index) => (
        <li key={index} className="grid grid-cols-[220px_1fr] gap-4 border-t border-outline-variant pt-3 text-dense">
          <span className="flex flex-col gap-1">
            <span className="font-mono text-code">
              {reading.provenance.engine} <span className="text-on-surface-variant">L{reading.provenance.level}</span>
            </span>
            <ConfidenceBar value={reading.confidence} showValue className="max-w-40" />
          </span>
          <span className="whitespace-pre-wrap">
            {diffWords(element.text, reading.text).map((part, partIndex) =>
              part.kind === 'same' ? (
                <span key={partIndex}>{part.text} </span>
              ) : part.kind === 'added' ? (
                <ins key={partIndex} className="rounded-xs bg-success-container px-0.5 text-on-success-container no-underline">
                  {part.text}
                </ins>
              ) : (
                <del key={partIndex} className="rounded-xs bg-error-container px-0.5 text-on-error-container">
                  {part.text}
                </del>
              ),
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

const DECISION_ICON: Record<Decision['kind'], IconName> = {
  route: 'route',
  escalate: 'arrow_upward',
  repair: 'tune',
  accept: 'check_circle',
  flag: 'flag',
  reject: 'cancel',
  skip: 'skip_next',
  ask_human: 'person_edit',
}

function Decisions({ decisions, t }: { decisions: Decision[]; t: Translate }) {
  if (decisions.length === 0) return <EmptyState icon="route" size="xs" headingLevel={3} title={t('inspect.decisions.empty')} />
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {decisions.map((decision) => (
        <li key={decision.id} className="grid grid-cols-[20px_1fr] gap-x-3 gap-y-1">
          <Icon name={DECISION_ICON[decision.kind]} className="mt-0.5 text-on-surface-variant" />
          <div className="flex flex-col gap-1">
            <p className="m-0">{decision.reason}</p>
            <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
              <span className="font-mono text-code">{decision.rule}</span>
              <span>
                {t(`decision.${decision.kind}`)} → <span className="font-mono text-code">{decision.chosen}</span>
              </span>
              {Object.entries(decision.signals).map(([key, value]) => (
                <span key={key} className="rounded-xs bg-surface-container px-1.5 font-mono text-code">
                  {key}={String(value)}
                </span>
              ))}
            </p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function ModelCallPanel({ jobId, runId, t }: { jobId: string; runId: string | null; t: Translate }) {
  const locale = useLocale()
  const call = useModelCall(jobId, runId)
  if (!runId || call.isError) {
    return <EmptyState icon="memory" size="xs" headingLevel={3} title={t('inspect.model.empty')}>{t('inspect.model.empty.body')}</EmptyState>
  }
  if (call.isPending) {
    return (
      <SkeletonGroup label={t('inspect.model.loading')} className="flex flex-col gap-2">
        <Skeleton width={240} height={16} />
        <Skeleton height={72} />
      </SkeletonGroup>
    )
  }
  const data = call.data
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-on-surface-variant">
        <span className="font-mono text-code text-on-surface">{data.model}</span>
        <span className="tabular">{t('inspect.model.tokens', { input: data.input_tokens, output: data.output_tokens })}</span>
        <span className="tabular">{formatSeconds(data.seconds, locale)}</span>
        <span>{data.cost === null ? t('inspect.model.local') : formatNumber(data.cost, locale, { minimumFractionDigits: 4 })}</span>
      </p>
      <div className="grid gap-3 lg:grid-cols-2">
        {(
          [
            ['inspect.model.prompt', data.prompt],
            ['inspect.model.reply', data.reply],
          ] as const
        ).map(([key, text]) => (
          <figure key={key} className="m-0 flex min-w-0 flex-col gap-1">
            <figcaption className="text-label-md text-on-surface-variant">{t(key)}</figcaption>
            <pre className="m-0 overflow-auto whitespace-pre-wrap rounded-sm bg-surface-container-low p-3 text-code" tabIndex={0}>
              {text}
            </pre>
          </figure>
        ))}
      </div>
    </div>
  )
}

/** The bottom pane: what is selected, and its output, alternatives, decisions, model call and raw JSON. */
export function DetailPane({ jobId, element, run, decisions, modelRunId, scope = null }: { jobId: string; element: Element | null; run: StageRun | null; decisions: Decision[]; modelRunId: string | null; scope?: string | null }) {
  const t = useT()
  const locale = useLocale()
  const [tab, setTab] = useState<DetailTab>('output')
  const [rerunOpen, setRerunOpen] = useState(false)
  const tabs: Array<{ value: DetailTab; label: string; trailing?: string }> = [
    { value: 'output', label: t('inspect.tab.output') },
    { value: 'alternatives', label: t('inspect.tab.alternatives'), trailing: element && element.alternatives.length > 0 ? String(element.alternatives.length) : undefined },
    { value: 'decisions', label: t('inspect.tab.decisions'), trailing: decisions.length > 0 ? String(decisions.length) : undefined },
    { value: 'model', label: t('inspect.tab.model') },
    { value: 'json', label: t('inspect.tab.json') },
  ]
  const rerunReady = API_MODE === 'live' && run !== null && scope !== null
  const rerun = (
    <>
      <Tooltip content={API_MODE === 'mock' ? t('inspect.rerun.sample') : API_MODE === 'local' ? t('inspect.rerun.local') : rerunReady ? '' : t('inspect.rerun.pick')}>
        <Button variant="outlined" size="sm" icon="refresh" aria-disabled={!rerunReady || undefined} onClick={() => rerunReady && setRerunOpen(true)}>
          {t('inspect.rerun')}
        </Button>
      </Tooltip>
      {rerunReady && rerunOpen && <RerunDialog open onClose={() => setRerunOpen(false)} jobId={jobId} run={run} scope={scope} />}
    </>
  )

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={t('inspect.selection')}>
      <div className="flex min-h-11 flex-none flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-1 text-dense">
        {element ? (
          <>
            <span className="text-on-surface-variant">{t('inspect.selected')}</span>
            <span className="font-mono text-code font-medium">{element.id}</span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2.5 rounded-[2px]" style={{ background: ROLE_META[roleOf(element)].colour }} />
              {t(ROLE_META[roleOf(element)].label)}
              {element.kind === 'table' && <span className="tabular text-on-surface-variant">{`${element.n_rows}×${element.n_cols}`}</span>}
            </span>
            <span>
              <span className="text-on-surface-variant">{t('inspect.source')}</span> {t(`source.${element.source}`)}
            </span>
            <span>
              <span className="text-on-surface-variant">{t('inspect.engine')}</span> <span className="font-mono text-code">{element.provenance.engine}</span> L{element.provenance.level}
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="text-on-surface-variant">{t('confidence.label')}</span>
              <ConfidenceBar value={element.confidence} showValue className="w-28" />
            </span>
          </>
        ) : run ? (
          <>
            <span className="text-on-surface-variant">{t('inspect.selected')}</span>
            <span className="font-mono text-code font-medium">{run.id}</span>
            <StatusChip kind="stage" status={run.status} variant="plain" />
            <span className="font-mono text-code">{run.stage}</span>
            <span className="tabular text-on-surface-variant">{formatSeconds(run.seconds, locale)}</span>
          </>
        ) : (
          <span className="text-on-surface-variant">{t('inspect.selection.none')}</span>
        )}
      </div>
      <div className="flex flex-none items-center gap-2 border-b border-outline-variant pr-3">
        <Tabs label={t('inspect.selection')} idBase="inspect-detail" size="sm" divider={false} className="flex-1 pl-1" value={tab} onChange={setTab} items={tabs.map((item) => ({ value: item.value, label: item.label, trailing: item.trailing ? <span className="tabular rounded-full bg-surface-container-high px-1.5 text-label-sm text-on-surface-variant">{item.trailing}</span> : undefined }))} />
        {rerun}
      </div>
      <TabPanel idBase="inspect-detail" value={tab} className="min-h-0 flex-1 overflow-auto px-4 py-3 outline-offset-[-2px]">
        {tab === 'decisions' ? (
          <Decisions decisions={decisions} t={t} />
        ) : tab === 'model' ? (
          <ModelCallPanel jobId={jobId} runId={modelRunId} t={t} />
        ) : !element && !run ? (
          <EmptyState icon="crop_free" size="xs" headingLevel={3} title={t('inspect.selection.empty')}>{t('inspect.selection.empty.body')}</EmptyState>
        ) : tab === 'json' ? (
          <JsonView value={element ?? run} label={t('inspect.tab.json')} />
        ) : !element ? (
          <JsonView value={run} label={t('inspect.tab.json')} />
        ) : tab === 'output' ? (
          <ElementOutput element={element} t={t} />
        ) : (
          <Alternatives element={element} t={t} />
        )}
      </TabPanel>
    </section>
  )
}
