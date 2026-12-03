import type { PageQuality, StageRun } from '@/api/types'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import type { StageStatus } from '@/components/status'
import { StatusChip } from '@/components/StatusChip'
import { useLocale, useT } from '@/i18n'
import { cx } from '@/lib/cx'
import { formatNumber, formatSeconds } from '@/lib/format'

import { ErrorState } from '../common'
import { runLevel } from './runLevel'

/** The right pane: the stage runs of the open page in order, and the quality signals that routed it. */
export function Timeline({ runs, quality, selectedRun, onSelect, pending, error, onRetry }: { runs: StageRun[]; quality: PageQuality | null; selectedRun: string | null; onSelect: (id: string) => void; pending: boolean; error: unknown; onRetry: () => void }) {
  const t = useT()
  const locale = useLocale()
  const facts: Array<[string, string]> = quality
    ? [
        [t('inspect.quality.kind'), t(`quality.kind.${quality.kind}`)],
        [t('inspect.quality.dpi'), quality.dpi === null ? '—' : String(quality.dpi)],
        [t('inspect.quality.blur'), formatNumber(quality.blur, locale, { maximumFractionDigits: 2 })],
        [t('inspect.quality.skew'), `${formatNumber(quality.skew_deg, locale, { maximumFractionDigits: 1 })}°`],
        [t('inspect.quality.contrast'), formatNumber(quality.contrast, locale, { maximumFractionDigits: 2 })],
        [t('inspect.quality.textLayer'), quality.has_text_layer ? (quality.text_layer_trusted ? t('inspect.quality.trusted') : t('inspect.quality.untrusted')) : t('inspect.quality.none')],
      ]
    : []
  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={t('inspect.timeline')}>
      <div className="flex h-12 flex-none items-center gap-2 border-b border-outline-variant px-4">
        <h2 className="m-0 text-title-sm">{t('inspect.timeline')}</h2>
        <span className="text-body-sm text-on-surface-variant">{t('inspect.timeline.scope')}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pending ? (
          <SkeletonGroup label={t('inspect.timeline.loading')} className="flex flex-col gap-2 p-4">
            {Array.from({ length: 7 }, (_, index) => (
              <Skeleton key={index} height={28} />
            ))}
          </SkeletonGroup>
        ) : error ? (
          <ErrorState error={error} onRetry={onRetry} size="sm" />
        ) : (
          <>
            <ol className="m-0 list-none p-2">
              {runs.map((run) => {
                const status: StageStatus = run.status
                return (
                  <li key={run.id}>
                    <button
                      type="button"
                      className="ds-state grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-sm px-2 py-1.5 text-left text-dense aria-[current=true]:bg-secondary-container aria-[current=true]:text-on-secondary-container"
                      aria-current={run.id === selectedRun ? 'true' : undefined}
                      onClick={() => onSelect(run.id)}
                    >
                      <StatusChip kind="stage" status={status} variant="icon" />
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="font-mono text-code font-medium">{run.stage}</span>
                        {runLevel(run) !== null && <span className="rounded-xs bg-surface-container-high px-1 text-label-sm text-on-surface-variant">L{runLevel(run)}</span>}
                        <span className="truncate font-mono text-code text-on-surface-variant">{run.engine ?? ''}</span>
                      </span>
                      <span className="tabular text-body-sm text-on-surface-variant">{run.status === 'skipped' ? t('status.stage.skipped') : formatSeconds(run.seconds, locale)}</span>
                      {run.message && <span className={cx('col-start-2 col-end-4 text-body-sm', run.status === 'failed' ? 'text-error' : 'text-on-surface-variant')}>{run.message}</span>}
                    </button>
                  </li>
                )
              })}
            </ol>
            {facts.length > 0 && (
              <div className="border-t border-outline-variant px-4 py-3">
                <h3 className="m-0 mb-2 text-label-md text-on-surface-variant">{t('inspect.quality')}</h3>
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-dense">
                  {facts.map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-on-surface-variant">{label}</dt>
                      <dd className="tabular m-0 text-right">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
