import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BBox } from '@/api/types'
import { resetStores, stubLayout } from '@/test/render'

import type { LayerId, ViewerLayers } from './layers'
import { PageViewer, type PageViewerProps } from './PageViewer'

const box = (x0: number, y0: number, x1: number, y1: number): BBox => ({ x0, y0, x1, y1 })

/** A page with a title, a paragraph, a table of two cells, and one evidence box inside the table. */
const data: ViewerLayers = {
  regions: [
    { id: 'p0001-e001', bbox: box(0.1, 0.05, 0.6, 0.1), role: 'title', order: 1 },
    { id: 'p0001-e002', bbox: box(0.1, 0.15, 0.9, 0.3), role: 'paragraph', order: 2 },
    { id: 'p0001-e003', bbox: box(0.1, 0.4, 0.9, 0.6), role: 'table', order: 3 },
  ],
  words: [
    { id: 'w1', elementId: 'p0001-e001', bbox: box(0.1, 0.05, 0.3, 0.1), text: 'Alpenglow', confidence: 0.98 },
    { id: 'w2', elementId: 'p0001-e001', bbox: box(0.32, 0.05, 0.6, 0.1), text: 'Logistik', confidence: 0.55 },
    { id: 'w3', elementId: 'p0001-e002', bbox: box(0.1, 0.15, 0.2, 0.18), text: 'Net', confidence: null },
  ],
  tables: [{ id: 'p0001-e003', bbox: box(0.1, 0.4, 0.9, 0.6), cells: [box(0.1, 0.4, 0.5, 0.6), box(0.5, 0.4, 0.9, 0.6)] }],
  evidence: [
    { id: 'ev1', bbox: box(0.55, 0.45, 0.85, 0.55), label: 'total', elementId: 'p0001-e003' },
    { id: 'ev2', bbox: box(0.1, 0.05, 0.6, 0.1), label: 'supplier', elementId: 'p0001-e001' },
  ],
}

type Overrides = Partial<PageViewerProps> & { initialLayers?: LayerId[] }

function Viewer({ initialLayers = ['layout', 'evidence'], onSelect, onLayersChange, ...props }: Overrides) {
  const [layers, setLayers] = useState<ReadonlySet<LayerId>>(new Set(initialLayers))
  const [selected, setSelected] = useState<string | null>(props.selectedId ?? null)
  return (
    <PageViewer
      label="invoice_07.pdf, page 2 of 3"
      size={{ width: 800, height: 1000 }}
      imageUrl={(width) => `/v1/jobs/j/documents/d/pages/2/image?variant=working&width=${width}`}
      page={2}
      pageCount={3}
      data={data}
      {...props}
      layers={layers}
      onLayersChange={(next) => {
        setLayers(next)
        onLayersChange?.(next)
      }}
      selectedId={selected}
      onSelect={(id) => {
        setSelected(id)
        onSelect?.(id)
      }}
    />
  )
}

let layout: { restore: () => void }
beforeAll(() => {
  // A stage of 1000 x 800 px. With the layer panel open the page may use 736 px of the width.
  layout = stubLayout(1000, 800)
})
afterAll(() => layout.restore())
beforeEach(() => resetStores())

const stage = () => screen.getByRole('group', { name: 'invoice_07.pdf, page 2 of 3' })
const pageBox = () => {
  const style = screen.getByTestId('viewer-page').style
  return { left: Number.parseFloat(style.left), top: Number.parseFloat(style.top), width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) }
}
/** Client coordinates of a normalised point on the page (the stage sits at 0,0 and is not scrolled). */
const at = (x: number, y: number) => {
  const page = pageBox()
  return { clientX: page.left + x * page.width, clientY: page.top + y * page.height }
}
const layer = (id: string) => document.querySelector(`g[data-layer="${id}"]`)
const click = (x: number, y: number) => {
  fireEvent.pointerDown(stage(), { button: 0, pointerId: 1, ...at(x, y) })
  fireEvent.pointerUp(stage(), { button: 0, pointerId: 1, ...at(x, y) })
}

