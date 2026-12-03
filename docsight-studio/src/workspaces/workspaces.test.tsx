import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { renderApp, resetStores, setMockState, stubLayout } from '@/test/render'

let layout: { restore: () => void }
beforeAll(() => {
  layout = stubLayout(1200, 700)
})
afterAll(() => layout.restore())
beforeEach(() => {
  resetStores()
  setMockState('ok')
})

const h1 = (name: string) => screen.findByRole('heading', { level: 1, name })

describe('Ask', () => {
  it('is real UI: the request field, the profile picker and the examples', async () => {
    renderApp('/ask')
    await h1('What do you want from these documents?')
    expect(screen.getByRole('textbox', { name: 'What do you want from these documents?' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^(Convert to Markdown|Invoice fields and totals|Reconcile bank statements|Short termination notice|Summarise lab notebook|Reaction schemes as SMILES|Drawing title blocks|Process diagram to steps|Sort by type, find gaps|Compare plan versions)$/ })).toHaveLength(10)
    const profiles = await screen.findByRole('radiogroup', { name: 'Profile' })
    const radios = within(profiles).getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('data-profile'))).toEqual(['auto', 'lite', 'standard', 'max', 'cloud'])
    expect(radios[0]).toBeChecked()
  })

  it('says why a profile is unavailable and does not let it be chosen', async () => {
    renderApp('/ask')
    const profiles = await screen.findByRole('radiogroup', { name: 'Profile' })
    const max = within(profiles).getByRole('radio', { name: /^Max/ })
    expect(max).toHaveAttribute('aria-disabled', 'true')
    expect(max).toHaveTextContent('Not available. No model server with a document VLM and an LLM is reachable.')
    await userEvent.click(max)
    expect(max).not.toBeChecked()
    await userEvent.click(within(profiles).getByRole('radio', { name: /^Lite/ }))
    expect(within(profiles).getByRole('radio', { name: /^Lite/ })).toBeChecked()
    // Arrow keys move the choice and skip what is unavailable.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(within(profiles).getByRole('radio', { name: /^Auto/ })).toBeChecked()
  })

  it('shows the plan before anything runs: summary, fields, the planner\'s question, and Run, Edit, Cancel', async () => {
    renderApp('/ask')
    await h1('What do you want from these documents?')
    await userEvent.click(screen.getByRole('button', { name: 'Invoice fields and totals' }))
    await userEvent.click(screen.getByRole('button', { name: 'Plan' }))
    const plan = await screen.findByRole('region', { name: 'Plan' })
    expect(within(plan).getByText('Extract')).toBeInTheDocument()
    expect(within(plan).getByText('7 fields to extract')).toBeInTheDocument()
    expect(within(plan).getAllByRole('row')).toHaveLength(8)
    expect(within(plan).getByText('finance.net_plus_vat_equals_total')).toBeInTheDocument()
    expect(within(plan).getByRole('status')).toHaveTextContent('The planner has a question')
    expect(within(plan).getByText('Free, local')).toBeInTheDocument()

    await userEvent.click(within(plan).getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('This is sample data, so no job was started.')).toBeInTheDocument()
    await userEvent.click(within(plan).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('region', { name: 'Plan' })).not.toBeInTheDocument()
  })

  it('reports a plan that could not be made, with a way to try again', async () => {
    renderApp('/ask')
    await h1('What do you want from these documents?')
    await screen.findByRole('radiogroup', { name: 'Profile' })
    await userEvent.click(screen.getByRole('button', { name: 'Convert to Markdown' }))
    setMockState('error')
    await userEvent.click(screen.getByRole('button', { name: 'Plan' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The plan could not be made')
    expect(alert).toHaveTextContent('The docsight service did not answer.')
    setMockState('ok')
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Plan' })).toBeInTheDocument()
  })

  it('keeps the advanced settings out of the way until asked for', async () => {
    renderApp('/ask')
    await h1('What do you want from these documents?')
    const advanced = screen.getByRole('button', { name: 'Advanced' })
    expect(advanced).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('switch', { name: 'Allow remote engines' })).not.toBeInTheDocument()
    await userEvent.click(advanced)
    expect(advanced).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('switch', { name: 'Allow remote engines' })).not.toBeChecked()
    expect(within(screen.getByRole('radiogroup', { name: 'Highest cascade level' })).getByRole('radio', { name: 'L3' })).toBeChecked()
  })
})

