import type { HTMLAttributes, ReactNode } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'

export interface ListProps extends HTMLAttributes<HTMLUListElement> {
  /** 36 px rows with 13/20 text, for trees, queues and inspectors. */
  dense?: boolean
}

export function List({ dense = false, className, ...rest }: ListProps) {
  return <ul role="list" className={cx('ds-list', className)} data-dense={dense ? 'true' : undefined} {...rest} />
}

export interface ListItemProps {
  headline: ReactNode
  supporting?: ReactNode
  icon?: IconName
  /** Custom leading element instead of an icon. */
  leading?: ReactNode
  trailing?: ReactNode
  /** The current item of the list. */
  selected?: boolean
  disabled?: boolean
  /** Makes the row a button. */
  onClick?: () => void
  className?: string
  /** Left padding steps for tree levels. */
  indent?: number
  'aria-label'?: string
}

/** A row: leading icon, one or two lines of text, trailing detail. A button when it has an action. */
export function ListItem({
  headline,
  supporting,
  icon,
  leading,
  trailing,
  selected = false,
  disabled = false,
  onClick,
  className,
  indent = 0,
  ...rest
}: ListItemProps) {
  const content = (
    <>
      {leading ?? (icon && <Icon name={icon} />)}
      <span className="ds-list-item__text">
        <span className="ds-list-item__headline">{headline}</span>
        {supporting && <span className="ds-list-item__supporting">{supporting}</span>}
      </span>
      {trailing && <span className="ds-list-item__trailing">{trailing}</span>}
    </>
  )
  const shared = {
    className: cx('ds-list-item', onClick && 'ds-state', className),
    'data-lines': supporting ? '2' : '1',
    style: indent ? { paddingLeft: 12 + indent * 20 } : undefined,
    ...rest,
  }
  return (
    <li>
      {onClick ? (
        <button type="button" {...shared} aria-current={selected ? 'true' : undefined} disabled={disabled} onClick={onClick}>
          {content}
        </button>
      ) : (
        <div {...shared} aria-current={selected ? 'true' : undefined} aria-disabled={disabled || undefined}>
          {content}
        </div>
      )}
    </li>
  )
}
