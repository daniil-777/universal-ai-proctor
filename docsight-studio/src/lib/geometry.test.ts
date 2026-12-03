import { describe, expect, it } from 'vitest'

import {
  bboxArea,
  bboxCentre,
  bboxContains,
  bboxFromDrag,
  bboxIou,
  bboxToDevicePixels,
  bboxToRect,
  clampZoom,
  clientToPagePoint,
  fitZoom,
  hitTest,
  MAX_ZOOM,
  MIN_ZOOM,
  normaliseBBox,
  normalisedToPagePoint,
  pageOriginIn,
  pagePointToClient,
  pagePointToNormalised,
  pageSizeAt,
  rectToBBox,
  requestWidth,
  scrollToReveal,
  snapRect,
  stepZoom,
  zoomAround,
  type BBox,
} from './geometry'

/** An A4 page rendered at 150 dpi. */
const natural = { width: 1240, height: 1754 }
const box: BBox = { x0: 0.25, y0: 0.1, x1: 0.75, y1: 0.2 }
const zooms = [0.5, 1, 2, 0.33, 3.7]
const ratios = [1, 1.25, 1.5, 2, 3]

const boxes: BBox[] = [
  box,
  { x0: 0, y0: 0, x1: 1, y1: 1 },
  { x0: 0.123456, y0: 0.654321, x1: 0.2, y1: 0.7 },
  { x0: 0.999, y0: 0.999, x1: 1, y1: 1 },
  { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5 },
]

function expectBoxClose(actual: BBox, expected: BBox, digits = 12) {
  expect(actual.x0).toBeCloseTo(expected.x0, digits)
  expect(actual.y0).toBeCloseTo(expected.y0, digits)
  expect(actual.x1).toBeCloseTo(expected.x1, digits)
  expect(actual.y1).toBeCloseTo(expected.y1, digits)
}

describe('bboxToRect', () => {
  it('maps a box to pixels at zoom 0.5, 1 and 2', () => {
    expect(bboxToRect(box, pageSizeAt(natural, 0.5))).toEqual({ x: 155, y: 87.7, width: 310, height: 87.7 })
    expect(bboxToRect(box, pageSizeAt(natural, 1))).toEqual({ x: 310, y: 175.4, width: 620, height: 175.4 })
    expect(bboxToRect(box, pageSizeAt(natural, 2))).toEqual({ x: 620, y: 350.8, width: 1240, height: 350.8 })
  })

  it('scales linearly with zoom', () => {
    const base = bboxToRect(box, natural)
    for (const zoom of zooms) {
      const rect = bboxToRect(box, pageSizeAt(natural, zoom))
      expect(rect.x).toBeCloseTo(base.x * zoom, 9)
      expect(rect.y).toBeCloseTo(base.y * zoom, 9)
      expect(rect.width).toBeCloseTo(base.width * zoom, 9)
      expect(rect.height).toBeCloseTo(base.height * zoom, 9)
    }
  })

  it('maps the full-page box to the whole page', () => {
    expect(bboxToRect({ x0: 0, y0: 0, x1: 1, y1: 1 }, natural)).toEqual({ x: 0, y: 0, ...natural })
  })
})

