import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { focusableWithin } from '@/lib/focus'
import { useDomId } from '@/lib/ids'
import { Portal } from '@/lib/Portal'

export interface DialogProps {
  open: boolean
  /** Called for Esc and a press on the scrim. Omit `dismissible` to force an explicit choice. */
  onClose: () => void
  title: string
  icon?: IconName
  children?: ReactNode
  /** Buttons, the confirming action last. */
  actions?: ReactNode
  /** Esc and the scrim close the dialog. Default true. */
  dismissible?: boolean
  className?: string
}

/**
 * M3 basic dialog. Modal: focus moves into it, Tab cycles inside it, Esc closes it, and focus returns to
 * whatever opened it. Focus starts on the dialog itself (or on [data-autofocus]) so that Enter can never
 * confirm something the person has not read.
 */
export function Dialog({ open, onClose, title, icon, children, actions, dismissible = true, className }: DialogProps) {
  const titleId = useDomId('dialog-title')
  const bodyId = useDomId('dialog-body')
  const surfaceRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const surface = surfaceRef.current
    const preferred = surface?.querySelector<HTMLElement>('[data-autofocus]')
    ;(preferred ?? surface)?.focus()
    return () => {
      if (previous?.isConnected) previous.focus()
    }
  }, [open])

  if (!open) return null

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && dismissible) {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || !surfaceRef.current) return
    const items = focusableWithin(surfaceRef.current)
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) {
      event.preventDefault()
      return
    }
    const current = document.activeElement
    if (event.shiftKey && (current === first || current === surfaceRef.current)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && current === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <Portal>
      <div
        className="ds-scrim"
        onPointerDown={(event) => {
          if (dismissible && event.target === event.currentTarget) onClose()
        }}
      >
        <div
          ref={surfaceRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={children ? bodyId : undefined}
          tabIndex={-1}
          className={cx('ds-dialog', className)}
          onKeyDown={onKeyDown}
        >
          <div className="ds-dialog__header">
            {icon && <Icon name={icon} />}
            <h2 id={titleId} className="ds-dialog__title">
              {title}
            </h2>
          </div>
          {children && (
            <div id={bodyId} className="ds-dialog__body">
              {children}
            </div>
          )}
          <div className="ds-dialog__actions">{actions}</div>
        </div>
      </div>
    </Portal>
  )
}
