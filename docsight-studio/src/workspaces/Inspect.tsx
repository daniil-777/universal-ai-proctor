import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'

import { isEnded, pageImageUrl, useCurrentJob, useDecisions, useDocument, useDocuments, useResults, useStageRuns } from '@/api/hooks'
import type { Evidence } from '@/api/types'
import { SegmentedButton } from '@/components/SegmentedButton'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { SplitPane } from '@/components/SplitPane'
import { useT, type MessageKey } from '@/i18n'
import { naturalPageSize } from '@/lib/pageSize'
import { isNarrowViewport } from '@/lib/viewport'
import { baseName } from '@/lib/paths'
import { elementsToLayers, PageViewer, type LayerId } from '@/product/PageViewer'

import { ErrorState, NoDocumentsState, NoJobState, WorkspaceHeader } from './common'
import { DetailPane } from './inspect/DetailPane'
import { DocumentTree } from './inspect/DocumentTree'
import { runLevel } from './inspect/runLevel'
import { Timeline } from './inspect/Timeline'

type Variant = 'original' | 'working'

const INSPECT_LAYERS: LayerId[] = ['layout', 'words', 'tables', 'order', 'evidence', 'confidence']
const LAYER_LABELS: Record<Variant, MessageKey> = { original: 'inspect.variant.original', working: 'inspect.variant.working' }

