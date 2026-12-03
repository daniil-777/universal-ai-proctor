/**
 * Box maths for the page viewer. The one place where page-normalised boxes meet pixels.
 *
 * A BBox is what the service stores (spec/02): floats in [0, 1], origin top-left, x to the right, y down,
 * relative to the page's working image. Everything here is pure, so it is tested at several zoom levels,
 * device-pixel ratios and scroll positions, including round trips.
 *
 * Vocabulary:
 *   page size   the page image as displayed, in CSS pixels (natural size times zoom)
 *   page point  a point in CSS pixels measured from the top-left corner of the displayed page
 *   client      viewport coordinates, as in PointerEvent.clientX / clientY
 */

export interface BBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

/** A valid box: corners ordered and inside the page. */
export function normaliseBBox(box: BBox): BBox {
  const x0 = clamp01(Math.min(box.x0, box.x1))
  const x1 = clamp01(Math.max(box.x0, box.x1))
  const y0 = clamp01(Math.min(box.y0, box.y1))
  const y1 = clamp01(Math.max(box.y0, box.y1))
  return { x0, y0, x1, y1 }
}

/** Normalised box to a rectangle in page pixels at the displayed size. Exact: no rounding. */
export function bboxToRect(box: BBox, page: Size): Rect {
  return {
    x: box.x0 * page.width,
    y: box.y0 * page.height,
    width: (box.x1 - box.x0) * page.width,
    height: (box.y1 - box.y0) * page.height,
  }
}

/** The inverse of bboxToRect. The result is clamped to the page and its corners are ordered. */
export function rectToBBox(rect: Rect, page: Size): BBox {
  if (page.width <= 0 || page.height <= 0) return { x0: 0, y0: 0, x1: 0, y1: 0 }
  return normaliseBBox({
    x0: rect.x / page.width,
    y0: rect.y / page.height,
    x1: (rect.x + rect.width) / page.width,
    y1: (rect.y + rect.height) / page.height,
  })
}

/** The displayed size of a page: its natural size times the zoom factor. */
export function pageSizeAt(natural: Size, zoom: number): Size {
  return { width: natural.width * zoom, height: natural.height * zoom }
}

/**
 * Aligns a rectangle to the device-pixel grid, so a 1 px stroke stays sharp at any zoom and on any screen.
 * Edges are rounded independently, which keeps neighbouring boxes flush. Never collapses below one device pixel.
 */
export function snapRect(rect: Rect, devicePixelRatio = 1): Rect {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1
  const left = Math.round(rect.x * ratio)
  const top = Math.round(rect.y * ratio)
  const right = Math.max(left + 1, Math.round((rect.x + rect.width) * ratio))
  const bottom = Math.max(top + 1, Math.round((rect.y + rect.height) * ratio))
  return { x: left / ratio, y: top / ratio, width: (right - left) / ratio, height: (bottom - top) / ratio }
}

/** Normalised box to whole device pixels, for canvas work: [left, top, right, bottom]. */
export function bboxToDevicePixels(box: BBox, page: Size, devicePixelRatio = 1): [number, number, number, number] {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1
  return [
    Math.round(box.x0 * page.width * ratio),
    Math.round(box.y0 * page.height * ratio),
    Math.round(box.x1 * page.width * ratio),
    Math.round(box.y1 * page.height * ratio),
  ]
}

/**
 * A client position to a page point.
 * `pageOrigin` is where the page's top-left corner sits inside the scrolled content of the container,
 * `containerOrigin` is the container's top-left corner in client coordinates, `scroll` its scroll offsets.
 */
export function clientToPagePoint(client: Point, containerOrigin: Point, scroll: Point, pageOrigin: Point): Point {
  return {
    x: client.x - containerOrigin.x + scroll.x - pageOrigin.x,
    y: client.y - containerOrigin.y + scroll.y - pageOrigin.y,
  }
}

/** The inverse of clientToPagePoint. */
export function pagePointToClient(point: Point, containerOrigin: Point, scroll: Point, pageOrigin: Point): Point {
  return {
    x: point.x + pageOrigin.x - scroll.x + containerOrigin.x,
    y: point.y + pageOrigin.y - scroll.y + containerOrigin.y,
  }
}

/** A page point to normalised page coordinates. Not clamped: a point off the page stays off the page. */
export function pagePointToNormalised(point: Point, page: Size): Point {
  return { x: point.x / page.width, y: point.y / page.height }
}

export function normalisedToPagePoint(point: Point, page: Size): Point {
  return { x: point.x * page.width, y: point.y * page.height }
}

export function bboxArea(box: BBox): number {
  return Math.max(0, box.x1 - box.x0) * Math.max(0, box.y1 - box.y0)
}

export function bboxCentre(box: BBox): Point {
  return { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }
}

export function bboxContains(box: BBox, point: Point): boolean {
  return point.x >= box.x0 && point.x <= box.x1 && point.y >= box.y0 && point.y <= box.y1
}

/** Intersection over union, as in docsight.model.core.BBox.iou. */
export function bboxIou(a: BBox, b: BBox): number {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
  const intersection = ix * iy
  const union = bboxArea(a) + bboxArea(b) - intersection
  return union > 0 ? intersection / union : 0
}

/**
 * Which box is under a normalised point? The smallest one that contains it, so a word inside a table inside
 * a region selects the word. `slop` widens every box a little (in normalised units) to make thin boxes easy to hit.
 */
