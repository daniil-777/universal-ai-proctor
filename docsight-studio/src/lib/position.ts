/** Placement of a floating surface (menu, list box, tooltip) next to its anchor. Pure, so it is unit-tested. */

export type Placement = 'bottom-start' | 'bottom-end' | 'bottom' | 'top-start' | 'top-end' | 'top' | 'right' | 'left'

export interface Box {
  top: number
  left: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export interface Position {
  top: number
  left: number
  placement: Placement
}

const MARGIN = 8

function place(anchor: Box, floating: Size, placement: Placement, gap: number): { top: number; left: number } {
  const centreX = anchor.left + anchor.width / 2 - floating.width / 2
  const centreY = anchor.top + anchor.height / 2 - floating.height / 2
  const above = anchor.top - floating.height - gap
  const below = anchor.top + anchor.height + gap
  switch (placement) {
    case 'bottom-start':
      return { top: below, left: anchor.left }
    case 'bottom-end':
      return { top: below, left: anchor.left + anchor.width - floating.width }
    case 'bottom':
      return { top: below, left: centreX }
    case 'top-start':
      return { top: above, left: anchor.left }
    case 'top-end':
      return { top: above, left: anchor.left + anchor.width - floating.width }
    case 'top':
      return { top: above, left: centreX }
    case 'right':
      return { top: centreY, left: anchor.left + anchor.width + gap }
    case 'left':
      return { top: centreY, left: anchor.left - floating.width - gap }
  }
}

const opposite: Record<Placement, Placement> = {
  'bottom-start': 'top-start',
  'bottom-end': 'top-end',
  bottom: 'top',
  'top-start': 'bottom-start',
  'top-end': 'bottom-end',
  top: 'bottom',
  right: 'left',
  left: 'right',
}

function overflows(position: { top: number; left: number }, floating: Size, viewport: Size): boolean {
  return (
    position.top < MARGIN ||
    position.left < MARGIN ||
    position.top + floating.height > viewport.height - MARGIN ||
    position.left + floating.width > viewport.width - MARGIN
  )
}

/**
 * Places `floating` beside `anchor`. If it would leave the viewport it flips to the opposite side when that
 * side fits, and is finally clamped so it always stays on screen.
 */
export function computePosition(
  anchor: Box,
  floating: Size,
  viewport: Size,
  placement: Placement = 'bottom-start',
  gap = 4,
): Position {
  let chosen = placement
  let position = place(anchor, floating, chosen, gap)
  if (overflows(position, floating, viewport)) {
    const flipped = place(anchor, floating, opposite[placement], gap)
    const vertical = placement.startsWith('top') || placement.startsWith('bottom')
    const fits = vertical
      ? flipped.top >= MARGIN && flipped.top + floating.height <= viewport.height - MARGIN
      : flipped.left >= MARGIN && flipped.left + floating.width <= viewport.width - MARGIN
    const original = vertical
      ? position.top >= MARGIN && position.top + floating.height <= viewport.height - MARGIN
      : position.left >= MARGIN && position.left + floating.width <= viewport.width - MARGIN
    if (fits && !original) {
      chosen = opposite[placement]
      position = flipped
    }
  }
  const maxLeft = Math.max(MARGIN, viewport.width - floating.width - MARGIN)
  const maxTop = Math.max(MARGIN, viewport.height - floating.height - MARGIN)
  return {
    top: Math.round(Math.min(Math.max(position.top, MARGIN), maxTop)),
    left: Math.round(Math.min(Math.max(position.left, MARGIN), maxLeft)),
    placement: chosen,
  }
}