describe('round trips', () => {
  it('box → rect → box is the identity at every zoom', () => {
    for (const zoom of zooms) {
      const page = pageSizeAt(natural, zoom)
      for (const item of boxes) expectBoxClose(rectToBBox(bboxToRect(item, page), page), item)
    }
  })

  it('rect → box → rect is the identity for rectangles on the page', () => {
    const page = pageSizeAt(natural, 1.5)
    const rect = { x: 12.5, y: 300.25, width: 640, height: 48 }
    const back = bboxToRect(rectToBBox(rect, page), page)
    expect(back.x).toBeCloseTo(rect.x, 9)
    expect(back.y).toBeCloseTo(rect.y, 9)
    expect(back.width).toBeCloseTo(rect.width, 9)
    expect(back.height).toBeCloseTo(rect.height, 9)
  })

  it('page point → normalised → page point is the identity', () => {
    const page = pageSizeAt(natural, 0.75)
    const point = { x: 123.4, y: 987.6 }
    const back = normalisedToPagePoint(pagePointToNormalised(point, page), page)
    expect(back.x).toBeCloseTo(point.x, 9)
    expect(back.y).toBeCloseTo(point.y, 9)
  })

  it('client → page → client is the identity in a scrolled container', () => {
    const container = { x: 264, y: 112 }
    const pageOrigin = { x: 24, y: 24 }
    for (const scroll of [
      { x: 0, y: 0 },
      { x: 180, y: 940 },
      { x: 33.5, y: 12.25 },
    ]) {
      const client = { x: 700, y: 500 }
      const page = clientToPagePoint(client, container, scroll, pageOrigin)
      expect(pagePointToClient(page, container, scroll, pageOrigin)).toEqual(client)
    }
  })

  it('a box drawn on screen at one zoom lands on the same pixels after converting at another zoom', () => {
    // Draw at zoom 2, store normalised, redraw at zoom 0.5: the rectangle is exactly a quarter of the size.
    const drawnAt = pageSizeAt(natural, 2)
    const drawn = bboxFromDrag({ x: 400, y: 600 }, { x: 900, y: 700 }, drawnAt)
    expect(drawn).not.toBeNull()
    const redrawn = bboxToRect(drawn!, pageSizeAt(natural, 0.5))
    expect(redrawn.x).toBeCloseTo(100, 9)
    expect(redrawn.y).toBeCloseTo(150, 9)
    expect(redrawn.width).toBeCloseTo(125, 9)
    expect(redrawn.height).toBeCloseTo(25, 9)
  })
})

describe('rectToBBox', () => {
  it('clamps rectangles that leave the page', () => {
    expect(rectToBBox({ x: -50, y: -10, width: 200, height: 100 }, { width: 1000, height: 1000 })).toEqual({
      x0: 0,
      y0: 0,
      x1: 0.15,
      y1: 0.09,
    })
    expect(rectToBBox({ x: 900, y: 950, width: 400, height: 400 }, { width: 1000, height: 1000 })).toEqual({
      x0: 0.9,
      y0: 0.95,
      x1: 1,
      y1: 1,
    })
  })

  it('orders corners for rectangles with negative extent', () => {
    expect(rectToBBox({ x: 500, y: 500, width: -100, height: -200 }, { width: 1000, height: 1000 })).toEqual({
      x0: 0.4,
      y0: 0.3,
      x1: 0.5,
      y1: 0.5,
    })
  })

  it('returns an empty box for a page without size', () => {
    expect(rectToBBox({ x: 1, y: 1, width: 1, height: 1 }, { width: 0, height: 0 })).toEqual({ x0: 0, y0: 0, x1: 0, y1: 0 })
  })
})

describe('normaliseBBox', () => {
  it('orders and clamps', () => {
    expect(normaliseBBox({ x0: 0.8, y0: 1.4, x1: -0.2, y1: 0.3 })).toEqual({ x0: 0, y0: 0.3, x1: 0.8, y1: 1 })
  })
})

