import type { ReactNode } from 'react'

import { useT } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'

import { IconButton } from './Button'

export type BannerTone = 'info' | 'success' | 'warning' | 'error'

const icons: Record<BannerTone, IconName> = {
  info: 'info',
  success: 'check_circle',
  warning: 'warning',
  error: 'error',
}

export interface BannerProps {
  tone?: BannerTone
  title?: ReactNode
  children?: ReactNode
  /** Buttons; use text buttons. */
  actions?: ReactNode
  onDismiss?: () => void
  className?: string
}

/** An inline message about the state of a region. Errors and warnings interrupt (alert); the rest are polite. */
export function Banner({ tone = 'info', title, children, actions, onDismiss, className }: BannerProps) {
  const t = useT()
  const urgent = tone === 'error' || tone === 'warning'
  return (
    <div className={cx('ds-banner', className)} data-tone={tone} role={urgent ? 'alert' : 'status'}>
      <Icon name={icons[tone]} filled />
      <div className="ds-banner__body">
        {title && <div className="ds-banner__title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
      {(actions || onDismiss) && (
        <div className="ds-banner__actions">
          {actions}
          {onDismiss && <IconButton icon="close" size="sm" label={t('common.dismiss')} onClick={onDismiss} />}
        </div>
      )}
    </div>
  )
}
