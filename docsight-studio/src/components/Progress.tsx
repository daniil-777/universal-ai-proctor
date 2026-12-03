import { cx } from '@/lib/cx'

export interface ProgressProps {
  /** 0 to 1. Omit for an indeterminate indicator. */
  value?: number
  /** Required: what is in progress. */
  label: string
  className?: string
}

function ariaProps(value: number | undefined, label: string) {
  const determinate = value !== undefined
  const clamped = determinate ? Math.min(1, Math.max(0, value)) : undefined
  return {
    clamped,
    aria: {
      role: 'progressbar' as const,
      'aria-label': label,
      'aria-valuemin': determinate ? 0 : undefined,
      'aria-valuemax': determinate ? 100 : undefined,
      'aria-valuenow': clamped === undefined ? undefined : Math.round(clamped * 100),
    },
  }
}

/** A 4 px bar: determinate with a value, otherwise it sweeps. */
export function LinearProgress({ value, label, className }: ProgressProps) {
  const { clamped, aria } = ariaProps(value, label)
  return (
    <span className={cx('ds-linear', className)} data-indeterminate={clamped === undefined ? 'true' : undefined} {...aria}>
      <span
        className="ds-linear__bar"
        data-essential-motion=""
        style={clamped === undefined ? undefined : { width: `${clamped * 100}%` }}
      />
    </span>
  )
}

export interface CircularProgressProps extends ProgressProps {
  /** Diameter in pixels. */
  size?: number
}

/** A ring: determinate with a value, otherwise it spins. */
export function CircularProgress({ value, label, size = 40, className }: CircularProgressProps) {
  const { clamped, aria } = ariaProps(value, label)
  const stroke = Math.max(2, Math.round(size / 10))
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const shown = clamped ?? 0.7
  return (
    <svg
      className={cx('ds-circular', className)}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      data-indeterminate={clamped === undefined ? 'true' : undefined}
      data-essential-motion=""
      {...aria}
    >
      <circle className="ds-circular__track" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} />
      <circle
        className="ds-circular__arc"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - shown)}
      />
    </svg>
  )
}
