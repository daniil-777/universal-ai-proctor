import { describe, expect, it } from 'vitest'

import { naturalPageSize, PX_PER_PT } from './pageSize'

describe('naturalPageSize', () => {
  it('shows a page at its physical size at zoom 100%: 96 px per inch', () => {
    expect(PX_PER_PT).toBeCloseTo(1.3333, 4)
    const a4 = naturalPageSize({ width_pt: 595.28, height_pt: 841.89 })
    expect(a4.width).toBeCloseTo(793.71, 2)
    expect(a4.height).toBeCloseTo(1122.52, 2)
  })

  it('keeps the aspect ratio of any sheet, such as a landscape A0 drawing', () => {
    const a0 = naturalPageSize({ width_pt: 3370.39, height_pt: 2383.94 })
    expect(a0.width / a0.height).toBeCloseTo(3370.39 / 2383.94, 9)
  })

  it('falls back to A4 while the page is unknown or has no size', () => {
    const a4 = naturalPageSize({ width_pt: 595.28, height_pt: 841.89 })
    expect(naturalPageSize(null)).toEqual(a4)
    expect(naturalPageSize(undefined)).toEqual(a4)
    expect(naturalPageSize({ width_pt: 0, height_pt: 100 })).toEqual(a4)
  })
})
