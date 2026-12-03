import type { ReactNode } from 'react'

import { cx } from '@/lib/cx'

export interface KeyboardHintProps {
  /** One key, or the keys of a chord pressed together. */
  keys: string | string[]
  /** What the shortcut does. */
  label?: ReactNode
  className?: string
}

/** A keyboard shortcut, set in <kbd>. Purely informative: the shortcut itself is wired by the screen. */
export function KeyboardHint({ keys, label, className }: KeyboardHintProps) {
  const list = Array.isArray(keys) ? keys : [keys]
  return (
    <span className={cx('ds-kbd-hint', className)}>
      <span className="ds-kbd-hint__keys">
        {list.map((key) => (
          <kbd key={key} className="ds-kbd">
            {key}
          </kbd>
        ))}
      </span>
      {label && <span>{label}</span>}
    </span>
  )
}
