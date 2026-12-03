import { useLocale, useT } from '@/i18n'
import { cx } from '@/lib/cx'
import { formatPercent } from '@/lib/format'

import type { Tone } from './status'

export interface ConfidenceBarProps {
  /** 0 to 1, or null when the engine gave no score. */
  value: number | null
  /** Colours the fill by the status the service decided. The Studio applies no thresholds of its own. */
  tone?: Tone
  /** `inline`: a 4 px bar, optionally with the number. `edge`: a 2 px bar along the bottom of a grid cell. */
  variant?: 'inline' | 'edge'
  showValue?: boolean
  label?: string
  className?: string
}

/** Confidence as a thin bar. Exposed as a meter, with the percentage as its text value. */
export function ConfidenceBar({ value, tone, variant = 'inline', showValue = false, label, className }: ConfidenceBarProps) {
  const t = useT()
  const locale = useLocale()
  const known = value !== null && Number.isFinite(value)
  const clamped = known ? Math.min(1, Math.max(0, value)) : 0
  const text = known ? formatPercent(clamped, locale) : t('confidence.none')
  return (
    <span
      className={cx('ds-confidence', className)}
      data-variant={variant}
      data-tone={tone}
      data-unknown={known ? undefined : 'true'}
      role="meter"
      aria-label={label ?? t('confidence.label')}
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={known ? clamped : undefined}
      aria-valuetext={text}
    >
      <span className="ds-confidence__track">
        {known && <span className="ds-confidence__fill" style={{ width: `${clamped * 100}%` }} />}
      </span>
      {showValue && (
        <span className="ds-confidence__value" aria-hidden="true">
          {known ? text : '–'}
        </span>
      )}
    </span>
  )
}
