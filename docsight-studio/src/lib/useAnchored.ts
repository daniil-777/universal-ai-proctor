import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

import { computePosition, type Placement } from './position'

interface Options {
  open: boolean
  placement?: Placement
  gap?: number
  /** Make the floating surface at least as wide as its anchor (select menus). */
  matchWidth?: boolean
}

/**
 * Fixed-position style for a floating surface, kept next to its anchor while open: recomputed on scroll
 * and resize. Returns `visibility: hidden` until the first measurement so nothing flashes at 0,0.
 */
export function useAnchored(
  anchorRef: RefObject<Element | null>,
  floatingRef: RefObject<HTMLElement | null>,
  { open, placement = 'bottom-start', gap = 4, matchWidth = false }: Options,
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ top: 0, left: 0, visibility: 'hidden' })

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const anchor = anchorRef.current
      const floating = floatingRef.current
      if (!anchor || !floating) return
      const rect = anchor.getBoundingClientRect()
      const minWidth = matchWidth ? rect.width : undefined
      const width = Math.max(floating.offsetWidth, minWidth ?? 0)
      const position = computePosition(
        rect,
        { width, height: floating.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        placement,
        gap,
      )
      setStyle({ top: position.top, left: position.left, minWidth, visibility: 'visible' })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, placement, gap, matchWidth, anchorRef, floatingRef])

  return open ? style : { top: 0, left: 0, visibility: 'hidden' }
}
