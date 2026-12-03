import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'

import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import type { Placement } from '@/lib/position'

import { Tooltip } from './Tooltip'

export type ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: 'md' | 'sm'
  /** Leading icon. */
  icon?: IconName
  /** `error` marks a destructive action. */
  tone?: 'primary' | 'error'
  /** Shows a spinner in place of the icon and blocks activation, keeping the button focusable. */
  loading?: boolean
  ref?: Ref<HTMLButtonElement>
  children: ReactNode
}

/** M3 common button: filled for the one primary action in view, tonal, outlined and text for the rest. */
export function Button({
  variant = 'text',
  size = 'md',
  icon,
  tone = 'primary',
  loading = false,
  className,
  children,
  type = 'button',
  onClick,
  disabled,
  ...rest
}: ButtonProps) {
  const leading: IconName | undefined = loading ? 'progress_activity' : icon
  return (
    <button
      type={type}
      className={cx('ds-btn ds-state', className)}
      data-variant={variant}
      data-size={size}
      data-tone={tone}
      data-has-icon={leading ? 'true' : undefined}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={loading ? (event) => event.preventDefault() : onClick}
      {...rest}
    >
      {leading && <Icon name={leading} spin={loading} />}
      {children}
    </button>
  )
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: IconName
  /** Required: the accessible name, also shown as the tooltip. */
  label: string
  variant?: 'standard' | 'filled' | 'tonal' | 'outlined'
  size?: 'md' | 'sm'
  tone?: 'default' | 'error'
  /** Makes it a toggle: sets aria-pressed and uses the filled glyph when on. */
  selected?: boolean
  /** Tooltip text when it should say more than the name (for example why the button is unavailable). */
  tooltip?: string
  tooltipPlacement?: Placement
  spin?: boolean
  ref?: Ref<HTMLButtonElement>
}

/** An icon-only button. It always has a name: the label is both aria-label and tooltip. */
export function IconButton({
  icon,
  label,
  variant = 'standard',
  size = 'md',
  tone = 'default',
  selected,
  tooltip,
  tooltipPlacement = 'bottom',
  spin = false,
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip content={tooltip ?? label} describe={tooltip !== undefined && tooltip !== label} placement={tooltipPlacement}>
      <button
        type={type}
        className={cx('ds-icon-btn ds-state', className)}
        data-variant={variant}
        data-size={size}
        data-tone={tone === 'error' ? 'error' : undefined}
        aria-label={label}
        aria-pressed={selected}
        {...rest}
      >
        <Icon name={icon} filled={selected === true} spin={spin} />
      </button>
    </Tooltip>
  )
}

export interface FabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: IconName
  /** The accessible name; shown beside the icon when `extended`. */
  label: string
  extended?: boolean
  size?: 'md' | 'sm'
  variant?: 'tonal' | 'primary' | 'surface'
  ref?: Ref<HTMLButtonElement>
}

/** Floating action button: the single most important action of a screen. */
export function Fab({ icon, label, extended = false, size = 'md', variant = 'tonal', className, type = 'button', ...rest }: FabProps) {
  const button = (
    <button
      type={type}
      className={cx('ds-fab ds-state', className)}
      data-extended={extended ? 'true' : undefined}
      data-size={size}
      data-variant={variant}
      aria-label={extended ? undefined : label}
      {...rest}
    >
      <Icon name={icon} />
      {extended && <span>{label}</span>}
    </button>
  )
  return extended ? button : <Tooltip content={label} describe={false} placement="left">{button}</Tooltip>
}