describe('PageViewer: the page', () => {
  it('shows the page image with a name, fitted to the width that is free', () => {
    render(<Viewer />)
    const image = screen.getByRole('img', { name: 'invoice_07.pdf, page 2 of 3' })
    // Fit width: (1000 - 264 for the layer panel - 2 x 24 padding) / 800.
    expect(pageBox().width).toBeCloseTo(688, 6)
    expect(pageBox().height).toBeCloseTo(860, 6)
    expect(screen.getByRole('button', { name: /Zoom 86%/ })).toBeInTheDocument()
    // The image is requested at the displayed width, rounded up to a bucket, not at full resolution.
    expect(image).toHaveAttribute('src', '/v1/jobs/j/documents/d/pages/2/image?variant=working&width=768')
  })

  it('shows a placeholder while loading and no overlay', () => {
    render(<Viewer loading />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(document.querySelector('g[data-layer]')).not.toBeInTheDocument()
  })

  it('zooms in steps, back to 100%, and to fit', async () => {
    render(<Viewer />)
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByRole('button', { name: /Zoom 100%/ })).toBeInTheDocument()
    expect(pageBox().width).toBe(800)
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(pageBox().width).toBe(1000)
    await userEvent.click(screen.getByRole('button', { name: /Zoom 125%/ }))
    expect(pageBox().width).toBe(800)
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(pageBox().width).toBe(600)
    await userEvent.click(screen.getByRole('button', { name: 'Fit page' }))
    // Fit page: limited by the height, (800 - 48) / 1000.
    expect(pageBox().height).toBeCloseTo(752, 6)
    expect(screen.getByRole('button', { name: 'Fit page' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Fit width' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('ctrl + wheel zooms, a plain wheel is left to scrolling', () => {
    render(<Viewer />)
    const before = pageBox().width
    fireEvent.wheel(stage(), { deltaY: -200 })
    expect(pageBox().width).toBe(before)
    fireEvent.wheel(stage(), { deltaY: -200, ctrlKey: true, clientX: 300, clientY: 300 })
    expect(pageBox().width).toBeGreaterThan(before)
    fireEvent.wheel(stage(), { deltaY: 400, metaKey: true, clientX: 300, clientY: 300 })
    expect(pageBox().width).toBeLessThan(before)
  })
})

describe('PageViewer: layers', () => {
  it('draws one group per visible layer and nothing for the hidden ones', () => {
    render(<Viewer initialLayers={['layout', 'evidence']} />)
    expect(layer('layout')).toBeInTheDocument()
    expect(layer('evidence')).toBeInTheDocument()
    for (const hidden of ['words', 'tables', 'order', 'confidence']) expect(layer(hidden)).not.toBeInTheDocument()
  })

  it('draws exactly one box per region, word and table cell', () => {
    render(<Viewer initialLayers={['layout', 'words', 'tables', 'confidence', 'order', 'evidence']} />)
    expect(layer('layout')!.querySelectorAll('rect')).toHaveLength(data.regions.length)
    expect(layer('words')!.querySelectorAll('rect')).toHaveLength(data.words.length)
    expect(layer('tables')!.querySelectorAll('rect[data-cell]')).toHaveLength(2)
    // The heat map skips words without a score.
    expect(layer('confidence')!.querySelectorAll('rect')).toHaveLength(2)
    // Reading order: a numbered mark per region and an arrow between neighbours.
    expect(layer('order')!.querySelectorAll('circle')).toHaveLength(3)
    expect(layer('order')!.querySelectorAll('line')).toHaveLength(2)
  })

  it('places boxes with the tested geometry: a region lands on its share of the displayed page', () => {
    render(<Viewer initialLayers={['layout']} />)
    const title = layer('layout')!.querySelector('rect')!
    expect(Number(title.getAttribute('x'))).toBeCloseTo(0.1 * 688, 0)
    expect(Number(title.getAttribute('y'))).toBeCloseTo(0.05 * 860, 0)
    expect(Number(title.getAttribute('width'))).toBeCloseTo(0.5 * 688, 0)
    expect(Number(title.getAttribute('height'))).toBeCloseTo(0.05 * 860, 0)
  })

  it('toggles layers independently from a panel that shows a count per layer', async () => {
    const onLayersChange = vi.fn()
    render(<Viewer initialLayers={['layout']} onLayersChange={onLayersChange} />)
    const panel = screen.getByRole('group', { name: 'Layers' })
    expect(within(panel).getAllByRole('checkbox').map((item) => item.closest('label')!.textContent)).toEqual(['Layout3', 'Words3', 'Tables1', 'Reading order', 'Evidence2', 'Confidence'])
    expect(within(panel).getByRole('checkbox', { name: /^Layout/ })).toBeChecked()
    await userEvent.click(within(panel).getByRole('checkbox', { name: /^Words/ }))
    expect(layer('words')).toBeInTheDocument()
    expect(layer('layout')).toBeInTheDocument()
    expect([...(onLayersChange.mock.calls[0]![0] as Set<LayerId>)].sort()).toEqual(['layout', 'words'])
    await userEvent.click(within(panel).getByRole('checkbox', { name: /^Layout/ }))
    expect(layer('layout')).not.toBeInTheDocument()
    expect(layer('words')).toBeInTheDocument()
  })

  it('gives every overlay colour a legend entry, for the roles that are on the page', async () => {
    render(<Viewer initialLayers={['layout']} />)
    const legend = screen.getByTestId('viewer-legend')
    expect(legend).toHaveTextContent('Title or heading')
    expect(legend).toHaveTextContent('Paragraph')
    expect(legend).toHaveTextContent('Table')
    expect(legend).not.toHaveTextContent('Figure')
    await userEvent.click(screen.getByRole('checkbox', { name: /^Confidence/ }))
    expect(legend).toHaveTextContent('unsure')
    expect(legend).toHaveTextContent('sure')
  })

  it('offers only the layers it is given', () => {
    render(<Viewer availableLayers={['evidence', 'words']} />)
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  })

  it('shows or hides the layer panel with the toolbar button', async () => {
    render(<Viewer />)
    const toggle = screen.getByRole('button', { name: 'Layers' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(toggle)
    expect(screen.queryByRole('group', { name: 'Layers' })).not.toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    // Without the panel the page takes the whole width: (1000 - 48) / 800.
    expect(pageBox().width).toBeCloseTo(952, 6)
  })

  it('can start with the panel closed, and has none in a compact preview', () => {
    const first = render(<Viewer layerPanel="closed" />)
    expect(screen.queryByRole('group', { name: 'Layers' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Layers' })).toBeInTheDocument()
    first.unmount()
    render(<Viewer compact />)
    expect(screen.queryByRole('group', { name: 'Layers' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Layers' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
  })
})

describe('PageViewer: selection', () => {
  it('a click selects the element under the pointer', () => {
    const onSelect = vi.fn()
    render(<Viewer initialLayers={['layout']} onSelect={onSelect} />)
    click(0.5, 0.2)
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e002')
    expect(layer('selection')).toBeInTheDocument()
    expect(layer('selection')).toHaveTextContent('p0001-e002')
    expect(screen.getByText('Selected p0001-e002, Paragraph')).toBeInTheDocument()
  })

  it('a click on empty paper clears the selection', () => {
    const onSelect = vi.fn()
    render(<Viewer onSelect={onSelect} selectedId="p0001-e002" />)
    expect(layer('selection')).toBeInTheDocument()
    click(0.5, 0.9)
    expect(onSelect).toHaveBeenLastCalledWith(null)
    expect(layer('selection')).not.toBeInTheDocument()
  })

  it('elements can be selected even when the layout layer is hidden', () => {
    const onSelect = vi.fn()
    render(<Viewer initialLayers={[]} onSelect={onSelect} />)
    click(0.2, 0.07)
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e001')
  })

  it('an evidence box selects the element it points at, when the evidence layer is shown', () => {
    const onSelect = vi.fn()
    render(<Viewer initialLayers={['evidence']} onSelect={onSelect} />)
    click(0.7, 0.5)
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e003')
    // The evidence that belongs to the selection is named on the page; the other one is not.
    expect(layer('evidence')).toHaveTextContent('total')
    expect(layer('evidence')).not.toHaveTextContent('supplier')
  })

  it('a drag pans and does not select', () => {
    const onSelect = vi.fn()
    render(<Viewer onSelect={onSelect} />)
    fireEvent.pointerDown(stage(), { button: 0, pointerId: 1, ...at(0.5, 0.2) })
    fireEvent.pointerMove(stage(), { pointerId: 1, clientX: at(0.5, 0.2).clientX - 60, clientY: at(0.5, 0.2).clientY - 40 })
    fireEvent.pointerUp(stage(), { pointerId: 1, clientX: at(0.5, 0.2).clientX - 60, clientY: at(0.5, 0.2).clientY - 40 })
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('a press on the layer panel never reaches the page underneath', async () => {
    const onSelect = vi.fn()
    render(<Viewer onSelect={onSelect} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Tables/ }))
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('PageViewer: drawing a new evidence box', () => {
  it('in drawing mode a drag draws a box and reports it in page-normalised coordinates', () => {
    const onDraw = vi.fn()
    const onSelect = vi.fn()
    render(<Viewer drawing onDraw={onDraw} onSelect={onSelect} />)
    fireEvent.pointerDown(stage(), { button: 0, pointerId: 1, ...at(0.2, 0.7) })
    fireEvent.pointerMove(stage(), { pointerId: 1, ...at(0.5, 0.8) })
    expect(layer('draft')).toBeInTheDocument()
    fireEvent.pointerUp(stage(), { pointerId: 1, ...at(0.5, 0.8) })
    expect(onDraw).toHaveBeenCalledTimes(1)
    const drawn = onDraw.mock.calls[0]![0] as BBox
    expect(drawn.x0).toBeCloseTo(0.2, 6)
    expect(drawn.y0).toBeCloseTo(0.7, 6)
    expect(drawn.x1).toBeCloseTo(0.5, 6)
    expect(drawn.y1).toBeCloseTo(0.8, 6)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('a drag from the bottom right gives the same box, and one that leaves the page is clamped', () => {
    const onDraw = vi.fn()
    render(<Viewer drawing onDraw={onDraw} />)
    fireEvent.pointerDown(stage(), { button: 0, pointerId: 1, ...at(0.5, 0.8) })
    fireEvent.pointerMove(stage(), { pointerId: 1, ...at(0.2, 0.7) })
    fireEvent.pointerUp(stage(), { pointerId: 1, ...at(0.2, 0.7) })
    fireEvent.pointerDown(stage(), { button: 0, pointerId: 1, ...at(0.9, 0.9) })
    fireEvent.pointerMove(stage(), { pointerId: 1, ...at(1.3, 1.2) })
    fireEvent.pointerUp(stage(), { pointerId: 1, ...at(1.3, 1.2) })
    const [first, second] = onDraw.mock.calls.map((call) => call[0] as BBox)
    expect(first!.x0).toBeCloseTo(0.2, 6)
    expect(first!.y1).toBeCloseTo(0.8, 6)
    expect(second).toEqual({ x0: expect.closeTo(0.9, 6) as number, y0: expect.closeTo(0.9, 6) as number, x1: 1, y1: 1 })
  })

  it('a click without a drag draws nothing', () => {
    const onDraw = vi.fn()
    render(<Viewer drawing onDraw={onDraw} />)
    click(0.3, 0.3)
    expect(onDraw).not.toHaveBeenCalled()
  })

  it('keeps showing a drawn box that is handed back as a draft', () => {
    render(<Viewer draft={box(0.2, 0.7, 0.5, 0.8)} />)
    expect(layer('draft')!.querySelector('rect')).toBeInTheDocument()
  })
})

describe('PageViewer: keyboard', () => {
  it('arrow keys turn pages and stop at the ends', async () => {
    const onPageChange = vi.fn()
    const first = render(<Viewer onPageChange={onPageChange} />)
    stage().focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onPageChange).toHaveBeenLastCalledWith(3)
    await userEvent.keyboard('{ArrowLeft}')
    expect(onPageChange).toHaveBeenLastCalledWith(1)
    first.unmount()

    onPageChange.mockClear()
    render(<Viewer page={3} onPageChange={onPageChange} />)
    stage().focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onPageChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(onPageChange).toHaveBeenLastCalledWith(2)
  })

  it('L shows and hides the layers', async () => {
    render(<Viewer />)
    stage().focus()
    await userEvent.keyboard('l')
    expect(screen.queryByRole('group', { name: 'Layers' })).not.toBeInTheDocument()
    await userEvent.keyboard('L')
    expect(screen.getByRole('group', { name: 'Layers' })).toBeInTheDocument()
  })

  it('E jumps from one evidence box to the next and switches the evidence layer on', async () => {
    const onSelect = vi.fn()
    render(<Viewer initialLayers={['layout']} onSelect={onSelect} />)
    stage().focus()
    await userEvent.keyboard('e')
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e003')
    expect(layer('evidence')).toBeInTheDocument()
    await userEvent.keyboard('e')
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e001')
    await userEvent.keyboard('e')
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e003')
  })

  it('brackets walk through the elements in reading order; Esc clears the selection', async () => {
    const onSelect = vi.fn()
    render(<Viewer onSelect={onSelect} />)
    stage().focus()
    await userEvent.keyboard(']')
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e001')
    await userEvent.keyboard(']]')
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e003')
    // In user-event's syntax an opening bracket starts a key code, so a literal one is written twice.
    await userEvent.keyboard('[[')
    expect(onSelect).toHaveBeenLastCalledWith('p0001-e002')
    await userEvent.keyboard('{Escape}')
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it('plus, minus and zero zoom from the keyboard', async () => {
    render(<Viewer />)
    stage().focus()
    await userEvent.keyboard('+')
    expect(pageBox().width).toBe(800)
    await userEvent.keyboard('-')
    expect(pageBox().width).toBe(600)
    await userEvent.keyboard('0')
    expect(pageBox().height).toBeCloseTo(752, 6)
  })

  it('with global shortcuts the keys work from anywhere on the page, but never while typing', async () => {
    const onPageChange = vi.fn()
    render(
      <>
        <input aria-label="Filter" />
        <Viewer shortcuts="global" onPageChange={onPageChange} />
      </>,
    )
    await userEvent.keyboard('{ArrowRight}')
    expect(onPageChange).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('l')
    expect(screen.queryByRole('group', { name: 'Layers' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('textbox', { name: 'Filter' }))
    await userEvent.keyboard('l{ArrowRight}')
    expect(screen.getByRole('textbox', { name: 'Filter' })).toHaveValue('l')
    expect(onPageChange).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('group', { name: 'Layers' })).not.toBeInTheDocument()
  })

  it('without global shortcuts the keys do nothing while focus is elsewhere', async () => {
    const onPageChange = vi.fn()
    render(<Viewer onPageChange={onPageChange} />)
    await userEvent.keyboard('{ArrowRight}l')
    expect(onPageChange).not.toHaveBeenCalled()
    expect(screen.getByRole('group', { name: 'Layers' })).toBeInTheDocument()
  })
})

describe('PageViewer: focus on a box', () => {
  it('opens zoomed in on the evidence, as far as it stays readable', async () => {
    render(<Viewer compact focusBox={box(0.55, 0.45, 0.85, 0.55)} />)
    // The box is 240 x 100 px at 100%. Three quarters of the 1000 px stage would allow 3.1x; the cap is 1.5x.
    await waitFor(() => expect(pageBox().width).toBe(1200))
    expect(screen.getByRole('button', { name: /Zoom 150%/ })).toBeInTheDocument()
  })
})
