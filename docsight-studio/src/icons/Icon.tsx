import type { SVGAttributes } from 'react'

import { cx } from '@/lib/cx'

import { symbols, type IconName } from './symbols'

export type { IconName }

export interface IconProps extends Omit<SVGAttributes<SVGSVGElement>, 'name'> {
  name: IconName
  /** Use the filled glyph when the set has one (selected navigation, status marks). */
  filled?: boolean
  /** Pixel size. Defaults to the size set by the surrounding component, else 20. */
  size?: number
  /** Gives the icon an accessible name. Without it the icon is decorative and hidden from assistive tech. */
  label?: string
  /** Rotate continuously: only for the progress glyph. */
  spin?: boolean
}

/** One Material Symbol, compiled to an inline SVG. No icon font, no network. */
export function Icon({ name, filled = false, size, label, spin = false, className, style, ...rest }: IconProps) {
  const [outlined, fill] = symbols[name]
  const d = filled && fill ? fill : outlined
  return (
    <svg
      viewBox="0 -960 960 960"
      className={cx('ds-icon', spin && 'ds-spin', className)}
      style={size ? { width: size, height: size, ...style } : style}
      focusable="false"
      data-icon={name}
      {...(spin ? { 'data-essential-motion': '' } : {})}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      {...rest}
    >
      <path d={d} />
    </svg>
  )
}
