import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { List, ListItem } from './List'

describe('List', () => {
  it('is a list of items; a row with an action is a button, a row without is not', async () => {
    const onOpen = vi.fn()
    render(
      <List aria-label="Documents">
        <ListItem icon="picture_as_pdf" headline="invoice_07.pdf" supporting="3 pages" trailing="flagged" onClick={onOpen} />
        <ListItem headline="Summary" />
      </List>,
    )
    const list = screen.getByRole('list', { name: 'Documents' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(list).getAllByRole('button')).toHaveLength(1)
    const row = screen.getByRole('button', { name: /invoice_07\.pdf/ })
    expect(row).toHaveTextContent('3 pages')
    expect(row).toHaveTextContent('flagged')
    await userEvent.click(row)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('marks the current row and can be driven from the keyboard', async () => {
    const onOpen = vi.fn()
    render(
      <List dense>
        <ListItem headline="Page 1" onClick={() => undefined} />
        <ListItem headline="Page 2" selected onClick={onOpen} />
      </List>,
    )
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Page 1' })).not.toHaveAttribute('aria-current')
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('a disabled row cannot be activated', async () => {
    const onOpen = vi.fn()
    render(
      <List>
        <ListItem headline="Locked" disabled onClick={onOpen} />
      </List>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Locked' }))
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('indents tree levels', () => {
    render(
      <List>
        <ListItem headline="Page 3" indent={1} onClick={() => undefined} />
      </List>,
    )
    expect(screen.getByRole('button', { name: 'Page 3' })).toHaveStyle({ paddingLeft: '32px' })
  })
})
