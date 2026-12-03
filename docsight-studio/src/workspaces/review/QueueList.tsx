import type { ReviewItem } from '@/api/types'
import { StatusChip } from '@/components/StatusChip'
import { useLocale, useT } from '@/i18n'
import { formatPercent } from '@/lib/format'
import { baseName } from '@/lib/paths'

import { formatFieldValue } from '../fieldValue'

export interface QueueListProps {
  /** Open items, worst first, as the service ordered them. */
  items: readonly ReviewItem[]
  currentId: string | null
  onSelect: (id: string) => void
}

/** The left pane of Review: the fields that still need a decision. */
export function QueueList({ items, currentId, onSelect }: QueueListProps) {
  const t = useT()
  const locale = useLocale()
  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={t('review.queue')}>
      <div className="flex h-12 flex-none items-center gap-2 border-b border-outline-variant px-4">
        <h2 className="m-0 text-title-sm">{t('review.queue')}</h2>
        <span className="text-body-sm text-on-surface-variant">{t('review.queue.order')}</span>
      </div>
      <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-2" role="list">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="ds-state group grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-sm px-2 py-1.5 text-left aria-[current=true]:bg-secondary-container aria-[current=true]:text-on-secondary-container"
              aria-current={item.id === currentId ? 'true' : undefined}
              onClick={() => onSelect(item.id)}
            >
              <StatusChip status={item.value.status} variant="icon" />
              <span className="flex min-w-0 flex-col">
                <span className="flex items-baseline gap-2">
                  <span className="font-mono text-code font-medium">{item.field.name}</span>
                  <span className="tabular truncate text-dense">{formatFieldValue(item.value, item.field, locale) ?? '—'}</span>
                </span>
                <span className="truncate text-body-sm text-on-surface-variant group-aria-[current=true]:text-on-secondary-container">{baseName(item.doc_path)}</span>
              </span>
              <span className="tabular text-body-sm text-on-surface-variant group-aria-[current=true]:text-on-secondary-container">{item.value.confidence === null ? '—' : formatPercent(item.value.confidence, locale)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
