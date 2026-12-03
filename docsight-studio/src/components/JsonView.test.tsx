import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { JsonView } from './JsonView'

const element = {
  id: 'p0003-e017',
  page: 3,
  handwritten: false,
  continued_from: null,
  bbox: { x0: 0.1, y0: 0.2, x1: 0.9, y1: 0.4 },
  cells: [{ row: 0, col: 0, text: 'Pos' }],
}

describe('JsonView', () => {
  it('shows keys and typed values of the open levels', () => {
    render(<JsonView value={element} label="Raw JSON" defaultExpandedDepth={1} />)
    const tree = screen.getByRole('list', { name: 'Raw JSON' })
    expect(within(tree).getByText('"p0003-e017"')).toHaveAttribute('data-type', 'string')
    expect(within(tree).getByText('3')).toHaveAttribute('data-type', 'number')
    expect(within(tree).getByText('false')).toHaveAttribute('data-type', 'boolean')
    expect(within(tree).getByText('null')).toHaveAttribute('data-type', 'null')
  })

  it('keeps deeper levels closed with a summary, and opens them on demand', async () => {
    render(<JsonView value={element} label="Raw JSON" defaultExpandedDepth={1} />)
    const bbox = screen.getByRole('button', { name: /bbox/ })
    expect(bbox).toHaveAttribute('aria-expanded', 'false')
    expect(bbox).toHaveTextContent('4 keys')
    expect(screen.queryByText('0.9')).not.toBeInTheDocument()
    await userEvent.click(bbox)
    expect(bbox).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('0.9')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /cells/ })).toHaveTextContent('1 item')
  })

  it('collapses an open level again, from the keyboard too', async () => {
    render(<JsonView value={element} label="Raw JSON" defaultExpandedDepth={2} />)
    const bbox = screen.getByRole('button', { name: /bbox/ })
    expect(bbox).toHaveAttribute('aria-expanded', 'true')
    bbox.focus()
    await userEvent.keyboard('{Enter}')
    expect(bbox).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('0.9')).not.toBeInTheDocument()
  })

  it('pages long arrays, 100 entries at a time', async () => {
    render(<JsonView value={Array.from({ length: 250 }, (_, index) => `w${index}`)} label="Tokens" defaultExpandedDepth={1} />)
    expect(screen.getByText('"w99"')).toBeInTheDocument()
    expect(screen.queryByText('"w100"')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show 100 more' }))
    expect(screen.getByText('"w199"')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show 50 more' }))
    expect(screen.getByText('"w249"')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Show/ })).not.toBeInTheDocument()
  })

  it('renders a bare value and escapes strings', () => {
    render(<JsonView value={'a "quoted" line\nbreak'} label="Value" />)
    expect(screen.getByText('"a \\"quoted\\" line\\nbreak"')).toBeInTheDocument()
  })
})
