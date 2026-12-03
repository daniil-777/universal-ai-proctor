import type { Size } from './geometry'

/** CSS pixels per PDF point: 96 px per inch over 72 pt per inch. At zoom 100% a page has its physical size. */
export const PX_PER_PT = 96 / 72

const A4: Size = { width: 595.28 * PX_PER_PT, height: 841.89 * PX_PER_PT }

/**
 * The size of a page at zoom 100%, from its size in points (model/document.py Page).
 * Boxes are normalised, so only the aspect ratio matters for overlays; this fixes what "100%" means.
 * Falls back to A4 while the page is still loading.
 */
export function naturalPageSize(page: { width_pt: number; height_pt: number } | null | undefined): Size {
  if (!page || !(page.width_pt > 0) || !(page.height_pt > 0)) return A4
  return { width: page.width_pt * PX_PER_PT, height: page.height_pt * PX_PER_PT }
}
