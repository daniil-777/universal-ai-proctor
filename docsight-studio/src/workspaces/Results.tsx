import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'

import { isEnded, pageImageUrl, useCurrentJob, useDocument, useDocuments, useResults } from '@/api/hooks'
import { API_MODE, exportResults } from '@/api/runtime'
import type { CheckResult, ExportFormat, FieldSpec, ResultRecord } from '@/api/types'
import { Button, IconButton } from '@/components/Button'
import { FilterChip } from '@/components/Chip'
import { ConfidenceBar } from '@/components/ConfidenceBar'
import { DataGrid, FieldCell, type GridColumn } from '@/components/DataGrid'
import { EmptyState } from '@/components/EmptyState'
import { Menu, MenuItem } from '@/components/Menu'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { snackbar } from '@/components/snackbarStore'
import { SplitPane } from '@/components/SplitPane'
import { fieldStatusMeta, fieldStatuses, type FieldStatus, type Tone } from '@/components/status'
import { StatusChip } from '@/components/StatusChip'
import { TextField } from '@/components/TextField'
import { useLocale, useT, type Translate } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { formatNumber } from '@/lib/format'
import { naturalPageSize } from '@/lib/pageSize'
import { baseName } from '@/lib/paths'
import { elementsToLayers, PageViewer, type LayerId } from '@/product/PageViewer'

import { ErrorState, NoDocumentsState, NoJobState, WorkspaceHeader } from './common'
import { formatFieldValue } from './fieldValue'

const EXPORTS: ReadonlyArray<{ format: ExportFormat; label: string }> = [
  { format: 'json', label: 'JSON' },
  { format: 'csv', label: 'CSV' },
  { format: 'xlsx', label: 'Excel (XLSX)' },
  { format: 'md', label: 'Markdown' },
  { format: 'html', label: 'HTML' },
]

const CHECK_ICON: Record<CheckResult['status'], { icon: IconName; tone: Tone }> = {
  pass: { icon: 'check_circle', tone: 'success' },
  warn: { icon: 'warning', tone: 'warning' },
  fail: { icon: 'cancel', tone: 'error' },
  skip: { icon: 'skip_next', tone: 'neutral' },
}

const EVIDENCE_ONLY: ReadonlySet<LayerId> = new Set<LayerId>(['evidence'])

