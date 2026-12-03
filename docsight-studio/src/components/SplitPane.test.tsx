import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { SplitPane, type SplitPaneProps } from './SplitPane'

const pane = (props: Partial<SplitPaneProps> = {}) => (
  <SplitPane defaultSize={264} min={200} max={420} label="Resize the documents panel" start={<div>Documents</div>} end={<div>Page</div>} {...props} />
)
const size = () => Number(screen.getByRole('separator').getAttribute('aria-valuenow'))

describe('SplitPane', () => {
  it('exposes a focusable separator with its size and limits', () => {
    render(pane())
    const separator = screen.getByRole('separator', { name: 'Resize the documents panel' })
    expect(separator).toHaveAttribute('aria-valuenow', '264')
    expect(separator).toHaveAttribute('aria-valuemin', '200')
    expect(separator).toHaveAttribute('aria-valuemax', '420')
    expect(separator).toHaveAttribute('aria-orientation', 'vertical')
    expect(separator).toHaveAttribute('tabindex', '0')
    expect(screen.getByText('Documents').parentElement).toHaveStyle({ width: '264px' })
  })

  it('arrow keys move it by 16 px, 64 px with Shift; Home and End jump to the limits', async () => {
    render(pane())
    await userEvent.tab()
    expect(screen.getByRole('separator')).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(size()).toBe(280)
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(size()).toBe(344)
    await userEvent.keyboard('{ArrowLeft}')
    expect(size()).toBe(328)
    await userEvent.keyboard('{Home}')
    expect(size()).toBe(200)
    await userEvent.keyboard('{ArrowLeft}')
    expect(size()).toBe(200)
    await userEvent.keyboard('{End}{ArrowRight}')
    expect(size()).toBe(420)
    expect(screen.getByText('Documents').parentElement).toHaveStyle({ width: '420px' })
  })

  it('when the end pane is the fixed one, moving the separator towards it shrinks it', async () => {
    render(pane({ fixed: 'end' }))
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}')
    expect(size()).toBe(248)
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(size()).toBe(280)
    expect(screen.getByText('Page').parentElement).toHaveStyle({ width: '280px' })
  })

  it('a vertical split uses the up and down keys and reports a horizontal separator', async () => {
    render(pane({ orientation: 'vertical' }))
    expect(screen.getByRole('separator')).toHaveAttribute('aria-orientation', 'horizontal')
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}')
    expect(size()).toBe(280)
    await userEvent.keyboard('{ArrowRight}')
    expect(size()).toBe(280)
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(size()).toBe(248)
    expect(screen.getByText('Documents').parentElement).toHaveStyle({ height: '248px' })
  })

  it('follows the pointer while dragging and stops on release', () => {
    render(pane())
    const separator = screen.getByRole('separator')
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 264 })
    expect(separator).toHaveAttribute('data-dragging', 'true')
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 304 })
    expect(size()).toBe(304)
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 900 })
    expect(size()).toBe(420)
    fireEvent.pointerUp(separator, { pointerId: 1, clientX: 900 })
    expect(separator).not.toHaveAttribute('data-dragging')
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 100 })
    expect(size()).toBe(420)
  })

  it('a double click restores the default size', async () => {
    render(pane())
    await userEvent.tab()
    await userEvent.keyboard('{End}')
    await userEvent.dblClick(screen.getByRole('separator'))
    expect(size()).toBe(264)
  })

  it('remembers its size under a storage key, within the limits', async () => {
    const first = render(pane({ storageKey: 'test.documents' }))
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}')
    expect(localStorage.getItem('docsight.studio.split.test.documents')).toBe('280')
    first.unmount()
    render(pane({ storageKey: 'test.documents' }))
    expect(size()).toBe(280)
  })

  it('ignores a stored size that is not a number and clamps one outside the limits', () => {
    localStorage.setItem('docsight.studio.split.bad', 'wide')
    const first = render(pane({ storageKey: 'bad' }))
    expect(size()).toBe(264)
    first.unmount()
    localStorage.setItem('docsight.studio.split.huge', '5000')
    render(pane({ storageKey: 'huge' }))
    expect(size()).toBe(420)
  })

  it('without a second pane there is no separator, and the first pane keeps its state when one arrives', async () => {
    const view = render(pane({ fixed: 'end', start: <input aria-label="Filter" />, end: null }))
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter' }), 'total')
    view.rerender(pane({ fixed: 'end', start: <input aria-label="Filter" />, end: <div>Evidence</div> }))
    expect(screen.getByRole('separator')).toBeInTheDocument()
    expect(screen.getByText('Evidence')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Filter' })).toHaveValue('total')
  })
})
