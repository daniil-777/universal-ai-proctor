import { useNavigate } from 'react-router'

import { useJob } from '@/api/hooks'
import { Banner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { LinearProgress } from '@/components/Progress'
import { jobStatusMeta } from '@/components/status'
import { useLocale, useT } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { formatNumber, formatSeconds } from '@/lib/format'

/**
 * The job Ask has just started, followed live: the event stream of the open job (Layout) invalidates this query,
 * so status, stage and counts change without a reload. Every number is the service's own.
 */
export function JobCard({ jobId }: { jobId: string }) {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  const job = useJob(jobId)
  if (!job.data) return null
  const { name, status, counts, progress, summary, message, error } = job.data
  const meta = jobStatusMeta[status]
  const ended = status === 'finished' || status === 'failed' || status === 'cancelled'
  return (
    <Card variant="outlined" role="region" aria-labelledby="job-title" className="flex flex-col gap-4 p-6" data-job-status={status}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="job-title" className="m-0 text-title-lg">
          {t('ask.job.title', { name })}
        </h2>
        <span className="ds-status" data-tone={meta.tone} role="status">
          <Icon name={meta.icon} spin={meta.spin} />
          {t(meta.label)}
        </span>
        <span className="font-mono text-code text-on-surface-variant">{jobId}</span>
      </div>
      <LinearProgress value={ended ? 1 : progress} label={t(meta.label)} />
      <dl className="m-0 flex flex-wrap gap-x-8 gap-y-2 text-body-md">
        {counts.pages_total > 0 && (
          <div>
            <dt className="sr-only">{t('ask.plan.files')}</dt>
            <dd className="tabular m-0">{t('ask.job.pages', { done: formatNumber(counts.pages_done, locale), total: formatNumber(counts.pages_total, locale) })}</dd>
          </div>
        )}
        {counts.documents_total !== null && (
          <div>
            <dt className="sr-only">{t('ask.plan.files')}</dt>
            <dd className="tabular m-0">{t('ask.job.documents', { done: formatNumber(counts.documents_done, locale), total: formatNumber(counts.documents_total, locale) })}</dd>
          </div>
        )}
        {counts.stage && !ended && (
          <div>
            <dt className="sr-only">{t('ask.job.stage', { stage: '' })}</dt>
            <dd className="m-0 font-mono text-code">{t('ask.job.stage', { stage: counts.stage })}</dd>
          </div>
        )}
        {ended && summary.seconds > 0 && (
          <div>
            <dt className="sr-only">{t('ask.plan.time')}</dt>
            <dd className="tabular m-0">{formatSeconds(summary.seconds, locale)}</dd>
          </div>
        )}
      </dl>
      {status === 'failed' && (
        <Banner tone="error" title={t('job.status.failed')}>
          {error ?? message}
        </Banner>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {status === 'finished' && (
          <Button variant="outlined" icon="table" onClick={() => void navigate('/results')}>
            {t('ask.job.results')}
          </Button>
        )}
        <Button variant={ended ? 'filled' : 'tonal'} icon="frame_inspect" onClick={() => void navigate('/inspect')}>
          {t('ask.job.inspect')}
        </Button>
      </div>
    </Card>
  )
}