export function hitTest<T extends { bbox: BBox }>(point: Point, items: readonly T[], slop = 0): T | null {
  let best: T | null = null
  let bestArea = Number.POSITIVE_INFINITY
  for (const item of items) {
    const { bbox } = item
    const inside =
      point.x >= bbox.x0 - slop && point.x <= bbox.x1 + slop && point.y >= bbox.y0 - slop && point.y <= bbox.y1 + slop
    if (!inside) continue
    const area = bboxArea(bbox)
    if (area < bestArea) {
      best = item
      bestArea = area
    }
  }
  return best
}

/**
 * The box drawn by dragging from one page point to another, in any direction. Clamped to the page.
 * Returns null when the drag is smaller than `minPixels` in either direction: that was a click, not a box.
 */
export function bboxFromDrag(from: Point, to: Point, page: Size, minPixels = 4): BBox | null {
  if (Math.abs(to.x - from.x) < minPixels || Math.abs(to.y - from.y) < minPixels) return null
  const box = rectToBBox(
    { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) },
    page,
  )
  return bboxArea(box) > 0 ? box : null
}

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 8

export function clampZoom(zoom: number, min = MIN_ZOOM, max = MAX_ZOOM): number {
  if (!Number.isFinite(zoom)) return 1
  return Math.min(max, Math.max(min, zoom))
}

/** The zoom at which the page fills the container's width, or fits inside it entirely. */
export function fitZoom(natural: Size, container: Size, mode: 'width' | 'page', padding = 0): number {
  const width = Math.max(1, container.width - padding * 2)
  const height = Math.max(1, container.height - padding * 2)
  if (natural.width <= 0 || natural.height <= 0) return 1
  const byWidth = width / natural.width
  return clampZoom(mode === 'width' ? byWidth : Math.min(byWidth, height / natural.height))
}

/** The next step when zooming in or out with the buttons or the keyboard: a fixed ladder of round values. */
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8] as const

export function stepZoom(zoom: number, direction: 1 | -1): number {
  const epsilon = 1e-6
  if (direction === 1) return ZOOM_STEPS.find((step) => step > zoom + epsilon) ?? MAX_ZOOM
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - epsilon) ?? MIN_ZOOM
}

/**
 * Where the page's top-left corner sits inside the scrollable content: centred while the page is smaller than
 * the container, otherwise at the padding.
 */
export function pageOriginIn(container: Size, page: Size, padding = 0): Point {
  return {
    x: Math.max(padding, (container.width - page.width) / 2),
    y: Math.max(padding, (container.height - page.height) / 2),
  }
}

/**
 * The scroll offsets that keep the page point under `focal` (a position inside the container, such as the
 * mouse pointer) fixed while the zoom changes: what makes ctrl/cmd-wheel zoom feel anchored.
 */
export function zoomAround(
  focal: Point,
  scroll: Point,
  zoom: number,
  nextZoom: number,
  pageOrigin: Point,
  nextPageOrigin: Point,
): Point {
  const pageX = (focal.x + scroll.x - pageOrigin.x) / zoom
  const pageY = (focal.y + scroll.y - pageOrigin.y) / zoom
  return {
    x: Math.max(0, pageX * nextZoom + nextPageOrigin.x - focal.x),
    y: Math.max(0, pageY * nextZoom + nextPageOrigin.y - focal.y),
  }
}

/**
 * The scroll offsets that bring a box into view with a margin. Returns the current offsets when it is
 * already visible; centres it on an axis when it has to move on that axis.
 */
export function scrollToReveal(box: BBox, page: Size, pageOrigin: Point, container: Size, scroll: Point, margin = 24): Point {
  const rect = bboxToRect(box, page)
  const left = rect.x + pageOrigin.x
  const top = rect.y + pageOrigin.y
  const visibleX = left >= scroll.x + margin && left + rect.width <= scroll.x + container.width - margin
  const visibleY = top >= scroll.y + margin && top + rect.height <= scroll.y + container.height - margin
  return {
    x: visibleX ? scroll.x : Math.max(0, left + rect.width / 2 - container.width / 2),
    y: visibleY ? scroll.y : Math.max(0, top + rect.height / 2 - container.height / 2),
  }
}

/**
 * The image width to ask the service for: the displayed width in device pixels, rounded up to a bucket so
 * that small zoom changes reuse the cached image, and capped so a browser never receives a giant bitmap.
 */
export function requestWidth(displayWidth: number, devicePixelRatio = 1, bucket = 256, max = 4096): number {
  const wanted = Math.max(1, displayWidth * Math.max(1, devicePixelRatio))
  return Math.min(max, Math.ceil(wanted / bucket) * bucket)
}

/**
 * The zoom at which a box is comfortable to read: it fills about three quarters of the container's width, but
 * never more than `max` (text would blur) and never less than fit-width (there is no reason to shrink the page).
 */
export function zoomToBox(box: BBox, natural: Size, container: Size, padding = 0, max = 1.5): number {
  const boxWidth = Math.max(1e-6, (box.x1 - box.x0) * natural.width)
  const boxHeight = Math.max(1e-6, (box.y1 - box.y0) * natural.height)
  const wanted = Math.min((container.width * 0.75) / boxWidth, (container.height * 0.5) / boxHeight)
  const floor = fitZoom(natural, container, 'width', padding)
  return clampZoom(Math.max(floor, Math.min(max, wanted)))
}

/** The scroll offsets that put the centre of a box in the centre of the container. */
export function scrollToCentre(box: BBox, page: Size, pageOrigin: Point, container: Size): Point {
  const centre = bboxCentre(box)
  return {
    x: Math.max(0, centre.x * page.width + pageOrigin.x - container.width / 2),
    y: Math.max(0, centre.y * page.height + pageOrigin.y - container.height / 2),
  }
}
