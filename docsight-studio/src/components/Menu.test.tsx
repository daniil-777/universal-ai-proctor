import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Button } from './Button'
import { Menu, MenuDivider, MenuHeading, MenuItem } from './Menu'

function Export({ onSelect = () => undefined, theme = 'system' }: { onSelect?: (value: string) => void; theme?: string }) {
  return (
    <>
      <Menu label="Export" trigger={(props) => <Button {...props}>Export</Button>}>
        <MenuHeading>Format</MenuHeading>
        <MenuItem onSelect={() => onSelect('json')}>JSON</MenuItem>
        <MenuItem onSelect={() => onSelect('csv')}>CSV</MenuItem>
        <MenuItem disabled onSelect={() => onSelect('md')}>
          Markdown
        </MenuItem>
        <MenuDivider />
        <MenuItem checked={theme === 'light'} onSelect={() => onSelect('light')}>
          Light
        </MenuItem>
        <MenuItem checked={theme === 'system'} onSelect={() => onSelect('system')}>
          System
        </MenuItem>
      </Menu>
      <button type="button">Elsewhere</button>
    </>
  )
}

describe('Menu', () => {
  it('opens from its button, which says so, and moves focus to the first item', async () => {
    render(<Export theme="none" />)
    const trigger = screen.getByRole('button', { name: 'Export' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('menu', { name: 'Export' })
    expect(trigger).toHaveAttribute('aria-controls', menu.id)
    expect(within(menu).getByRole('menuitem', { name: 'JSON' })).toHaveFocus()
  })

  it('opens on the chosen item when there is one', async () => {
    render(<Export theme="system" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveFocus()
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toBeChecked()
    expect(screen.getByRole('menuitemradio', { name: 'Light' })).not.toBeChecked()
  })

  it('arrows move through enabled items and wrap; Home and End jump', async () => {
    render(<Export theme="none" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'CSV' })).toHaveFocus()
    // Markdown is disabled and is skipped.
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitemradio', { name: 'Light' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'JSON' })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('menuitem', { name: 'JSON' })).toHaveFocus()
  })

  it('type-ahead jumps to an item by its first letter', async () => {
    render(<Export theme="none" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.keyboard('s')
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveFocus()
  })

  it('choosing an item runs it, closes the menu and returns focus to the button', async () => {
    const onSelect = vi.fn()
    render(<Export onSelect={onSelect} theme="none" />)
    const trigger = screen.getByRole('button', { name: 'Export' })
    await userEvent.click(trigger)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onSelect).toHaveBeenCalledWith('csv')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('a disabled item does nothing and leaves the menu open', async () => {
    const onSelect = vi.fn()
    render(<Export onSelect={onSelect} />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Markdown' }))
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('Esc closes and returns focus; a press outside closes', async () => {
    render(<Export />)
    const trigger = screen.getByRole('button', { name: 'Export' })
    await userEvent.click(trigger)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    await userEvent.click(trigger)
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('opens from the keyboard: ArrowDown on the first item, ArrowUp on the last', async () => {
    render(<Export theme="none" />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'JSON' })).toHaveFocus()
    await userEvent.keyboard('{Escape}{ArrowUp}')
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveFocus()
  })
})
