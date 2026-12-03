import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { isEnded, pageImageUrl, useCurrentJob, useDocument, useReviewQueue, useSubmitReview } from '@/api/hooks'
import { API_MODE, RUNS_JOBS, isServed } from '@/api/runtime'
import type { BBox, ReviewItem, ReviewSubmission } from '@/api/types'
import { Button, IconButton } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { KeyboardHint } from '@/components/KeyboardHint'
import { LinearProgress } from '@/components/Progress'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { snackbar } from '@/components/snackbarStore'
import { SplitPane } from '@/components/SplitPane'
import { useLocale, useT } from '@/i18n'
import { cx } from '@/lib/cx'
import { isTypingTarget } from '@/lib/focus'
import { formatNumber } from '@/lib/format'
import { naturalPageSize } from '@/lib/pageSize'
import { isNarrowViewport } from '@/lib/viewport'
import { baseName } from '@/lib/paths'
import { elementsToLayers, PageViewer, type LayerId } from '@/product/PageViewer'

import { ErrorState, NoJobState, WorkspaceHeader } from './common'
import { formatFieldValue } from './fieldValue'
import { DecisionPanel, REASON_FIELD_ID } from './review/DecisionPanel'
import { QueueList } from './review/QueueList'

type Decision = ReviewSubmission['decisions'][number]

const REVIEW_LAYERS: LayerId[] = ['evidence', 'words', 'layout']

