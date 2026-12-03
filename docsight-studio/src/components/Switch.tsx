import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { Icon } from '@/icons/Icon'
import { cx } from '@/lib/cx'

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'children' | 'role'> {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Visible label. Without one, pass aria-label. */
  label?: ReactNode
}

/** M3 switch: an immediate on/off setting. The handle carries a check mark when on, so it is not colour alone. */
export function Switch({ checked, onChange, label, className, disabled, ...rest }: SwitchProps) {
  const control = (
    <button
      type="button"
      role="switch"
      className={cx('ds-switch', label === undefined && className)}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      {...rest}
    >
      <span className="ds-switch__handle">
        <Icon name="check" />
      </span>
    </button>
  )
  if (label === undefined) return control
  return (
    <label className={cx('ds-switch-row', className)}>
      {control}
      <span>{label}</span>
    </label>
  )
}
