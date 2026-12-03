import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'

import { useT } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'

interface ChipBase extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon?: IconName
  children: ReactNode
  ref?: Ref<HTMLButtonElement>
}

export interface AssistChipProps extends ChipBase {
  /** A trailing icon, such as the caret of a chip that opens a menu. */
  trailingIcon?: IconName
}

/** Assist chip: a small, contextual action such as inserting an example request. */
export function AssistChip({ icon, trailingIcon, className, children, type = 'button', ...rest }: AssistChipProps) {
  return (
    <button
      type={type}
      className={cx('ds-chip ds-state', className)}
      data-kind="assist"
      data-leading={icon ? 'true' : undefined}
      data-trailing={trailingIcon ? 'true' : undefined}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      <span className="ds-chip__label">{children}</span>
      {trailingIcon && <Icon name={trailingIcon} />}
    </button>
  )
}

export interface FilterChipProps extends Omit<ChipBase, 'onChange'> {
  selected: boolean
  onSelectedChange: (selected: boolean) => void
}

/** Filter chip: a toggle. The check mark, not only the fill, shows that it is on. */
export function FilterChip({ selected, onSelectedChange, icon, className, children, type = 'button', ...rest }: FilterChipProps) {
  const leading: IconName | undefined = selected ? 'check' : icon
  return (
    <button
      type={type}
      className={cx('ds-chip ds-state', className)}
      data-kind="filter"
      data-leading={leading ? 'true' : undefined}
      aria-pressed={selected}
      onClick={() => onSelectedChange(!selected)}
      {...rest}
    >
      {leading && <Icon name={leading} />}
      <span className="ds-chip__label">{children}</span>
    </button>
  )
}

export interface InputChipProps {
  icon?: IconName
  children: ReactNode
  /** Shows a remove button named "Remove <label>". */
  onRemove?: () => void
  /** Text used in the remove button's name; defaults to the chip's text when that is a string. */
  removeLabel?: string
  className?: string
  title?: string
}

/** Input chip: one piece of entered information, such as an attached file. */
export function InputChip({ icon, children, onRemove, removeLabel, className, title }: InputChipProps) {
  const t = useT()
  const name = removeLabel ?? (typeof children === 'string' ? children : '')
  return (
    <span
      className={cx('ds-chip', className)}
      data-kind="input"
      data-leading={icon ? 'true' : undefined}
      data-trailing={onRemove ? 'true' : undefined}
      title={title}
    >
      {icon && <Icon name={icon} />}
      <span className="ds-chip__label">{children}</span>
      {onRemove && (
        <button type="button" className="ds-chip__remove ds-state" aria-label={t('common.removeItem', { name })} onClick={onRemove}>
          <Icon name="close" />
        </button>
      )}
    </span>
  )
}