/** Workspace 4: the queue of flagged and rejected fields, worst first, decided from the keyboard. */
export function ReviewWorkspace() {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  const { job, isPending: jobPending, error: jobError, refetch: refetchJobs } = useCurrentJob()
  const jobId = job?.id ?? null
  const queue = useReviewQueue(jobId, API_MODE === 'mock' || isEnded(job?.status))
  const submit = useSubmitReview(jobId)

  /** Decisions taken in this session, by item id. Items leave the queue as soon as they are decided. */
  const [decided, setDecided] = useState<Map<string, Decision>>(() => new Map())
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [draftValue, setDraftValue] = useState<string | null>(null)
  const [reasonCode, setReasonCode] = useState<string | null>(null)
  const [reasonError, setReasonError] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [newBox, setNewBox] = useState<BBox | null>(null)
  const [layers, setLayers] = useState<ReadonlySet<LayerId>>(() => new Set<LayerId>(['evidence']))
  const valueRef = useRef<HTMLInputElement>(null)
  const [narrow] = useState(isNarrowViewport)

  const open = useMemo(() => (queue.data?.items ?? []).filter((item) => !decided.has(item.id)), [queue.data, decided])
  const current = open.find((item) => item.id === currentId) ?? open[0] ?? null
  const index = current ? open.indexOf(current) : -1
  const evidence = current?.value.evidence[0] ?? null
  const page = evidence?.page ?? 1
  const document = useDocument(jobId, current ? current.doc_id : null, page)
  const viewerData = useMemo(
    () => elementsToLayers(document.data?.doc_id === current?.doc_id ? (document.data?.elements ?? []) : [], page, evidence && current ? [{ ...evidence, label: current.field.name }] : []),
    [document.data, page, evidence, current],
  )

  const originalText = current ? (formatFieldValue(current.value, current.field, locale) ?? '') : ''
  const valueText = draftValue ?? originalText
  const changed = draftValue !== null && draftValue !== originalText
  const correcting = changed || newBox !== null

  // A new item starts clean.
  const currentKey = current?.id ?? null
  useEffect(() => {
    setDraftValue(null)
    setReasonCode(null)
    setReasonError(false)
    setDrawing(false)
    setNewBox(null)
  }, [currentKey])

  const go = (delta: 1 | -1) => {
    if (open.length === 0) return
    const next = open[Math.min(open.length - 1, Math.max(0, index + delta))]
    if (next) setCurrentId(next.id)
  }

  const decide = (item: ReviewItem, decision: Decision, message: string) => {
    const following = open[index + 1] ?? open[index - 1] ?? null
    setDecided((previous) => new Map(previous).set(item.id, decision))
    setCurrentId(following?.id ?? null)
    submit.mutate({ decisions: [decision] })
    snackbar.show(message, {
      action: {
        label: t('common.undo'),
        onAction: () => {
          setDecided((previous) => {
            const next = new Map(previous)
            next.delete(item.id)
            return next
          })
          setCurrentId(item.id)
        },
      },
    })
  }

  const needReason = () => {
    setReasonError(true)
    requestAnimationFrame(() => window.document.getElementById(REASON_FIELD_ID)?.focus())
  }

  const accept = () => {
    if (current) decide(current, { id: current.id, action: 'accept' }, t('review.done.accepted', { field: current.field.name }))
  }
  const correct = () => {
    if (!current) return
    if (!correcting) {
      valueRef.current?.focus()
      valueRef.current?.select()
      return
    }
    if (!reasonCode) return needReason()
    decide(
      current,
      { id: current.id, action: 'correct', value: valueText, evidence: newBox ? { page, bbox: newBox } : null, reason_code: reasonCode },
      t('review.done.corrected', { field: current.field.name }),
    )
  }
  const notInDocument = () => {
    if (!current) return
    if (!reasonCode) return needReason()
    decide(current, { id: current.id, action: 'not_in_document', reason_code: reasonCode }, t('review.done.notInDocument', { field: current.field.name }))
  }

  const actions = useRef({ accept, correct, notInDocument, go, toggleDraw: () => setDrawing((value) => !value) })
  useEffect(() => {
    actions.current = { accept, correct, notInDocument, go, toggleDraw: () => setDrawing((value) => !value) }
  })

  // Single keys drive the queue, unless the person is typing or a menu or dialog is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return
      const target = event.target as HTMLElement | null
      if (target?.closest('[role="dialog"],[role="menu"],[role="listbox"],[role="combobox"]')) return
      const key = event.key.toLowerCase()
      if (key === 'a') actions.current.accept()
      else if (key === 'c') actions.current.correct()
      else if (key === 'n') actions.current.notInDocument()
      else if (key === 'd') actions.current.toggleDraw()
      else if (key === 'j') actions.current.go(1)
      else if (key === 'k') actions.current.go(-1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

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

  const total = queue.data?.total ?? 0
  const done = (queue.data?.done ?? 0) + decided.size
  const header = (
    <WorkspaceHeader
      title={t('nav.review')}
      detail={queue.data && total > 0 ? t('review.progress', { done: formatNumber(done, locale), total: formatNumber(total, locale) }) : null}
      actions={
        queue.data && total > 0 ? (
          <div className="flex items-center gap-4">
            <LinearProgress value={total > 0 ? done / total : 0} label={t('review.progress.label')} className="!w-40 max-lg:hidden" />
            <span className="tabular text-body-md text-on-surface-variant">{t('review.remaining', { count: open.length })}</span>
          </div>
        ) : null
      }
    />
  )

  if (!isServed('GET /v1/jobs/{job_id}/review') || (RUNS_JOBS && job.task !== null && job.task.fields.length === 0)) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <EmptyState
          icon="fact_check"
          title={t('review.later.title')}
          actions={
            <Button variant="tonal" icon="frame_inspect" onClick={() => void navigate('/inspect')}>
              {t('ask.job.inspect')}
            </Button>
          }
        >
          {t('review.later.body')}
        </EmptyState>
      </div>
    )
  }
  if (queue.isPending) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <SkeletonGroup label={t('review.loading')} className="grid min-h-0 flex-1 grid-cols-[320px_1fr_360px] gap-px bg-outline-variant">
          <div className="flex flex-col gap-3 bg-surface p-4">
            {Array.from({ length: 9 }, (_, row) => (
              <Skeleton key={row} height={36} />
            ))}
          </div>
          <div className="flex items-center justify-center bg-surface-container-low p-6">
            <Skeleton width="min(100%, 520px)" height="100%" />
          </div>
          <div className="flex flex-col gap-4 bg-surface p-5">
            <Skeleton width={180} height={24} />
            <Skeleton height={56} />
            <Skeleton height={56} />
            <Skeleton height={40} />
          </div>
        </SkeletonGroup>
      </div>
    )
  }
  if (queue.isError) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />
      </div>
    )
  }
  if (!current) {
    const nothing = total === 0
    return (
      <div className="flex h-full flex-col">
        {header}
        <EmptyState
          icon={nothing ? 'fact_check' : 'check_circle'}
          title={nothing ? t('review.empty.title') : t('review.finished.title')}
          actions={
            nothing ? (
              <Button variant="tonal" onClick={() => void navigate('/results')}>
                {t('review.empty.action')}
              </Button>
            ) : (
              <>
                <Button variant="outlined" icon="refresh" onClick={() => snackbar.show(t('review.finished.recheck.sample'))}>
                  {t('review.finished.recheck')}
                </Button>
                <Button variant="filled" icon="download" onClick={() => void navigate('/results')}>
                  {t('review.finished.export')}
                </Button>
              </>
            )
          }
        >
          {nothing ? t('review.empty.body') : t('review.finished.body', { count: decided.size })}
        </EmptyState>
      </div>
    )
  }

  const viewer = (
    <PageViewer
      label={t('inspect.viewer.label', { name: baseName(current.doc_path), page, count: document.data?.pages.length ?? page })}
      size={naturalPageSize(document.data?.pages.find((item) => item.index === page))}
      imageUrl={(width) => pageImageUrl(job.id, current.doc_id, page, 'working', width)}
      page={page}
      pageCount={document.data?.pages.length ?? page}
      data={viewerData}
      availableLayers={REVIEW_LAYERS}
      layers={layers}
      onLayersChange={setLayers}
      focusBox={evidence?.bbox ?? null}
      layerPanel="closed"
      drawing={drawing}
      draft={newBox}
      onDraw={(box) => {
        setNewBox(box)
        setDrawing(false)
      }}
      loading={document.isPending}
      toolbar={
        <>
          <Button variant={drawing ? 'tonal' : 'text'} size="sm" icon="draw" aria-pressed={drawing} aria-keyshortcuts="D" className="@max-[600px]/viewer:hidden" onClick={() => setDrawing(!drawing)}>
            {drawing ? t('review.draw.active') : t('review.draw')}
          </Button>
          <IconButton icon="draw" size="sm" label={t('review.draw')} selected={drawing} aria-keyshortcuts="D" className="hidden @max-[600px]/viewer:inline-flex" onClick={() => setDrawing(!drawing)} />
        </>
      }
    />
  )

  const panel = (
    <DecisionPanel
      item={current}
      value={valueText}
      onValueChange={setDraftValue}
      changed={changed}
      onReset={() => setDraftValue(null)}
      correcting={correcting}
      page={page}
      hasNewBox={newBox !== null}
      onDiscardBox={() => setNewBox(null)}
      reasonCodes={queue.data.reason_codes}
      reasonCode={reasonCode}
      onReasonChange={(code) => {
        setReasonCode(code)
        setReasonError(false)
      }}
      reasonMissing={reasonError}
      onAccept={accept}
      onCorrect={correct}
      onNotInDocument={notInDocument}
      valueRef={valueRef}
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1">
        <SplitPane
          fixed="start"
          defaultSize={narrow ? 248 : 320}
          min={200}
          max={480}
          storageKey="review.queue"
          label={t('review.resize.queue')}
          start={<QueueList items={open} currentId={current.id} onSelect={setCurrentId} />}
          end={<SplitPane fixed="end" defaultSize={narrow ? 304 : 360} min={280} max={520} storageKey="review.decision" label={t('review.resize.decision')} start={viewer} end={panel} />}
        />
      </div>
      <div className={cx('flex h-10 flex-none items-center gap-5 overflow-x-auto border-t border-outline-variant px-6')} aria-label={t('review.shortcuts')} role="group">
        <KeyboardHint keys="A" label={t('review.accept')} />
        <KeyboardHint keys="C" label={t('review.correct')} />
        <KeyboardHint keys="N" label={t('review.notInDocument')} />
        <KeyboardHint keys="D" label={t('review.draw')} />
        <KeyboardHint keys={['J', 'K']} label={t('review.hint.move')} />
        <KeyboardHint keys="E" label={t('viewer.hint.evidence')} />
        <span className="ml-auto whitespace-nowrap text-body-sm text-on-surface-variant">{t('review.position', { index: index + 1, count: open.length })}</span>
      </div>
    </div>
  )
}
