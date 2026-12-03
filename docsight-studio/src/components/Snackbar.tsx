import { useEffect, useRef, useState } from 'react'

import { useT } from '@/i18n'

import { Button, IconButton } from './Button'
import { useSnackbarStore } from './snackbarStore'

/** Mount once. A polite live region that shows the oldest queued message. */
export function SnackbarHost() {
  const t = useT()
  const current = useSnackbarStore((state) => state.queue[0])
  const dismiss = useSnackbarStore((state) => state.dismiss)
  const [paused, setPaused] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!current || paused) return
    const duration = current.duration ?? (current.action ? 8000 : 5000)
    timer.current = window.setTimeout(() => dismiss(current.id), duration)
    return () => window.clearTimeout(timer.current)
  }, [current, paused, dismiss])

  return (
    <div className="ds-snackbar-host" role="status" aria-live="polite" aria-atomic="true">
      {current && (
        <div
          key={current.id}
          className="ds-snackbar"
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
        >
          <span className="ds-snackbar__message">{current.message}</span>
          {current.action && (
            <Button
              variant="text"
              size="sm"
              onClick={() => {
                current.action?.onAction()
                dismiss(current.id)
              }}
            >
              {current.action.label}
            </Button>
          )}
          <IconButton icon="close" size="sm" label={t('common.dismiss')} onClick={() => dismiss(current.id)} />
        </div>
      )}
    </div>
  )
}
