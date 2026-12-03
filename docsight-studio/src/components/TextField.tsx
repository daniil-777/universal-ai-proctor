import type { InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { useDomId } from '@/lib/ids'

interface FieldCommon {
  /** Always required. In the compact size it becomes the accessible name instead of a floating label. */
  label: string
  /** Help shown under the field. */
  supportingText?: ReactNode
  /** An error message. Marks the field invalid and replaces the supporting text. */
  error?: string
  /** `md` is the comfortable 56 px form field; `sm` is a 40 px field for toolbars and filters. */
  size?: 'md' | 'sm'
  /** Monospace value: ids, hashes, paths. */
  mono?: boolean
}

function FieldShell({
  id,
  label,
  supportingText,
  error,
  size,
  mono,
  disabled,
  leadingIcon,
  trailing,
  className,
  children,
}: FieldCommon & {
  id: string
  disabled?: boolean
  leadingIcon?: IconName
  trailing?: ReactNode
  className?: string
  children: ReactNode
}) {
  const compact = size === 'sm'
  return (
    <div
      className={cx('ds-field', className)}
      data-size={size}
      data-mono={mono ? 'true' : undefined}
      data-invalid={error ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
    >
      <div
        className="ds-field__box"
        data-leading={leadingIcon ? 'true' : undefined}
        data-nolabel={compact ? 'true' : undefined}
        // A press on the padding or the outline focuses the control, as with a native field.
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return
          event.preventDefault()
          document.getElementById(id)?.focus()
        }}
      >
        {leadingIcon && <Icon name={leadingIcon} />}
        {children}
        {!compact && (
          <label className="ds-field__label" htmlFor={id}>
            {label}
          </label>
        )}
        {trailing}
        <fieldset className="ds-field__outline" aria-hidden="true">
          <legend>
            <span>{label}</span>
          </legend>
        </fieldset>
      </div>
      {(error || supportingText) && (
        <div className="ds-field__support" id={`${id}-support`}>
          {error && <Icon name="error" filled />}
          <span>{error ?? supportingText}</span>
        </div>
      )}
    </div>
  )
}

export interface TextFieldProps extends FieldCommon, Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  leadingIcon?: IconName
  /** Trailing content inside the box: an icon button or a keyboard hint. */
  trailing?: ReactNode
  ref?: Ref<HTMLInputElement>
}

/** Outlined M3 text field with a floating label, supporting text and an error state. */
export function TextField({
  label,
  supportingText,
  error,
  size = 'md',
  mono,
  leadingIcon,
  trailing,
  className,
  id,
  placeholder,
  disabled,
  ...rest
}: TextFieldProps) {
  const autoId = useDomId('field')
  const fieldId = id ?? autoId
  const described = error || supportingText ? `${fieldId}-support` : undefined
  return (
    <FieldShell
      id={fieldId}
      label={label}
      supportingText={supportingText}
      error={error}
      size={size}
      mono={mono}
      disabled={disabled}
      leadingIcon={leadingIcon}
      trailing={trailing}
      className={className}
    >
      <input
        id={fieldId}
        className="ds-field__input"
        // A blank placeholder lets CSS tell an empty field from a filled one (:placeholder-shown).
        placeholder={placeholder ?? ' '}
        disabled={disabled}
        aria-label={size === 'sm' ? label : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...rest}
      />
    </FieldShell>
  )
}

export interface TextAreaProps extends FieldCommon, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'> {
  ref?: Ref<HTMLTextAreaElement>
}

/** Outlined multi-line field. Same label, supporting text and error behaviour as TextField. */
export function TextArea({
  label,
  supportingText,
  error,
  size = 'md',
  mono,
  className,
  id,
  placeholder,
  disabled,
  rows = 3,
  ...rest
}: TextAreaProps) {
  const autoId = useDomId('field')
  const fieldId = id ?? autoId
  const described = error || supportingText ? `${fieldId}-support` : undefined
  return (
    <FieldShell
      id={fieldId}
      label={label}
      supportingText={supportingText}
      error={error}
      size={size}
      mono={mono}
      disabled={disabled}
      className={className}
    >
      <textarea
        id={fieldId}
        className="ds-field__input"
        placeholder={placeholder ?? ' '}
        disabled={disabled}
        rows={rows}
        aria-label={size === 'sm' ? label : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...rest}
      />
    </FieldShell>
  )
}