function EvidencePanel({ jobId, record, spec, path, onClose, t }: { jobId: string; record: ResultRecord; spec: FieldSpec; path: string; onClose: () => void; t: Translate }) {
  const locale = useLocale()
  const navigate = useNavigate()
  const value = record.fields[spec.name]
  const evidence = value?.evidence[0] ?? null
  const docId = evidence?.doc_id ?? record.doc_ids[0] ?? null
  const page = evidence?.page ?? 1
  const document = useDocument(jobId, evidence ? docId : null, page)
  const layers = useMemo(
    () => elementsToLayers(document.data?.elements ?? [], page, evidence ? [{ ...evidence, label: spec.name }] : []),
    [document.data, page, evidence, spec.name],
  )
  if (!value) return null
  const text = formatFieldValue(value, spec, locale)

  return (
    <aside className="flex h-full min-h-0 flex-col" aria-label={t('results.evidence.label', { field: spec.name })}>
      <div className="flex h-14 flex-none items-center gap-2 border-b border-outline-variant pl-5 pr-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 truncate font-mono text-title-sm">{spec.name}</h2>
          <span className="truncate text-body-sm text-on-surface-variant">{baseName(path)}</span>
        </div>
        <IconButton icon="close" size="sm" label={t('results.evidence.close')} onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col gap-3 px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col">
              <span className="tabular break-words text-title-lg">
                {text ?? '—'}
                {text !== null && spec.unit ? <span className="ml-1.5 text-body-md text-on-surface-variant">{spec.unit}</span> : null}
              </span>
              {value.raw !== null && value.raw !== text && <span className="text-body-sm text-on-surface-variant">{t('results.evidence.raw', { raw: value.raw })}</span>}
            </div>
            <StatusChip status={value.status} />
          </div>
          <p className="m-0 text-body-sm text-on-surface-variant">{spec.description}</p>
          <div className="flex items-center gap-3">
            <span className="text-label-md text-on-surface-variant">{t('confidence.label')}</span>
            <ConfidenceBar value={value.confidence} tone={fieldStatusMeta[value.status].tone} showValue className="flex-1" />
          </div>
        </div>

        {value.checks.length > 0 && (
          <section className="border-t border-outline-variant px-5 py-4" aria-label={t('results.evidence.checks')}>
            <h3 className="m-0 mb-2 text-label-md text-on-surface-variant">{t('results.evidence.checks')}</h3>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {value.checks.map((check) => (
                <li key={check.check} className="grid grid-cols-[20px_1fr] gap-x-2" data-tone={CHECK_ICON[check.status].tone}>
                  <Icon name={CHECK_ICON[check.status].icon} filled size={18} className="mt-0.5 text-[var(--ds-status-color)]" label={t(`check.${check.status}`)} />
                  <div className="flex min-w-0 flex-col">
                    <span>{check.message}</span>
                    <span className="truncate font-mono text-code text-on-surface-variant">{check.check}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="flex min-h-[320px] flex-1 flex-col border-t border-outline-variant" aria-label={t('results.evidence.title')}>
          <div className="flex flex-none items-center gap-2 px-5 py-3">
            <h3 className="m-0 text-label-md text-on-surface-variant">{t('results.evidence.title')}</h3>
            {evidence && <span className="tabular text-body-sm text-on-surface-variant">{t('results.evidence.page', { page: evidence.page })}</span>}
            {evidence && (
              <Button size="sm" icon="frame_inspect" className="ml-auto" onClick={() => void navigate(`/inspect?doc=${evidence.doc_id}&page=${evidence.page}&el=${evidence.element_id}`)}>
                {t('results.evidence.inspect')}
              </Button>
            )}
          </div>
          {evidence && docId ? (
            <>
              <blockquote className="mx-5 mb-3 mt-0 border-l-2 border-[var(--ds-overlay-evidence-outline)] pl-3 text-body-md">“{evidence.quote}”</blockquote>
              <div className="min-h-0 flex-1 border-t border-outline-variant">
                <PageViewer
                  compact
                  label={t('results.evidence.viewer', { name: baseName(path), page })}
                  size={naturalPageSize(document.data?.pages.find((item) => item.index === page))}
                  imageUrl={(width) => pageImageUrl(jobId, docId, page, 'working', width)}
                  page={page}
                  pageCount={document.data?.pages.length ?? page}
                  data={layers}
                  layers={EVIDENCE_ONLY}
                  onLayersChange={() => undefined}
                  focusBox={evidence.bbox}
                  loading={document.isPending}
                />
              </div>
            </>
          ) : (
            <EmptyState icon={value.status === 'corrected' ? 'person_edit' : 'do_not_disturb_on'} size="sm" headingLevel={4} title={value.status === 'corrected' ? t('results.evidence.corrected') : t('results.evidence.none')}>
              {value.status === 'corrected' ? t('results.evidence.corrected.body') : t('results.evidence.none.body')}
            </EmptyState>
          )}
        </section>
      </div>
    </aside>
  )
}

/** Workspace 3: one row per record, one column per field, status in every cell, evidence one click away. */
export function ResultsWorkspace() {
  const t = useT()
  const locale = useLocale()
  const { job, isPending: jobPending, error: jobError, refetch: refetchJobs } = useCurrentJob()
  const jobId = job?.id ?? null
  const ended = isEnded(job?.status)
  const results = useResults(jobId, ended)
  const documents = useDocuments(jobId)
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [statusFilter, setStatusFilter] = useState<FieldStatus | null>(null)
  const [selected, setSelected] = useState<{ rowId: string; columnId: string } | null>(null)

  const paths = useMemo(() => new Map((documents.data ?? []).map((doc) => [doc.doc_id, doc.path])), [documents.data])
  const specs = useMemo(() => results.data?.task.fields ?? [], [results.data])
  const all = useMemo(() => results.data?.records ?? [], [results.data])

  const counts = useMemo(() => {
    const tally: Record<FieldStatus, number> = { ok: 0, flagged: 0, rejected: 0, missing: 0, corrected: 0 }
    for (const record of all) for (const status of new Set(Object.values(record.fields).map((value) => value.status))) tally[status] += 1
    return tally
  }, [all])

  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return all.filter((record) => {
      if (statusFilter && !Object.values(record.fields).some((value) => value.status === statusFilter)) return false
      if (!needle) return true
      const path = paths.get(record.doc_ids[0] ?? '') ?? ''
      if (path.toLocaleLowerCase().includes(needle)) return true
      return Object.values(record.fields).some((value) => `${String(value.value ?? '')} ${value.raw ?? ''}`.toLocaleLowerCase().includes(needle))
    })
  }, [all, paths, query, statusFilter])

  const columns = useMemo<Array<GridColumn<ResultRecord>>>(
    () => [
      {
        id: '_document',
        header: t('results.column.document'),
        width: 220,
        grow: 1,
        value: (record) => baseName(paths.get(record.doc_ids[0] ?? '') ?? record.record_id),
      },
      ...specs.map((spec): GridColumn<ResultRecord> => {
        const numeric = spec.type === 'number' || spec.type === 'integer'
        return {
          id: spec.name,
          header: spec.name,
          width: numeric ? 132 : spec.name === 'supplier' ? 240 : 168,
          align: numeric ? 'end' : 'start',
          value: (record) => record.fields[spec.name]?.value as string | number | null | undefined,
          tone: (record) => {
            const value = record.fields[spec.name]
            return value ? fieldStatusMeta[value.status].tone : undefined
          },
          cell: (record) => {
            const value = record.fields[spec.name]
            if (!value) return null
            return <FieldCell text={formatFieldValue(value, spec, locale)} status={value.status} confidence={value.confidence} align={numeric ? 'end' : 'start'} />
          },
        }
      }),
    ],
    [specs, paths, locale, t],
  )

  if (jobPending) {
    return (
      <SkeletonGroup label={t('common.loading')} className="flex h-full flex-col gap-4 p-6">
        <Skeleton width={200} height={28} />
        <Skeleton height="100%" />
      </SkeletonGroup>
    )
  }
  if (jobError) return <ErrorState error={jobError} onRetry={() => void refetchJobs()} />
  if (!job) return <NoJobState />

  const setQuery = (value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set('q', value)
        else next.delete('q')
        return next
      },
      { replace: true },
    )

  const exportAs = (format: ExportFormat) => {
    if (API_MODE === 'mock') snackbar.show(t('results.export.sample'))
    else exportResults(job.id, format).catch(() => snackbar.show(t('results.export.failed')))
  }

  const selectedRecord = selected ? all.find((record) => record.record_id === selected.rowId) : undefined
  const selectedSpec = selected ? specs.find((spec) => spec.name === selected.columnId) : undefined

  const header = (
    <WorkspaceHeader
      title={t('nav.results')}
      detail={results.data ? (rows.length === all.length ? t('results.count', { count: formatNumber(all.length, locale) }) : t('results.countFiltered', { shown: formatNumber(rows.length, locale), count: formatNumber(all.length, locale) })) : null}
      actions={
        <>
          <TextField
            size="sm"
            label={t('results.filter.label')}
            placeholder={t('results.filter.placeholder')}
            leadingIcon="search"
            className="w-64 max-lg:w-48"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Menu
            label={t('results.export')}
            placement="bottom-end"
            trigger={(props) => (
              <Button variant="tonal" icon="download" disabled={!results.data || all.length === 0} {...props}>
                {t('results.export')}
              </Button>
            )}
          >
            {EXPORTS.map((item) => (
              <MenuItem key={item.format} onSelect={() => exportAs(item.format)}>
                {item.label}
              </MenuItem>
            ))}
          </Menu>
        </>
      }
    >
      {results.data && all.length > 0 && (
        <div role="group" aria-label={t('results.status.label')} className="flex flex-wrap items-center gap-2">
          <FilterChip selected={statusFilter === null} onSelectedChange={() => setStatusFilter(null)}>
            {t('results.status.all')}
          </FilterChip>
          {fieldStatuses
            .filter((status) => status !== 'ok')
            .map((status) => (
              <FilterChip key={status} icon={fieldStatusMeta[status].icon} selected={statusFilter === status} onSelectedChange={(on) => setStatusFilter(on ? status : null)}>
                <span className="inline-flex items-center gap-2">
                  {t(fieldStatusMeta[status].label)}
                  <span className="tabular text-on-surface-variant">{formatNumber(counts[status], locale)}</span>
                </span>
              </FilterChip>
            ))}
        </div>
      )}
    </WorkspaceHeader>
  )

  let body
  if (!ended) {
    body = (
      <EmptyState icon="schedule" title={t('results.waiting.title')}>
        {t('results.waiting.body', { job: job.name })}
      </EmptyState>
    )
  } else if (results.isPending) {
    body = (
      <SkeletonGroup label={t('results.loading')} className="flex flex-col">
        {Array.from({ length: 14 }, (_, row) => (
          <div key={row} className="flex h-9 items-center gap-6 border-b border-outline-variant px-6">
            {Array.from({ length: 7 }, (_, col) => (
              <Skeleton key={col} height={12} width={row === 0 ? 80 : `${40 + ((row * 7 + col * 13) % 50)}%`} style={{ flex: col === 0 ? 2 : 1 }} />
            ))}
          </div>
        ))}
      </SkeletonGroup>
    )
  } else if (results.isError) {
    body = <ErrorState error={results.error} onRetry={() => void results.refetch()} />
  } else if (all.length === 0 && results.data.task.fields.length === 0 && results.data.answers.length === 0) {
    body = (
      <EmptyState icon="fact_check" title={t('results.noRequest.title')}>
        {t('results.noRequest.body', { job: job.name })}
      </EmptyState>
    )
  } else if (all.length === 0) {
    body = <NoDocumentsState jobName={job.name} />
  } else {
    const grid = (
      <DataGrid
        label={t('results.grid.label')}
        columns={columns}
        rows={rows}
        getRowId={(record) => record.record_id}
        selected={selected}
        onCellActivate={(record, column) => {
          if (column.id !== '_document') setSelected({ rowId: record.record_id, columnId: column.id })
        }}
        empty={
          <EmptyState
            icon="filter_list"
            size="sm"
            title={t('results.noMatch.title')}
            actions={
              <Button
                variant="tonal"
                onClick={() => {
                  setStatusFilter(null)
                  setQuery('')
                }}
              >
                {t('results.noMatch.clear')}
              </Button>
            }
          >
            {t('results.noMatch.body')}
          </EmptyState>
        }
      />
    )
    // One split pane in both states: the grid keeps its place in the tree, so opening or closing the evidence
    // does not reset its sorting, its scroll position or the active cell.
    body = (
      <SplitPane
        fixed="end"
        defaultSize={400}
        min={320}
        max={640}
        storageKey="results.evidence"
        label={t('results.resize')}
        start={grid}
        end={
          selectedRecord && selectedSpec ? (
            <EvidencePanel jobId={job.id} record={selectedRecord} spec={selectedSpec} path={paths.get(selectedRecord.doc_ids[0] ?? '') ?? ''} onClose={() => setSelected(null)} t={t} />
          ) : null
        }
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  )
}
