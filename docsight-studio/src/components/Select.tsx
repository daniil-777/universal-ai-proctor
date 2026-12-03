import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { useDomId } from '@/lib/ids'
import { Portal } from '@/lib/Portal'
import { createTypeahead } from '@/lib/typeahead'
import { useAnchored } from '@/lib/useAnchored'

export interface SelectOption<V extends string = string> {
  value: V
  label: string
  icon?: IconName
  /** Shown at the end of the row: a size, a shortcut, a licence. */
  trailing?: ReactNode
  disabled?: boolean
}

export interface SelectProps<V extends string = string> {
  label: string
  options: ReadonlyArray<SelectOption<V>>
  value: V | null
  onChange: (value: V) => void
  placeholder?: string
  supportingText?: ReactNode
  error?: string
  size?: 'md' | 'sm'
  disabled?: boolean
  className?: string
  id?: string
}

/**
 * Outlined select built on the ARIA combobox pattern: focus stays on the trigger, the list box is driven
 * with aria-activedescendant. Arrow keys, Home, End, Enter, Space, Esc and type-ahead all work.
 */
export function Select<V extends string = string>({
  label,
  options,
  value,
  onChange,
  placeholder,
  supportingText,
  error,
  size = 'md',
  disabled = false,
  className,
  id,
}: SelectProps<V>) {
  const autoId = useDomId('select')
  const baseId = id ?? autoId
  const listId = `${baseId}-list`
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const boxRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const typeahead = useMemo(() => createTypeahead(), [])
  const style = useAnchored(boxRef, listRef, { open, matchWidth: true })

  const selectedIndex = options.findIndex((option) => option.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined
  const compact = size === 'sm'
  const floated = open || selected !== undefined || Boolean(placeholder)

  const enabled = (index: number) => {
    const option = options[index]
    return option !== undefined && !option.disabled
  }
  const step = (from: number, delta: 1 | -1) => {
    for (let index = from + delta; index >= 0 && index < options.length; index += delta) {
      if (enabled(index)) return index
    }
    return from
  }
  const edge = (delta: 1 | -1) => step(delta === 1 ? -1 : options.length, delta)

  const openList = (at?: number) => {
    setOpen(true)
    setActive(at ?? (selectedIndex >= 0 ? selectedIndex : edge(1)))
  }
  const close = () => {
    setOpen(false)
    setActive(-1)
  }
  const commit = (index: number) => {
    const option = options[index]
    if (!option || option.disabled) return
    onChange(option.value)
    close()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        if (open) setActive((index) => step(index, 1))
        else openList()
        break
      case 'ArrowUp':
        event.preventDefault()
        if (open) setActive((index) => step(index, -1))
        else openList()
        break
      case 'Home':
        if (open) {
          event.preventDefault()
          setActive(edge(1))
        }
        break
      case 'End':
        if (open) {
          event.preventDefault()
          setActive(edge(-1))
        }
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (open) commit(active)
        else openList()
        break
      case 'Escape':
        if (open) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
        break
      case 'Tab':
        close()
        break
      default: {
        const found = typeahead(
          event.key,
          options.map((option) => option.label),
          open ? active : selectedIndex,
        )
        if (found >= 0 && enabled(found)) {
          if (open) setActive(found)
          else commit(found)
        }
      }
    }
  }

  return (
    <div
      className={cx('ds-field', className)}
      data-size={size}
      data-invalid={error ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
    >
      <div
        ref={boxRef}
        className="ds-field__box"
        data-float={floated ? 'true' : undefined}
        data-open={open ? 'true' : undefined}
        data-nolabel={compact ? 'true' : undefined}
      >
        {selected?.icon && <Icon name={selected.icon} />}
        <button
          type="button"
          id={baseId}
          className="ds-select__trigger"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={compact ? label : undefined}
          aria-labelledby={compact ? undefined : `${baseId}-label ${baseId}-value`}
          aria-activedescendant={open && active >= 0 ? `${baseId}-option-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || supportingText ? `${baseId}-support` : undefined}
          disabled={disabled}
          onClick={() => (open ? close() : openList())}
          onKeyDown={onKeyDown}
          onBlur={close}
        >
          <span className="ds-select__value" id={`${baseId}-value`}>
            {selected ? selected.label : (placeholder ?? '')}
          </span>
        </button>
        {!compact && (
          <span className="ds-field__label" id={`${baseId}-label`}>
            {label}
          </span>
        )}
        <Icon name="arrow_drop_down" className="ds-select__caret" />
        <fieldset className="ds-field__outline" aria-hidden="true">
          <legend>
            <span>{label}</span>
          </legend>
        </fieldset>
      </div>
      {(error || supportingText) && (
        <div className="ds-field__support" id={`${baseId}-support`}>
          {error && <Icon name="error" filled />}
          <span>{error ?? supportingText}</span>
        </div>
      )}
      {open && (
        <Portal>
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={label}
            className="ds-menu"
            style={style}
            // Keep focus on the trigger: a press inside the list must not blur it.
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.map((option, index) => (
              <li
                key={option.value}
                id={`${baseId}-option-${index}`}
                role="option"
                className="ds-menu__item ds-state"
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                data-active={index === active ? 'true' : undefined}
                onPointerMove={() => {
                  if (!option.disabled && index !== active) setActive(index)
                }}
                onClick={() => commit(index)}
              >
                {option.icon && <Icon name={option.icon} />}
                <span className="ds-menu__label">{option.label}</span>
                {option.trailing && <span className="ds-menu__trailing">{option.trailing}</span>}
              </li>
            ))}
          </ul>
        </Portal>
      )}
    </div>
  )
}
