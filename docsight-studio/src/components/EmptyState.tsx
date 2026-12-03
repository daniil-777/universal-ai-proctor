import type { ReactNode } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'

export interface EmptyStateProps {
  icon: IconName
  /** What happened, in a few words. */
  title: string
  /** What to do next. */
  children?: ReactNode
  actions?: ReactNode
  /** `md` fills a workspace, `sm` a panel, `xs` is a single quiet line for narrow panes. */
  size?: 'md' | 'sm' | 'xs'
  /** Heading level of the title, so the document outline stays correct. */
  headingLevel?: 2 | 3 | 4
  className?: string
}

/** Says what happened and what to do next, for empty and failed regions. */
export function EmptyState({ icon, title, children, actions, size = 'md', headingLevel = 2, className }: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const
  return (
    <div className={cx('ds-empty', className)} data-size={size}>
      <div className="ds-empty__icon">
        <Icon name={icon} />
      </div>
      <div className="ds-empty__text">
        <Heading className="ds-empty__title">{title}</Heading>
        {children && <p className="ds-empty__body">{children}</p>}
        {actions && <div className="ds-empty__actions">{actions}</div>}
      </div>
    </div>
  )
}
