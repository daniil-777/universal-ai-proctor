import { useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'

export interface TabItem<V extends string = string> {
  value: V
  label: string
  icon?: IconName
  /** Shown after the label: a count. */
  trailing?: ReactNode
  disabled?: boolean
}

export interface TabsProps<V extends string = string> {
  /** Names the tab list. */
  label: string
  /** Shared with TabPanel so tabs and panels reference each other. */
  idBase: string
  items: ReadonlyArray<TabItem<V>>
  value: V
  onChange: (value: V) => void
  size?: 'md' | 'sm'
  /** Draw the line under the tab list. Turn off when the surrounding bar draws it. */
  divider?: boolean
  className?: string
}

/** M3 primary tabs. Arrow keys, Home and End move between tabs and activate them; Tab moves into the panel. */
export function Tabs<V extends string = string>({ label, idBase, items, value, onChange, size = 'md', divider = true, className }: TabsProps<V>) {
  const listRef = useRef<HTMLDivElement>(null)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = items.filter((item) => !item.disabled)
    const current = enabled.findIndex((item) => item.value === value)
    let next: TabItem<V> | undefined
    if (event.key === 'ArrowRight') next = enabled[(current + 1) % enabled.length]
    else if (event.key === 'ArrowLeft') next = enabled[(current - 1 + enabled.length) % enabled.length]
    else if (event.key === 'Home') next = enabled[0]
    else if (event.key === 'End') next = enabled[enabled.length - 1]
    else return
    event.preventDefault()
    if (!next) return
    onChange(next.value)
    listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(`${idBase}-tab-${next.value}`)}`)?.focus()
  }

  return (
    <div ref={listRef} role="tablist" aria-label={label} className={cx('ds-tabs', className)} data-size={size} data-divider={divider ? undefined : 'false'} onKeyDown={onKeyDown}>
      {items.map((item) => {
        const selected = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={`${idBase}-tab-${item.value}`}
            className="ds-tab ds-state"
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${item.value}`}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
          >
            {item.icon && <Icon name={item.icon} />}
            {item.label}
            {item.trailing}
          </button>
        )
      })}
    </div>
  )
}

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  idBase: string
  value: string
}

/** The panel of one tab. Render only the active one. */
export function TabPanel({ idBase, value, ...rest }: TabPanelProps) {
  return <div role="tabpanel" id={`${idBase}-panel-${value}`} aria-labelledby={`${idBase}-tab-${value}`} tabIndex={0} {...rest} />
}
