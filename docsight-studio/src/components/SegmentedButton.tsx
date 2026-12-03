import { useRef, type KeyboardEvent } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'

import { Tooltip } from './Tooltip'

export interface Segment<V extends string = string> {
  value: V
  label: string
  icon?: IconName
  /** Show the icon alone; the label stays as the accessible name and tooltip. */
  iconOnly?: boolean
  disabled?: boolean
}

export interface SegmentedButtonProps<V extends string = string> {
  /** Names the group. */
  label: string
  options: ReadonlyArray<Segment<V>>
  value: V
  onChange: (value: V) => void
  size?: 'md' | 'sm'
  className?: string
}

/** Single-choice segmented button: a radio group. Arrow keys move and select; Tab enters and leaves once. */
export function SegmentedButton<V extends string = string>({
  label,
  options,
  value,
  onChange,
  size = 'md',
  className,
}: SegmentedButtonProps<V>) {
  const groupRef = useRef<HTMLDivElement>(null)

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    const current = options.findIndex((option) => option.value === value)
    let next = current
    if (event.key in keys) {
      const delta = keys[event.key]!
      for (let step = 1; step <= options.length; step += 1) {
        const index = (current + delta * step + options.length * step) % options.length
        if (!options[index]!.disabled) {
          next = index
          break
        }
      }
    } else if (event.key === 'Home') next = options.findIndex((option) => !option.disabled)
    else if (event.key === 'End') next = options.findLastIndex((option) => !option.disabled)
    else return
    event.preventDefault()
    const option = options[next]
    if (!option || next === current) return
    onChange(option.value)
    groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <div ref={groupRef} role="radiogroup" aria-label={label} className={cx('ds-segmented', className)} data-size={size} onKeyDown={move}>
      {options.map((option) => {
        const checked = option.value === value
        const button = (
          <button
            key={option.value}
            type="button"
            role="radio"
            className="ds-segmented__item ds-state"
            aria-checked={checked}
            aria-label={option.iconOnly ? option.label : undefined}
            tabIndex={checked ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
          >
            {option.icon && <Icon name={option.icon} filled={checked} />}
            {!option.iconOnly && option.label}
          </button>
        )
        return option.iconOnly ? (
          <Tooltip key={option.value} content={option.label} describe={false}>
            {button}
          </Tooltip>
        ) : (
          button
        )
      })}
    </div>
  )
}