describe('device pixels', () => {
  it('converts to whole device pixels at each ratio', () => {
    const page = pageSizeAt(natural, 1)
    expect(bboxToDevicePixels(box, page, 1)).toEqual([310, 175, 930, 351])
    expect(bboxToDevicePixels(box, page, 2)).toEqual([620, 351, 1860, 702])
    expect(bboxToDevicePixels(box, page, 1.5)).toEqual([465, 263, 1395, 526])
  })

  it('snapRect puts every edge on the device-pixel grid', () => {
    for (const ratio of ratios) {
      for (const zoom of zooms) {
        const snapped = snapRect(bboxToRect(box, pageSizeAt(natural, zoom)), ratio)
        for (const edge of [snapped.x, snapped.y, snapped.x + snapped.width, snapped.y + snapped.height]) {
          expect(edge * ratio).toBeCloseTo(Math.round(edge * ratio), 9)
        }
      }
    }
  })

  it('snapRect moves an edge by at most half a device pixel', () => {
    for (const ratio of ratios) {
      const rect = bboxToRect(boxes[2]!, pageSizeAt(natural, 1.37))
      const snapped = snapRect(rect, ratio)
      const half = 0.5 / ratio + 1e-9
      expect(Math.abs(snapped.x - rect.x)).toBeLessThanOrEqual(half)
      expect(Math.abs(snapped.y - rect.y)).toBeLessThanOrEqual(half)
      expect(Math.abs(snapped.x + snapped.width - (rect.x + rect.width))).toBeLessThanOrEqual(half)
    }
  })

  it('snapRect keeps adjacent boxes flush and never collapses a box', () => {
    const page = pageSizeAt(natural, 0.33)
    const left = snapRect(bboxToRect({ x0: 0.1, y0: 0.1, x1: 0.4321, y1: 0.2 }, page), 2)
    const right = snapRect(bboxToRect({ x0: 0.4321, y0: 0.1, x1: 0.9, y1: 0.2 }, page), 2)
    expect(left.x + left.width).toBeCloseTo(right.x, 9)
    const tiny = snapRect({ x: 10.1, y: 10.1, width: 0.01, height: 0.01 }, 1)
    expect(tiny.width).toBe(1)
    expect(tiny.height).toBe(1)
  })
})

describe('clientToPagePoint', () => {
  it('accounts for the container position, its scroll offsets and the page origin', () => {
    const point = clientToPagePoint({ x: 500, y: 400 }, { x: 264, y: 112 }, { x: 100, y: 800 }, { x: 24, y: 24 })
    expect(point).toEqual({ x: 500 - 264 + 100 - 24, y: 400 - 112 + 800 - 24 })
  })

  it('finds the same normalised point for the same spot on paper at zoom 0.5, 1 and 2', () => {
    const container = { x: 264, y: 112 }
    const target = { x: 0.6, y: 0.35 }
    for (const zoom of [0.5, 1, 2]) {
      const page = pageSizeAt(natural, zoom)
      const origin = pageOriginIn({ width: 900, height: 700 }, page, 24)
      const scroll = { x: zoom * 40, y: zoom * 300 }
      const client = pagePointToClient(normalisedToPagePoint(target, page), container, scroll, origin)
      const back = pagePointToNormalised(clientToPagePoint(client, container, scroll, origin), page)
      expect(back.x).toBeCloseTo(target.x, 12)
      expect(back.y).toBeCloseTo(target.y, 12)
    }
  })
})

describe('hitTest', () => {
  const region = { id: 'region', bbox: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.5 } }
  const table = { id: 'table', bbox: { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.4 } }
  const word = { id: 'word', bbox: { x0: 0.3, y0: 0.25, x1: 0.35, y1: 0.27 } }
  const items = [region, table, word]

  it('picks the innermost box under the point', () => {
    expect(hitTest({ x: 0.32, y: 0.26 }, items)?.id).toBe('word')
    expect(hitTest({ x: 0.5, y: 0.3 }, items)?.id).toBe('table')
    expect(hitTest({ x: 0.15, y: 0.45 }, items)?.id).toBe('region')
  })

  it('returns null outside every box', () => {
    expect(hitTest({ x: 0.95, y: 0.95 }, items)).toBeNull()
    expect(hitTest({ x: 0.5, y: 0.5 }, [])).toBeNull()
  })

  it('includes the edges and honours slop for thin boxes', () => {
    expect(hitTest({ x: 0.3, y: 0.25 }, [word])?.id).toBe('word')
    expect(hitTest({ x: 0.36, y: 0.26 }, [word])).toBeNull()
    expect(hitTest({ x: 0.36, y: 0.26 }, [word], 0.02)?.id).toBe('word')
  })

  it('agrees with the pixel maths: a click in the middle of a drawn box hits it at any zoom', () => {
    for (const zoom of zooms) {
      const page = pageSizeAt(natural, zoom)
      const rect = bboxToRect(word.bbox, page)
      const click = pagePointToNormalised({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, page)
      expect(hitTest(click, items)?.id).toBe('word')
    }
  })
})