describe('Inspect', () => {
  it('lays out the debugger: documents, the page, the timeline and the selection', async () => {
    renderApp('/inspect')
    await h1('Inspect')
    const documents = await screen.findByRole('region', { name: 'Documents' })
    expect(await within(documents).findByRole('button', { name: /invoice_07\.pdf/ })).toBeInTheDocument()
    expect(await screen.findByRole('group', { name: 'invoice_07.pdf, page 1 of 3' })).toBeInTheDocument()
    const timeline = screen.getByRole('region', { name: 'Timeline' })
    await waitFor(() => expect(within(timeline).getAllByRole('listitem').length).toBeGreaterThanOrEqual(7))
    expect(timeline).toHaveTextContent('pdf.pdfium')
    expect(timeline).toHaveTextContent('Digital page: nothing to enhance.')
    expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('Nothing selected')
    expect(screen.getAllByRole('separator')).toHaveLength(3)
  })

  it('selecting an element shows it in the selection pane, with output, alternatives, decisions and raw JSON', async () => {
    renderApp('/inspect')
    await h1('Inspect')
    const viewer = await screen.findByRole('group', { name: 'invoice_07.pdf, page 1 of 3' })
    await screen.findByRole('img', { name: 'invoice_07.pdf, page 1 of 3' })
    viewer.focus()
    // The first element in reading order is the logo, the second the supplier's name.
    await userEvent.keyboard(']]')
    const selection = screen.getByRole('region', { name: 'Selection' })
    await waitFor(() => expect(selection).toHaveTextContent('p0001-e002'))
    expect(selection).toHaveTextContent('Title or heading')
    expect(selection).toHaveTextContent('pdf.pdfium')
    expect(within(selection).getByRole('tabpanel')).toHaveTextContent('Alpenglow Logistik AG')

    await userEvent.click(within(selection).getByRole('tab', { name: /Decisions/ }))
    expect(await within(selection).findByText(/The text layer agrees with a quick OCR sample/)).toBeInTheDocument()
    expect(within(selection).getByText('route.read.native')).toBeInTheDocument()

    await userEvent.click(within(selection).getByRole('tab', { name: 'Raw JSON' }))
    expect(within(selection).getByRole('list', { name: 'Raw JSON' })).toHaveTextContent('"p0001-e002"')

    await userEvent.click(within(selection).getByRole('tab', { name: 'Model call' }))
    expect(within(selection).getByRole('heading', { name: 'No model was called' })).toBeInTheDocument()
  })

  it('opens another page from the tree and from the keyboard, and keeps it in the address', async () => {
    const { router } = renderApp('/inspect')
    await h1('Inspect')
    const documents = await screen.findByRole('region', { name: 'Documents' })
    await userEvent.click(await within(documents).findByRole('button', { name: /^Page 3/ }))
    expect(await screen.findByRole('group', { name: 'invoice_07.pdf, page 3 of 3' })).toBeInTheDocument()
    expect(router.state.location.search).toContain('page=3')
    expect(within(documents).getByRole('button', { name: /^Page 3/ })).toHaveAttribute('aria-current', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(await screen.findByRole('group', { name: 'invoice_07.pdf, page 2 of 3' })).toBeInTheDocument()
    // The second page of this document has a failed stage; the timeline says so in words.
    const timeline = screen.getByRole('region', { name: 'Timeline' })
    expect(await within(timeline).findByRole('img', { name: 'Failed' })).toBeInTheDocument()
  })

  it('a scan shows the escalation, the model call behind it, and both page images', async () => {
    renderApp('/inspect')
    await h1('Inspect')
    const documents = await screen.findByRole('region', { name: 'Documents' })
    await userEvent.click(await within(documents).findByRole('button', { name: /scan_0113\.jpg/ }))
    await screen.findByRole('group', { name: 'scan_0113.jpg, page 1 of 1' })
    const timeline = screen.getByRole('region', { name: 'Timeline' })
    expect(await within(timeline).findByText(/mean OCR confidence 0\.62 is below 0\.85/)).toBeInTheDocument()

    const selection = screen.getByRole('region', { name: 'Selection' })
    await userEvent.click(within(selection).getByRole('tab', { name: 'Model call' }))
    expect(await within(selection).findByText('Prompt, as sent')).toBeInTheDocument()
    expect(selection).toHaveTextContent('granite-docling-258m')

    const variant = screen.getByRole('radiogroup', { name: 'Page image' })
    const pageImage = () => screen.getByRole<HTMLImageElement>('img', { name: 'scan_0113.jpg, page 1 of 1' })
    const working = pageImage().src
    await userEvent.click(within(variant).getByRole('radio', { name: 'Original' }))
    await waitFor(() => expect(pageImage().src).not.toBe(working))
  })

  it('filters the tree to what needs attention', async () => {
    renderApp('/inspect')
    const documents = await screen.findByRole('region', { name: 'Documents' })
    await within(documents).findByRole('button', { name: /invoice_07\.pdf/ })
    await userEvent.click(within(documents).getByRole('button', { name: /Needs attention/ }))
    await waitFor(() => expect(within(documents).queryByRole('button', { name: /invoice_08\.pdf/ })).not.toBeInTheDocument())
    expect(within(documents).getByRole('button', { name: /invoice_07\.pdf/ })).toBeInTheDocument()
  })

})

describe('Results', () => {
  it('shows one row per record and one column per field, with status in every cell', async () => {
    renderApp('/results')
    await h1('Results')
    const grid = await screen.findByRole('grid', { name: 'Extracted records' })
    expect(within(grid).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Document', 'invoice_number', 'invoice_date', 'supplier', 'vat_number', 'net', 'vat', 'total'])
    expect(Number(grid.getAttribute('aria-rowcount'))).toBeGreaterThan(150)
    const firstRow = within(grid).getAllByRole('row')[1]!
    expect(firstRow).toHaveTextContent('invoice_07.pdf')
    expect(within(firstRow).getByRole('img', { name: 'Rejected' })).toBeInTheDocument()
    expect(within(firstRow).getAllByRole('meter').length).toBeGreaterThanOrEqual(6)
  })

  it('opens the evidence of a cell: the value, its checks, the quote and the page', async () => {
    renderApp('/results')
    const grid = await screen.findByRole('grid', { name: 'Extracted records' })
    const firstRow = within(grid).getAllByRole('row')[1]!
    await userEvent.click(within(firstRow).getAllByRole('gridcell')[7]!)
    const panel = await screen.findByRole('complementary', { name: 'Evidence for total' })
    expect(panel).toHaveTextContent('Rejected')
    expect(panel).toHaveTextContent('Net 12\'415.00 plus VAT 1\'005.62 is 13\'420.62, but the document says 13\'384.62.')
    expect(within(panel).getByRole('img', { name: 'Failed' })).toBeInTheDocument()
    expect(panel).toHaveTextContent('“CHF 13\'384.62”')
    expect(await within(panel).findByRole('group', { name: 'invoice_07.pdf, page 1, evidence' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Open in Inspect' })).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'Close evidence' }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('keeps the sorting of the grid when evidence is opened and closed', async () => {
    renderApp('/results')
    const grid = await screen.findByRole('grid', { name: 'Extracted records' })
    const supplier = within(grid).getByRole('columnheader', { name: 'supplier' })
    await userEvent.click(supplier)
    expect(supplier).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.click(within(within(grid).getAllByRole('row')[1]!).getAllByRole('gridcell')[3]!)
    await screen.findByRole('complementary', { name: 'Evidence for supplier' })
    expect(within(screen.getByRole('grid')).getByRole('columnheader', { name: 'supplier' })).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.click(screen.getByRole('button', { name: 'Close evidence' }))
    expect(within(screen.getByRole('grid')).getByRole('columnheader', { name: 'supplier' })).toHaveAttribute('aria-sort', 'ascending')
  })

  it('filters by field status and by text, and says so when nothing matches', async () => {
    renderApp('/results')
    const grid = await screen.findByRole('grid', { name: 'Extracted records' })
    const all = Number(grid.getAttribute('aria-rowcount'))
    const filters = screen.getByRole('group', { name: 'Filter by field status' })
    await userEvent.click(within(filters).getByRole('button', { name: /^Rejected/ }))
    const rejected = Number(grid.getAttribute('aria-rowcount'))
    expect(rejected).toBeLessThan(all)
    expect(rejected).toBeGreaterThan(1)
    expect(screen.getByText(new RegExp(`^${rejected - 1} of ${all - 1} records$`))).toBeInTheDocument()

    await userEvent.type(screen.getByRole('textbox', { name: 'Filter records' }), 'no-such-supplier')
    expect(await screen.findByRole('heading', { name: 'No record matches' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(Number(screen.getByRole('grid').getAttribute('aria-rowcount'))).toBe(all))
  })

  it('takes its text filter from the address, as the search field sets it', async () => {
    renderApp('/results?q=Alpenglow')
    const grid = await screen.findByRole('grid', { name: 'Extracted records' })
    expect(screen.getByRole('textbox', { name: 'Filter records' })).toHaveValue('Alpenglow')
    await waitFor(() => expect(within(grid).getAllByRole('row')[1]).toHaveTextContent('Alpenglow Logistik AG'))
  })

  it('offers every export format, and is honest that sample data cannot be exported', async () => {
    renderApp('/results')
    await screen.findByRole('grid', { name: 'Extracted records' })
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(within(screen.getByRole('menu', { name: 'Export' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['JSON', 'CSV', 'Excel (XLSX)', 'Markdown', 'HTML'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'CSV' }))
    expect(await screen.findByText('Exports need a running docsight service. This is sample data.')).toBeInTheDocument()
  })
})

describe('Review', () => {
  it('lays out the queue, the page and the decision, with progress and keyboard hints', async () => {
    renderApp('/review')
    await h1('Review')
    const queue = await screen.findByRole('region', { name: 'Queue' })
    const items = within(queue).getAllByRole('button')
    expect(items.length).toBeGreaterThan(5)
    expect(items[0]).toHaveAttribute('aria-current', 'true')
    expect(items[0]).toHaveTextContent('total')
    expect(screen.getByRole('progressbar', { name: 'Review progress' })).toBeInTheDocument()
    const decision = screen.getByRole('region', { name: 'Decision' })
    expect(within(decision).getByRole('alert')).toHaveTextContent('but the document says')
    const hints = screen.getByRole('group', { name: 'Keyboard shortcuts for review' })
    expect([...hints.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual(['A', 'C', 'N', 'D', 'J', 'K', 'E'])
  })

  it('accepting moves to the next item, updates the progress, and can be undone', async () => {
    renderApp('/review')
    const queue = await screen.findByRole('region', { name: 'Queue' })
    const before = within(queue).getAllByRole('button').length
    const first = within(queue).getAllByRole('button')[0]!.textContent
    expect(screen.getByText(`9 of ${before + 9} reviewed`)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(within(queue).getAllByRole('button')).toHaveLength(before - 1)
    expect(screen.getByText(`10 of ${before + 9} reviewed`)).toBeInTheDocument()
    expect(within(queue).getAllByRole('button')[0]!.textContent).not.toBe(first)

    await userEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' }))
    expect(within(queue).getAllByRole('button')).toHaveLength(before)
    expect(within(queue).getAllByRole('button')[0]).toHaveAttribute('aria-current', 'true')
    expect(within(queue).getAllByRole('button')[0]!.textContent).toBe(first)
  })

  it('is driven from the keyboard: A accepts, J and K move, and typing in a field is left alone', async () => {
    renderApp('/review')
    const queue = await screen.findByRole('region', { name: 'Queue' })
    const before = within(queue).getAllByRole('button').length
    await userEvent.keyboard('j')
    expect(within(queue).getAllByRole('button')[1]).toHaveAttribute('aria-current', 'true')
    await userEvent.keyboard('k')
    expect(within(queue).getAllByRole('button')[0]).toHaveAttribute('aria-current', 'true')
    await userEvent.keyboard('a')
    expect(within(queue).getAllByRole('button')).toHaveLength(before - 1)

    const value = screen.getByRole('textbox', { name: /^Value/ })
    await userEvent.click(value)
    await userEvent.keyboard('a')
    expect(within(queue).getAllByRole('button')).toHaveLength(before - 1)
    expect(value).toHaveDisplayValue(/a$/)
  })

  it('a correction needs a changed value and a reason code', async () => {
    renderApp('/review')
    const queue = await screen.findByRole('region', { name: 'Queue' })
    const before = within(queue).getAllByRole('button').length
    const decision = screen.getByRole('region', { name: 'Decision' })

    // C with nothing changed puts the cursor in the value field.
    await userEvent.keyboard('c')
    const value = within(decision).getByRole('textbox', { name: /^Value/ })
    expect(value).toHaveFocus()
    await userEvent.clear(value)
    await userEvent.type(value, '13420.62')
    expect(within(decision).getByRole('button', { name: 'Accept' })).toBeDisabled()

    await userEvent.click(within(decision).getByRole('button', { name: 'Save correction' }))
    expect(within(decision).getByRole('combobox', { name: /Reason/ })).toHaveAccessibleDescription('Choose a reason first.')
    expect(within(queue).getAllByRole('button')).toHaveLength(before)

    await userEvent.click(within(decision).getByRole('combobox', { name: /Reason/ }))
    await userEvent.click(screen.getByRole('option', { name: 'The document itself is wrong' }))
    await userEvent.click(within(decision).getByRole('button', { name: 'Save correction' }))
    expect(within(queue).getAllByRole('button')).toHaveLength(before - 1)
    expect(await screen.findByText('Corrected total.')).toBeInTheDocument()
  })

  it('"not in document" needs a reason too', async () => {
    renderApp('/review')
    const queue = await screen.findByRole('region', { name: 'Queue' })
    const before = within(queue).getAllByRole('button').length
    await userEvent.keyboard('n')
    expect(screen.getByRole('combobox', { name: /Reason/ })).toHaveAccessibleDescription('Choose a reason first.')
    expect(within(queue).getAllByRole('button')).toHaveLength(before)
  })

  it('the draw tool arms the page for a new evidence box', async () => {
    renderApp('/review')
    await screen.findByRole('region', { name: 'Queue' })
    const draw = screen.getAllByRole('button', { name: 'Draw box' })[0]!
    expect(draw).toHaveAttribute('aria-pressed', 'false')
    await userEvent.keyboard('d')
    expect(screen.getAllByRole('button', { name: /Drag on the page|Draw box/ })[0]).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('Pipelines', () => {
  it('says honestly that the constructor is not built yet, and where to go instead', async () => {
    renderApp('/pipelines')
    await h1('Pipelines')
    expect(screen.getByRole('heading', { level: 2, name: 'The pipeline constructor is not built yet' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent('It arrives with milestone M14')
    expect(screen.getByRole('button', { name: 'See the stages in Inspect' })).toBeInTheDocument()
  })
})

describe('Loading, error and empty states', () => {
  it.each([
    ['/inspect', 'Inspect'],
    ['/results', 'Results'],
    ['/review', 'Review'],
  ])('%s says what happened when the service does not answer, and recovers on retry', async (route) => {
    setMockState('error')
    renderApp(route)
    expect(await screen.findByRole('heading', { name: 'This could not be loaded' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent('The docsight service did not answer. Check that it is running, then try again.')
    setMockState('ok')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'This could not be loaded' })).not.toBeInTheDocument())
  })

  it.each(['/inspect', '/results', '/review'])('%s announces loading while it waits', async (route) => {
    setMockState('loading')
    renderApp(route)
    const status = await within(screen.getByRole('main')).findByRole('status')
    expect(status).toHaveAttribute('aria-busy', 'true')
    expect(status.textContent).toMatch(/Loading/)
  })

  it.each(['/inspect', '/results', '/review'])('%s points at Ask when there is no job at all', async (route) => {
    setMockState('empty')
    renderApp(route)
    expect(await screen.findByRole('heading', { name: 'No job is open' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New job' })).toBeInTheDocument()
  })

  it('a job without documents says so, with the next step', async () => {
    renderApp('/inspect')
    await h1('Inspect')
    await userEvent.click(await screen.findByRole('button', { name: /Switch job/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: /onboarding-q1/ }))
    expect(await screen.findByRole('heading', { name: 'Nothing here yet' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent('The job “onboarding-q1” has no documents to show.')
    expect(screen.getByRole('button', { name: 'Add documents' })).toBeInTheDocument()
  })

  it('an empty review queue is not an error', async () => {
    renderApp('/review')
    await h1('Review')
    await userEvent.click(await screen.findByRole('button', { name: /Switch job/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: /drawings-rev-c/ }))
    expect(await screen.findByRole('heading', { name: 'Nothing to review' })).toBeInTheDocument()
  })
})
