import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { DataGrid, FieldCell, type GridColumn } from './DataGrid'

interface Row {
  id: number
  document: string
  supplier: string
  total: number | null
}

const SUPPLIERS = ['Meridian', 'Alpenglow', 'Studio Verde', 'Brightwater']

function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    document: `invoice_${index + 1}.pdf`,
    supplier: SUPPLIERS[index % SUPPLIERS.length]!,
    total: index % 10 === 3 ? null : ((index * 37) % 1000) + 1,
  }))
}

const columns: Array<GridColumn<Row>> = [
  { id: 'document', header: 'Document', value: (row) => row.document, width: 200 },
  { id: 'supplier', header: 'Supplier', value: (row) => row.supplier, width: 200 },
  { id: 'total', header: 'Total', value: (row) => row.total, width: 120, align: 'end' },
  { id: 'note', header: 'Note', value: () => 'x', sortable: false },
]

// jsdom has no layout: give the grid a viewport of 400 px and make scrollTo move it, as a browser would.
const original = {
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
  scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight'),
  scrollTo: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTo'),
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 400 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  // The scrollable height is the header plus the spacer that stands for all the rows.
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      const spacer = this.querySelector<HTMLElement>(':scope > [role="rowgroup"]:last-child')
      return 40 + (spacer ? Number.parseFloat(spacer.style.height) || 0 : 0)
    },
  })
  Object.defineProperty(Element.prototype, 'scrollTo', {
    configurable: true,
    writable: true,
    value(this: Element, options: { top?: number }) {
      Object.defineProperty(this, 'scrollTop', { configurable: true, writable: true, value: options.top ?? 0 })
      // A browser reports the new position in a later task, never in the middle of the call.
      setTimeout(() => this.dispatchEvent(new Event('scroll')), 0)
    },
  })
})

afterAll(() => {
  for (const [key, descriptor] of Object.entries(original)) {
    const target = key === 'scrollTo' || key === 'scrollHeight' ? Element.prototype : HTMLElement.prototype
    if (descriptor) Object.defineProperty(target, key, descriptor)
    else delete (target as unknown as Record<string, unknown>)[key]
  }
})

const grid = () => screen.getByRole('grid', { name: 'Records' })
const bodyRows = () => within(grid()).getAllByRole('row').slice(1)
const cellsOf = (row: HTMLElement) => within(row).getAllByRole('gridcell')
const firstRowText = () => cellsOf(bodyRows()[0]!).map((cell) => cell.textContent)

const mount = (rows: Row[], props: Partial<React.ComponentProps<typeof DataGrid<Row>>> = {}) =>
  render(<DataGrid label="Records" columns={columns} rows={rows} getRowId={(row) => String(row.id)} {...props} />)