describe('bboxFromDrag', () => {
  const page = { width: 1000, height: 2000 }
  const expected = { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.2 }

  it('gives the same box whichever corner the drag starts from', () => {
    const corners = [
      [
        { x: 100, y: 200 },
        { x: 300, y: 400 },
      ],
      [
        { x: 300, y: 400 },
        { x: 100, y: 200 },
      ],
      [
        { x: 300, y: 200 },
        { x: 100, y: 400 },
      ],
      [
        { x: 100, y: 400 },
        { x: 300, y: 200 },
      ],
    ] as const
    for (const [from, to] of corners) expectBoxClose(bboxFromDrag(from, to, page)!, expected)
  })

  it('treats a tiny drag as a click', () => {
    expect(bboxFromDrag({ x: 100, y: 100 }, { x: 102, y: 180 }, page)).toBeNull()
    expect(bboxFromDrag({ x: 100, y: 100 }, { x: 180, y: 101 }, page)).toBeNull()
  })

  it('clamps a drag that leaves the page', () => {
    expect(bboxFromDrag({ x: 900, y: 1900 }, { x: 1400, y: 2600 }, page)).toEqual({ x0: 0.9, y0: 0.95, x1: 1, y1: 1 })
    expect(bboxFromDrag({ x: 1200, y: 2100 }, { x: 1400, y: 2600 }, page)).toBeNull()
  })
})

describe('box helpers', () => {
  it('area, centre and containment', () => {
    expect(bboxArea(box)).toBeCloseTo(0.05, 12)
    expect(bboxCentre(box)).toEqual({ x: 0.5, y: 0.15000000000000002 })
    expect(bboxContains(box, { x: 0.25, y: 0.1 })).toBe(true)
    expect(bboxContains(box, { x: 0.24, y: 0.1 })).toBe(false)
  })

  it('IoU matches the Python model', () => {
    expect(bboxIou(box, box)).toBe(1)
    expect(bboxIou(box, { x0: 0.8, y0: 0.8, x1: 0.9, y1: 0.9 })).toBe(0)
    // Two unit-height boxes that overlap by half their width: intersection 0.5, union 1.5.
    expect(bboxIou({ x0: 0, y0: 0, x1: 0.5, y1: 1 }, { x0: 0.25, y0: 0, x1: 0.75, y1: 1 })).toBeCloseTo(1 / 3, 12)
    expect(bboxIou({ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5 }, { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5 })).toBe(0)
  })
})

