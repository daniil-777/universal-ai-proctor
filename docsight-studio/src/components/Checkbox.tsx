import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from 'react'

import { Icon } from '@/icons/Icon'
import { cx } from '@/lib/cx'

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'checked'> {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Neither on nor off: some of a group are selected. */
  indeterminate?: boolean
  /** Visible label. Without one, pass aria-label. */
  label?: ReactNode
  /** 32 px target for table rows; the default 40 px is for forms. */
  dense?: boolean
  invalid?: boolean
}

/** M3 checkbox on a native input, so forms, labels and assistive technology behave as expected. */
export function Checkbox({ checked, onChange, indeterminate = false, label, dense, invalid, className, ...rest }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <label className={cx('ds-checkbox', className)} data-dense={dense ? 'true' : undefined} data-invalid={invalid ? 'true' : undefined}>
      <span className="ds-checkbox__control ds-state">
        <input
          ref={ref}
          type="checkbox"
          checked={checked}
          aria-invalid={invalid || undefined}
          onChange={(event) => onChange(event.target.checked)}
          {...rest}
        />
        <span className="ds-checkbox__box" aria-hidden="true">
          <Icon name={indeterminate ? 'remove' : 'check'} />
        </span>
      </span>
      {label !== undefined && <span className="ds-checkbox__label">{label}</span>}
    </label>
  )
}
