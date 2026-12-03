import type { ButtonHTMLAttributes, HTMLAttributes, Ref } from 'react'

import { cx } from '@/lib/cx'

type Variant = 'outlined' | 'filled' | 'elevated'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: Variant
  ref?: Ref<HTMLDivElement>
}

/** A container for one subject. Outlined by default: quiet on a white content sheet. */
export function Card({ variant = 'outlined', className, ...rest }: CardProps) {
  return <div className={cx('ds-card', className)} data-variant={variant} {...rest} />
}

export interface CardButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  /** Marks the card as the chosen one of a set (pair with role="radio" and aria-checked). */
  selected?: boolean
  ref?: Ref<HTMLButtonElement>
}

/** A whole card that acts as one control, with a state layer and a focus ring. */
export function CardButton({ variant = 'outlined', selected, className, type = 'button', ...rest }: CardButtonProps) {
  return (
    <button
      type={type}
      className={cx('ds-card ds-state', className)}
      data-variant={variant}
      data-selected={selected ? 'true' : undefined}
      {...rest}
    />
  )
}