describe('zoom', () => {
  it('fits the width or the whole page, with padding', () => {
    const container = { width: 900, height: 700 }
    expect(fitZoom(natural, container, 'width', 24)).toBeCloseTo((900 - 48) / 1240, 12)
    expect(fitZoom(natural, container, 'page', 24)).toBeCloseTo((700 - 48) / 1754, 12)
    // A landscape sheet is limited by its width in both modes.
    expect(fitZoom({ width: 3000, height: 1000 }, container, 'page')).toBeCloseTo(0.3, 12)
  })

  it('clamps to the supported range and survives bad input', () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM)
    expect(clampZoom(0)).toBe(MIN_ZOOM)
    expect(clampZoom(Number.NaN)).toBe(1)
    expect(fitZoom({ width: 0, height: 0 }, { width: 100, height: 100 }, 'page')).toBe(1)
    expect(fitZoom(natural, { width: 0, height: 0 }, 'width')).toBe(MIN_ZOOM)
  })

  it('steps along a ladder of round values and stops at the ends', () => {
    expect(stepZoom(1, 1)).toBe(1.25)
    expect(stepZoom(1, -1)).toBe(0.75)
    expect(stepZoom(0.687, 1)).toBe(0.75)
    expect(stepZoom(0.687, -1)).toBe(0.67)
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM)
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM)
  })

  it('centres a page smaller than the container and pins a larger one to the padding', () => {
    expect(pageOriginIn({ width: 900, height: 700 }, { width: 500, height: 300 }, 24)).toEqual({ x: 200, y: 200 })
    expect(pageOriginIn({ width: 900, height: 700 }, { width: 2480, height: 3508 }, 24)).toEqual({ x: 24, y: 24 })
  })

  it('zoomAround keeps the point under the pointer fixed', () => {
    const container = { width: 900, height: 700 }
    const containerOrigin = { x: 0, y: 0 }
    const focal = { x: 610, y: 333 }
    const zoom = 1
    const origin = pageOriginIn(container, pageSizeAt(natural, zoom), 24)
    const scroll = { x: 120, y: 480 }
    const before = pagePointToNormalised(clientToPagePoint(focal, containerOrigin, scroll, origin), pageSizeAt(natural, zoom))
    for (const nextZoom of [1.25, 2, 4]) {
      const nextOrigin = pageOriginIn(container, pageSizeAt(natural, nextZoom), 24)
      const nextScroll = zoomAround(focal, scroll, zoom, nextZoom, origin, nextOrigin)
      const after = pagePointToNormalised(
        clientToPagePoint(focal, containerOrigin, nextScroll, nextOrigin),
        pageSizeAt(natural, nextZoom),
      )
      expect(after.x).toBeCloseTo(before.x, 9)
      expect(after.y).toBeCloseTo(before.y, 9)
    }
  })

  it('zoomAround never scrolls to a negative offset', () => {
    const next = zoomAround({ x: 800, y: 600 }, { x: 0, y: 0 }, 2, 0.25, { x: 24, y: 24 }, { x: 295, y: 130 })
    expect(next.x).toBeGreaterThanOrEqual(0)
    expect(next.y).toBeGreaterThanOrEqual(0)
  })
})

describe('scrollToReveal', () => {
  const page = pageSizeAt(natural, 1)
  const origin = { x: 24, y: 24 }
  const container = { width: 900, height: 700 }

  it('leaves the scroll alone when the box is already in view', () => {
    const scroll = { x: 0, y: 100 }
    const visible: BBox = { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.2 }
    expect(scrollToReveal(visible, page, origin, container, scroll)).toEqual(scroll)
    // The wider box sticks out on the right, so only the horizontal offset changes.
    const moved = scrollToReveal(box, page, origin, container, scroll)
    expect(moved.y).toBe(100)
    expect(moved.x).toBeGreaterThan(0)
  })

  it('centres a box that is below the fold, and the box is then inside the viewport', () => {
    const low: BBox = { x0: 0.2, y0: 0.9, x1: 0.4, y1: 0.93 }
    const scroll = scrollToReveal(low, page, origin, container, { x: 0, y: 0 })
    const rect = bboxToRect(low, page)
    const top = rect.y + origin.y - scroll.y
    expect(scroll.x).toBe(0)
    expect(top).toBeGreaterThanOrEqual(24)
    expect(top + rect.height).toBeLessThanOrEqual(container.height - 24)
    expect(top + rect.height / 2).toBeCloseTo(container.height / 2, 9)
  })

  it('scrolls back up, never past the start', () => {
    const high: BBox = { x0: 0.1, y0: 0.01, x1: 0.3, y1: 0.03 }
    expect(scrollToReveal(high, page, origin, container, { x: 0, y: 900 }).y).toBe(0)
  })
})

describe('requestWidth', () => {
  it('asks for the displayed width in device pixels, rounded up to a bucket', () => {
    expect(requestWidth(620, 1)).toBe(768)
    expect(requestWidth(620, 2)).toBe(1280)
    expect(requestWidth(1024, 1)).toBe(1024)
    expect(requestWidth(1025, 1)).toBe(1280)
  })

  it('never asks for more than the cap, so a browser never receives a giant bitmap', () => {
    expect(requestWidth(9000, 2)).toBe(4096)
    expect(requestWidth(0, 2)).toBe(256)
  })
})
