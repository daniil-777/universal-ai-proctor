import type { ReactNode } from 'react'

import { IconButton } from '@/components/Button'
import { useLocale, useT } from '@/i18n'
import { cx } from '@/lib/cx'
import { formatPercent } from '@/lib/format'

export interface ViewerToolbarProps {
  /** Extra controls at the start, such as original/working. */
  start?: ReactNode
  /** A small preview: zoom only. */
  compact: boolean
  page: number
  pageCount: number
  onPage: (page: number) => void
  zoom: number
  onZoomStep: (direction: 1 | -1) => void
  onZoomReset: () => void
  fit: 'width' | 'page' | null
  onFit: (mode: 'width' | 'page') => void
  layersOpen: boolean
  onToggleLayers: () => void
}

/**
 * The bar above the page: page navigation, zoom, fit and the layer toggle.
 * It adapts to the width of the viewer itself (container queries), not of the window: in a narrow pane the
 * page label shortens to "3 / 12" and the less used controls step aside. Their shortcuts keep working.
 */
export function ViewerToolbar({ start, compact, page, pageCount, onPage, zoom, onZoomStep, onZoomReset, fit, onFit, layersOpen, onToggleLayers }: ViewerToolbarProps) {
  const t = useT()
  const locale = useLocale()
  const label = t('viewer.pageOf', { page, count: pageCount })
  return (
    <div className="flex h-12 flex-none items-center gap-1 overflow-hidden border-b border-outline-variant bg-surface px-2" role="toolbar" aria-label={t('viewer.toolbar')}>
      {start}
      {!compact && (
        <div className="mx-auto flex flex-none items-center gap-1 @max-[520px]/viewer:gap-0">
          <IconButton icon="chevron_left" size="sm" label={t('viewer.previousPage')} disabled={page <= 1} onClick={() => onPage(page - 1)} />
          {/* Only one of the two labels is displayed, so only one is announced. */}
          <span className="tabular min-w-24 text-center text-body-md text-on-surface @max-[520px]/viewer:hidden" aria-live="polite">
            {label}
          </span>
          <span className="tabular hidden min-w-10 text-center text-body-md text-on-surface @max-[520px]/viewer:inline" aria-label={label}>
            {page} / {pageCount}
          </span>
          <IconButton icon="chevron_right" size="sm" label={t('viewer.nextPage')} disabled={page >= pageCount} onClick={() => onPage(page + 1)} />
        </div>
      )}
      <div className={cx('flex flex-none items-center gap-0.5', compact && 'ml-auto')}>
        <IconButton icon="zoom_out" size="sm" label={t('viewer.zoomOut')} onClick={() => onZoomStep(-1)} />
        <button
          type="button"
          className="ds-state tabular h-8 min-w-14 rounded-full px-2 text-label-lg text-on-surface-variant @max-[600px]/viewer:hidden"
          aria-label={t('viewer.zoomReset', { zoom: formatPercent(zoom, locale) })}
          onClick={onZoomReset}
        >
          {formatPercent(zoom, locale)}
        </button>
        <IconButton icon="zoom_in" size="sm" label={t('viewer.zoomIn')} onClick={() => onZoomStep(1)} />
        <IconButton icon="fit_width" size="sm" label={t('viewer.fitWidth')} selected={fit === 'width'} onClick={() => onFit('width')} />
        <IconButton icon="fit_page" size="sm" label={t('viewer.fitPage')} selected={fit === 'page'} className="@max-[440px]/viewer:hidden" onClick={() => onFit('page')} />
        {!compact && (
          <>
            <span className="mx-1 h-5 w-px bg-outline-variant" aria-hidden="true" />
            <IconButton icon="layers" size="sm" label={t('viewer.toggleLayers')} selected={layersOpen} aria-keyshortcuts="L" onClick={onToggleLayers} />
          </>
        )}
      </div>
    </div>
  )
}
