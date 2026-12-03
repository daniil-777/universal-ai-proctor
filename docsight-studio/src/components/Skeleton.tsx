import type { CSSProperties, ReactNode } from 'react'

import { cx } from '@/lib/cx'

export interface SkeletonProps {
  width?: number | string
  height?: number | string
  shape?: 'rect' | 'circle' | 'pill'
  className?: string
  style?: CSSProperties
}

/** A placeholder with the size of the content that is loading. Decorative: wrap a set in SkeletonGroup. */
export function Skeleton({ width = '100%', height = 16, shape = 'rect', className, style }: SkeletonProps) {
  return <span aria-hidden="true" className={cx('ds-skeleton', className)} data-shape={shape} style={{ width, height, ...style }} />
}

/** Announces "loading" once for a group of skeletons. */
export function SkeletonGroup({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="visually-hidden">{label}</span>
      {children}
    </div>
  )
}
