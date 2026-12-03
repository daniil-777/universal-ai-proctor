import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { DocumentSummary, RollupStatus } from '@/api/types'
import { FilterChip } from '@/components/Chip'
import { EmptyState } from '@/components/EmptyState'
import type { FieldStatus } from '@/components/status'
import { StatusChip } from '@/components/StatusChip'
import { useLocale, useT } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { formatNumber } from '@/lib/format'

import { baseName } from '@/lib/paths'

import { fileIcon } from './shared'

const ROLLUP_TO_FIELD: Partial<Record<RollupStatus, FieldStatus>> = { flagged: 'flagged', rejected: 'rejected' }

type TreeRow = { kind: 'doc'; doc: DocumentSummary } | { kind: 'page'; doc: DocumentSummary; page: number; status: RollupStatus }

/** The left pane: every document of the job with its pages, virtualised, with a filter for what needs attention. */
export function DocumentTree({
  documents,
  docId,
  page,
  onOpen,
}: {
  documents: DocumentSummary[]
  docId: string | null
  page: number
  onOpen: (docId: string, page: number) => void
}) {
  const t = useT()
  const locale = useLocale()
  const [filter, setFilter] = useState<'all' | 'attention'>('all')
  const [open, setOpen] = useState<Set<string>>(() => new Set(docId ? [docId] : []))
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (docId) setOpen((current) => (current.has(docId) ? current : new Set(current).add(docId)))
  }, [docId])

  const rows = useMemo<TreeRow[]>(() => {
    const visible = filter === 'all' ? documents : documents.filter((doc) => doc.status !== 'ok')
    return visible.flatMap((doc): TreeRow[] => [
      { kind: 'doc', doc },
      ...(open.has(doc.doc_id) ? doc.pages.map((item): TreeRow => ({ kind: 'page', doc, page: item.index, status: item.status })) : []),
    ])
  }, [documents, filter, open])
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => 36, overscan: 12 })
  const attention = documents.filter((doc) => doc.status !== 'ok').length

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const status = (value: RollupStatus) => {
    const mapped = ROLLUP_TO_FIELD[value]
    return mapped ? <StatusChip status={mapped} variant="icon" /> : null
  }

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={t('inspect.documents')}>
      <div className="flex h-12 flex-none items-center gap-2 border-b border-outline-variant px-4">
        <h2 className="m-0 text-title-sm">{t('inspect.documents')}</h2>
        <span className="tabular text-body-sm text-on-surface-variant">{formatNumber(documents.length, locale)}</span>
      </div>
      <div className="flex flex-none items-center px-3 py-2">
        <FilterChip icon="flag" selected={filter === 'attention'} onSelectedChange={(on) => setFilter(on ? 'attention' : 'all')}>
          <span className="inline-flex items-center gap-2">
            {t('inspect.filter.attention')}
            <span className="tabular text-on-surface-variant">{formatNumber(attention, locale)}</span>
          </span>
        </FilterChip>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {rows.length === 0 ? (
          <EmptyState icon="check_circle" size="sm" title={t('inspect.filter.none')} headingLevel={3} />
        ) : (
          <ul role="list" className="ds-list relative" data-dense="true" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]!
              const isDoc = row.kind === 'doc'
              const current = isDoc ? row.doc.doc_id === docId && !open.has(row.doc.doc_id) : row.doc.doc_id === docId && row.page === page
              return (
                <li key={isDoc ? row.doc.doc_id : `${row.doc.doc_id}:${row.page}`} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${item.start}px)`, height: 36 }}>
                  <button
                    type="button"
                    className="ds-list-item ds-state h-full rounded-sm"
                    style={{ paddingLeft: isDoc ? 4 : 40 }}
                    aria-current={current ? 'true' : undefined}
                    aria-expanded={isDoc ? open.has(row.doc.doc_id) : undefined}
                    title={isDoc ? row.doc.path : undefined}
                    onClick={() => {
                      if (isDoc) {
                        toggle(row.doc.doc_id)
                        if (!open.has(row.doc.doc_id)) onOpen(row.doc.doc_id, 1)
                      } else onOpen(row.doc.doc_id, row.page)
                    }}
                  >
                    {isDoc && <Icon name="chevron_right" size={18} className={cx('transition-transform duration-short2', open.has(row.doc.doc_id) && 'rotate-90')} />}
                    {isDoc && <Icon name={fileIcon(row.doc.media_type)} size={18} />}
                    <span className="ds-list-item__text">
                      <span className="ds-list-item__headline">{isDoc ? baseName(row.doc.path) : t('inspect.page', { page: row.page })}</span>
                    </span>
                    <span className="ds-list-item__trailing">
                      {isDoc && <span className="tabular">{row.doc.page_count}</span>}
                      {status(isDoc ? row.doc.status : row.status)}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
