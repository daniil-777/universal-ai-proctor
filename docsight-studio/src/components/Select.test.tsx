import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Select, type SelectOption } from './Select'

const options: SelectOption[] = [
  { value: 'misread', label: 'Misread characters' },
  { value: 'wrong_region', label: 'Read from the wrong place' },
  { value: 'wrong_field', label: 'Belongs to another field', disabled: true },
  { value: 'other', label: 'Other' },
]

function Reason({ initial = null, onChange = () => undefined }: { initial?: string | null; onChange?: (value: string) => void }) {
  const [value, setValue] = useState<string | null>(initial)
  return (
    <Select
      label="Reason"
      options={options}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

describe('Select', () => {
  it('is a combobox named by its label and its value', () => {
    render(<Reason initial="misread" />)
    const trigger = screen.getByRole('combobox', { name: 'Reason Misread characters' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('opens on click and selects with a click', async () => {
    const onChange = vi.fn()
    render(<Reason onChange={onChange} />)
    const trigger = screen.getByRole('combobox')
    await userEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('listbox', { name: 'Reason' })
    expect(within(list).getAllByRole('option')).toHaveLength(4)
    await userEvent.click(within(list).getByRole('option', { name: 'Other' }))
    expect(onChange).toHaveBeenCalledWith('other')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(trigger).toHaveTextContent('Other')
    expect(trigger).toHaveFocus()
  })

  it('is fully operable from the keyboard: arrows move, Enter commits, focus stays on the trigger', async () => {
    const onChange = vi.fn()
    render(<Reason initial="misread" onChange={onChange} />)
    const trigger = screen.getByRole('combobox')
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}')
    const active = () => document.getElementById(trigger.getAttribute('aria-activedescendant')!)
    expect(active()).toHaveTextContent('Misread characters')
    await userEvent.keyboard('{ArrowDown}')
    expect(active()).toHaveTextContent('Read from the wrong place')
    // The disabled option is skipped.
    await userEvent.keyboard('{ArrowDown}')
    expect(active()).toHaveTextContent('Other')
    await userEvent.keyboard('{Home}')
    expect(active()).toHaveTextContent('Misread characters')
    await userEvent.keyboard('{End}{Enter}')
    expect(onChange).toHaveBeenCalledWith('other')
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('Esc closes without changing the value', async () => {
    const onChange = vi.fn()
    render(<Reason initial="misread" onChange={onChange} />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('combobox')).toHaveTextContent('Misread characters')
  })

  it('marks the chosen option and never selects a disabled one', async () => {
    const onChange = vi.fn()
    render(<Reason initial="wrong_region" onChange={onChange} />)
    await userEvent.click(screen.getByRole('combobox'))
    expect(screen.getByRole('option', { name: 'Read from the wrong place' })).toHaveAttribute('aria-selected', 'true')
    const disabled = screen.getByRole('option', { name: 'Belongs to another field' })
    expect(disabled).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(disabled)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
  })

  it('type-ahead selects the next option that starts with the typed letter', async () => {
    const onChange = vi.fn()
    render(<Reason initial="misread" onChange={onChange} />)
    await userEvent.tab()
    await userEvent.keyboard('o')
    expect(onChange).toHaveBeenCalledWith('other')
  })

  it('closes when focus leaves', async () => {
    render(
      <>
        <Reason />
        <button type="button">Next</button>
      </>,
    )
    await userEvent.click(screen.getByRole('combobox'))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.tab()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('shows an error as its description and can be disabled', async () => {
    const { rerender } = render(<Select label="Reason" options={options} value={null} onChange={() => undefined} error="Choose a reason first." />)
    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveAttribute('aria-invalid', 'true')
    expect(trigger).toHaveAccessibleDescription('Choose a reason first.')
    rerender(<Select label="Reason" options={options} value={null} onChange={() => undefined} disabled />)
    await userEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('the compact size is named by its label alone', () => {
    render(<Select size="sm" label="Reason" options={options} value="other" onChange={() => undefined} />)
    expect(screen.getByRole('combobox', { name: 'Reason' })).toHaveTextContent('Other')
  })
})