/** Workspace 2, the debugger: documents and pages, the page with its overlays, the timeline, and the selection. */
export function InspectWorkspace() {
  const t = useT()
  const { job, isPending: jobPending, error: jobError, refetch: refetchJobs } = useCurrentJob()
  const jobId = job?.id ?? null
  const documents = useDocuments(jobId)
  const [params, setParams] = useSearchParams()
  const firstDoc = documents.data?.[0]?.doc_id ?? null
  const docId = params.get('doc') ?? firstDoc
  const summary = documents.data?.find((item) => item.doc_id === docId) ?? null
  const page = Math.min(Math.max(1, Number(params.get('page')) || 1), summary?.page_count ?? 1)
  const selectedId = params.get('el')

  const [variant, setVariant] = useState<Variant>('working')
  const [layers, setLayers] = useState<ReadonlySet<LayerId>>(() => new Set<LayerId>(['layout', 'evidence']))
  const [selectedRun, setSelectedRun] = useState<string | null>(null)
  const [narrow] = useState(isNarrowViewport)

  const scope = docId ? `page:${docId}:${page}` : null
  const document = useDocument(jobId, summary ? docId : null, page)
  const runs = useStageRuns(jobId, summary ? scope : null)
  const decisions = useDecisions(jobId, summary ? scope : null)
  const results = useResults(jobId, isEnded(job?.status))

  const setView = (next: { doc?: string; page?: number; el?: string | null }) => {
    setParams(
      (current) => {
        const updated = new URLSearchParams(current)
        if (next.doc !== undefined) updated.set('doc', next.doc)
        if (next.page !== undefined) updated.set('page', String(next.page))
        if (next.el === null || (next.doc !== undefined && next.el === undefined) || (next.page !== undefined && next.el === undefined)) updated.delete('el')
        else if (next.el !== undefined) updated.set('el', next.el)
        return updated
      },
      { replace: true },
    )
  }

  const elements = useMemo(() => (document.data?.doc_id === docId ? document.data.elements.filter((element) => element.page === page) : []), [document.data, docId, page])
  const evidence = useMemo(() => {
    const list: Array<Evidence & { label: string }> = []
    for (const record of results.data?.records ?? []) {
      if (!docId || !record.doc_ids.includes(docId)) continue
      for (const [name, value] of Object.entries(record.fields)) for (const item of value.evidence) list.push({ ...item, label: name })
    }
    return list
  }, [results.data, docId])
  const viewerData = useMemo(() => elementsToLayers(elements, page, evidence), [elements, page, evidence])
  const element = elements.find((item) => item.id === selectedId) ?? null
  const run = runs.data?.find((item) => item.id === selectedRun) ?? null
  const modelRun = run && (runLevel(run) ?? 0) >= 3 ? run.id : (runs.data?.find((item) => (runLevel(item) ?? 0) >= 3)?.id ?? null)
  const quality = document.data?.pages.find((item) => item.index === page)?.quality ?? null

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

  const header = (
    <WorkspaceHeader
      title={t('nav.inspect')}
      detail={
        summary && (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{summary.path}</span>
            {summary.doc_type && <span className="flex-none font-mono text-code">{summary.doc_type}</span>}
          </span>
        )
      }
    />
  )

  if (documents.isPending) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <SkeletonGroup label={t('inspect.loading')} className="grid min-h-0 flex-1 grid-cols-[264px_1fr_320px] gap-px bg-outline-variant">
          <div className="flex flex-col gap-2 bg-surface p-4">
            {Array.from({ length: 12 }, (_, index) => (
              <Skeleton key={index} height={20} width={`${60 + ((index * 17) % 35)}%`} />
            ))}
          </div>
          <div className="flex items-center justify-center bg-surface-container-low p-6">
            <Skeleton width="min(100%, 520px)" height="100%" />
          </div>
          <div className="flex flex-col gap-2 bg-surface p-4">
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} height={24} />
            ))}
          </div>
        </SkeletonGroup>
      </div>
    )
  }
  if (documents.isError) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />
      </div>
    )
  }
  if (documents.data.length === 0 || !summary || !docId) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <NoDocumentsState jobName={job.name} />
      </div>
    )
  }

  const viewer = document.isError ? (
    <ErrorState error={document.error} onRetry={() => void document.refetch()} />
  ) : (
    <PageViewer
      label={t('inspect.viewer.label', { name: baseName(summary.path), page, count: summary.page_count })}
      size={naturalPageSize(document.data?.pages.find((item) => item.index === page))}
      imageUrl={(width) => pageImageUrl(job.id, docId, page, variant, width)}
      page={page}
      pageCount={summary.page_count}
      onPageChange={(next) => setView({ page: next })}
      data={viewerData}
      availableLayers={INSPECT_LAYERS}
      layers={layers}
      onLayersChange={setLayers}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedRun(null)
        setView({ el: id })
      }}
      shortcuts="global"
      loading={document.isPending}
      toolbar={
        <SegmentedButton
          label={t('inspect.variant')}
          size="sm"
          value={variant}
          onChange={setVariant}
          options={(['original', 'working'] as const).map((value) => ({ value, label: t(LAYER_LABELS[value]) }))}
        />
      }
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1">
        <SplitPane
          orientation="vertical"
          fixed="end"
          defaultSize={216}
          min={120}
          max={480}
          storageKey="inspect.detail"
          label={t('inspect.resize.detail')}
          start={
            <SplitPane
              fixed="start"
              defaultSize={narrow ? 216 : 264}
              min={180}
              max={420}
              storageKey="inspect.documents"
              label={t('inspect.resize.documents')}
              start={<DocumentTree documents={documents.data} docId={docId} page={page} onOpen={(doc, nextPage) => setView({ doc, page: nextPage })} />}
              end={
                <SplitPane
                  fixed="end"
                  defaultSize={narrow ? 256 : 312}
                  min={220}
                  max={480}
                  storageKey="inspect.timeline"
                  label={t('inspect.resize.timeline')}
                  start={viewer}
                  end={
                    <Timeline
                      runs={runs.data ?? []}
                      quality={quality}
                      selectedRun={selectedRun}
                      onSelect={(id) => {
                        setSelectedRun(id)
                        setView({ el: null })
                      }}
                      pending={runs.isPending}
                      error={runs.error}
                      onRetry={() => void runs.refetch()}
                    />
                  }
                />
              }
            />
          }
          end={<DetailPane jobId={job.id} element={element} run={run} decisions={decisions.data ?? []} modelRunId={modelRun} scope={scope} />}
        />
      </div>
    </div>
  )
}
