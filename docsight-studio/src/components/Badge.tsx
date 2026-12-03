import type { ReactNode } from 'react'

import { cx } from '@/lib/cx'

export interface BadgeProps {
  /** The number to show. Omit with `dot` for a plain marker. */
  count?: number
  /** Counts above this are shown as "max+". */
  max?: number
  dot?: boolean
  tone?: 'error' | 'primary' | 'neutral'
  /** What the badge means, for assistive technology: "12 fields to review". */
  label: string
  /** When given, the badge is pinned to the top corner of this element. */
  children?: ReactNode
  className?: string
}

/** A small count or marker. The visible number is decorative; the label carries the meaning. */
export function Badge({ count, max = 999, dot = false, tone = 'error', label, children, className }: BadgeProps) {
  const hidden = !dot && (count === undefined || count <= 0)
  const text = count !== undefined && count > max ? `${max}+` : String(count ?? '')
  const badge = hidden ? null : (
    <span className={cx('ds-badge', className)} data-dot={dot ? 'true' : undefined} data-tone={tone}>
      {!dot && <span aria-hidden="true">{text}</span>}
      <span className="visually-hidden">{label}</span>
    </span>
  )
  if (children === undefined) return badge
  return (
    <span className="ds-badge-anchor">
      {children}
      {badge}
    </span>
  )
}