describe('DataGrid', () => {
  it('is a grid that reports its true size, with a header row and row and column indexes', () => {
    mount(makeRows(50))
    expect(grid()).toHaveAttribute('aria-rowcount', '51')
    expect(grid()).toHaveAttribute('aria-colcount', '4')
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Document', 'Supplier', 'Total', 'Note'])
    const first = bodyRows()[0]!
    expect(first).toHaveAttribute('aria-rowindex', '2')
    expect(cellsOf(first)[2]).toHaveAttribute('aria-colindex', '3')
    expect(firstRowText()).toEqual(['invoice_1.pdf', 'Meridian', '1', 'x'])
  })

  it('renders only the rows in view: 10,000 rows cost about as much as 20', () => {
    mount(makeRows(10_000))
    expect(grid()).toHaveAttribute('aria-rowcount', '10001')
    const rendered = bodyRows().length
    expect(rendered).toBeGreaterThan(8)
    expect(rendered).toBeLessThan(40)
  })

  it('sorts by a column on click: ascending, descending, then back to the original order', async () => {
    mount(makeRows(50))
    const supplier = screen.getByRole('columnheader', { name: 'Supplier' })
    expect(supplier).toHaveAttribute('aria-sort', 'none')
    await userEvent.click(supplier)
    expect(supplier).toHaveAttribute('aria-sort', 'ascending')
    expect(firstRowText()[1]).toBe('Alpenglow')
    await userEvent.click(supplier)
    expect(supplier).toHaveAttribute('aria-sort', 'descending')
    expect(firstRowText()[1]).toBe('Studio Verde')
    await userEvent.click(supplier)
    expect(supplier).toHaveAttribute('aria-sort', 'none')
    expect(firstRowText()[0]).toBe('invoice_1.pdf')
  })

  it('sorts numbers as numbers, ascending first, and keeps empty values last in both directions', async () => {
    mount(makeRows(50))
    const total = screen.getByRole('columnheader', { name: 'Total' })
    await userEvent.click(total)
    expect(total).toHaveAttribute('aria-sort', 'ascending')
    expect(firstRowText()[2]).toBe('1')
    await userEvent.click(total)
    expect(total).toHaveAttribute('aria-sort', 'descending')
    const largest = Math.max(...makeRows(50).map((row) => row.total ?? 0))
    expect(firstRowText()[2]).toBe(String(largest))
  })

  it('keeps empty values at the end in both directions', async () => {
    const rows: Row[] = [3, null, 1, null, 2].map((total, index) => ({ id: index + 1, document: `d${index}`, supplier: 's', total }))
    mount(rows)
    const totals = () => bodyRows().map((row) => cellsOf(row)[2]!.textContent)
    await userEvent.click(screen.getByRole('columnheader', { name: 'Total' }))
    expect(totals()).toEqual(['1', '2', '3', '', ''])
    await userEvent.click(screen.getByRole('columnheader', { name: 'Total' }))
    expect(totals()).toEqual(['3', '2', '1', '', ''])
  })

  it('sorts names naturally: invoice_2 comes before invoice_10', async () => {
    mount(makeRows(12))
    await userEvent.click(screen.getByRole('columnheader', { name: 'Document' }))
    expect(bodyRows().map((row) => cellsOf(row)[0]!.textContent).slice(0, 3)).toEqual(['invoice_1.pdf', 'invoice_2.pdf', 'invoice_3.pdf'])
  })

  it('does not offer sorting on a column that is not sortable', async () => {
    mount(makeRows(5))
    const note = screen.getByRole('columnheader', { name: 'Note' })
    expect(note).not.toHaveAttribute('aria-sort')
    await userEvent.click(note)
    expect(firstRowText()[0]).toBe('invoice_1.pdf')
  })

  it('starts sorted when asked to', () => {
    mount(makeRows(50), { initialSort: { id: 'supplier', desc: true } })
    expect(screen.getByRole('columnheader', { name: 'Supplier' })).toHaveAttribute('aria-sort', 'descending')
  })

  it('is one tab stop; arrows move between cells, Home and End along the row', async () => {
    mount(makeRows(50))
    await userEvent.tab()
    expect(screen.getByRole('columnheader', { name: 'Document' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(cellsOf(bodyRows()[0]!)[0]).toHaveFocus())
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(cellsOf(bodyRows()[0]!)[1]).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(cellsOf(bodyRows()[1]!)[1]).toHaveFocus())
    await userEvent.keyboard('{End}')
    await waitFor(() => expect(cellsOf(bodyRows()[1]!)[3]).toHaveFocus())
    await userEvent.keyboard('{Home}')
    await waitFor(() => expect(cellsOf(bodyRows()[1]!)[0]).toHaveFocus())
    await userEvent.keyboard('{ArrowLeft}')
    expect(cellsOf(bodyRows()[1]!)[0]).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Document' })).toHaveFocus())
    // Exactly one cell of the whole grid is in the tab order.
    expect(grid().querySelectorAll('[tabindex="0"]')).toHaveLength(1)
  })

  it('Ctrl+End jumps to the last row of 10,000 and brings it into the DOM; Ctrl+Home returns', async () => {
    mount(makeRows(10_000))
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.keyboard('{Control>}{End}{/Control}')
    const activeRow = () => (document.activeElement as HTMLElement).closest('[role="row"]')
    await waitFor(() => expect(activeRow()).toHaveAttribute('aria-rowindex', '10001'))
    expect(activeRow()).toHaveTextContent('invoice_10000.pdf')
    expect(document.activeElement).toHaveAttribute('aria-colindex', '4')
    await userEvent.keyboard('{Control>}{Home}{/Control}')
    await waitFor(() => expect((document.activeElement as HTMLElement).closest('[role="row"]')).toHaveAttribute('aria-rowindex', '2'))
    expect(document.activeElement).toHaveTextContent('invoice_1.pdf')
  })

  it('keeps the active cell in the DOM when it is scrolled out of view, so focus and the tab stop survive', async () => {
    mount(makeRows(10_000))
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await waitFor(() => expect(cellsOf(bodyRows()[1]!)[0]).toHaveFocus())
    const active = document.activeElement as HTMLElement
    grid().scrollTo({ top: 180_000 })
    await waitFor(() => expect(grid()).toHaveTextContent('invoice_5000.pdf'))
    expect(active).toBeInTheDocument()
    expect(active).toHaveFocus()
    expect(grid().querySelectorAll('[tabindex="0"]')).toHaveLength(1)
    // The keyboard carries on from where it was.
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect((document.activeElement as HTMLElement).closest('[role="row"]')).toHaveAttribute('aria-rowindex', '4'))
  })

  it('PageDown and PageUp move by a screenful', async () => {
    mount(makeRows(500))
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}{PageDown}')
    await waitFor(() => expect((document.activeElement as HTMLElement).closest('[role="row"]')).toHaveAttribute('aria-rowindex', '11'))
    await userEvent.keyboard('{PageUp}')
    await waitFor(() => expect((document.activeElement as HTMLElement).closest('[role="row"]')).toHaveAttribute('aria-rowindex', '2'))
  })

  it('Enter sorts from a header and activates a body cell; a click activates too', async () => {
    const onCellActivate = vi.fn()
    const rows = makeRows(20)
    mount(rows, { onCellActivate })
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}{Enter}')
    expect(screen.getByRole('columnheader', { name: 'Supplier' })).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(cellsOf(bodyRows()[0]!)[1]).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    expect(onCellActivate).toHaveBeenCalledTimes(1)
    expect(onCellActivate.mock.calls[0]![0]).toMatchObject({ supplier: 'Alpenglow' })
    expect(onCellActivate.mock.calls[0]![1]).toMatchObject({ id: 'supplier' })
    await userEvent.click(cellsOf(bodyRows()[2]!)[2]!)
    expect(onCellActivate).toHaveBeenCalledTimes(2)
    expect(onCellActivate.mock.calls[1]![1]).toMatchObject({ id: 'total' })
  })

  it('marks the selected cell and its row', () => {
    mount(makeRows(20), { selected: { rowId: '2', columnId: 'total' } })
    const row = bodyRows()[1]!
    expect(row).toHaveAttribute('aria-selected', 'true')
    expect(cellsOf(row)[2]).toHaveAttribute('data-active', 'true')
    expect(cellsOf(row)[1]).not.toHaveAttribute('data-active')
  })

  it('shows what to do when there are no rows', () => {
    mount([], { empty: <p>No record matches.</p> })
    expect(grid()).toHaveAttribute('aria-rowcount', '1')
    expect(screen.getByText('No record matches.')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader')).toHaveLength(4)
  })

  it('uses a custom cell and a tone when the column provides them', () => {
    const custom: Array<GridColumn<Row>> = [
      {
        id: 'total',
        header: 'Total',
        value: (row) => row.total,
        tone: () => 'warning',
        cell: (row) => <FieldCell text={String(row.total)} status="flagged" confidence={0.74} />,
      },
    ]
    render(<DataGrid label="Records" columns={custom} rows={makeRows(3)} getRowId={(row) => String(row.id)} />)
    const cell = cellsOf(bodyRows()[0]!)[0]!
    expect(cell).toHaveAttribute('data-tone', 'warning')
    expect(within(cell).getByRole('img', { name: 'Flagged' })).toBeInTheDocument()
    expect(within(cell).getByRole('meter')).toHaveAttribute('aria-valuenow', '0.74')
  })
})

describe('FieldCell', () => {
  it('names every status in words, also the quiet ones', () => {
    const { rerender } = render(<FieldCell text="INV-1" status="ok" confidence={0.98} />)
    expect(screen.getByText('OK')).toHaveClass('visually-hidden')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    rerender(<FieldCell text="13,384.62" status="rejected" confidence={0.31} align="end" />)
    expect(screen.getByRole('img', { name: 'Rejected' })).toBeInTheDocument()
    rerender(<FieldCell text="INV-9" status="corrected" confidence={1} />)
    expect(screen.getByRole('img', { name: 'Corrected' })).toBeInTheDocument()
  })

  it('shows a dash and no confidence for a value the document does not state', () => {
    render(<FieldCell text={null} status="missing" confidence={null} />)
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Missing' })).toBeInTheDocument()
    expect(screen.queryByRole('meter')).not.toBeInTheDocument()
  })
})
