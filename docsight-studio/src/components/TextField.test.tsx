import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { TextArea, TextField } from './TextField'

describe('TextField', () => {
  it('is labelled by its floating label and takes typing', async () => {
    const onChange = vi.fn()
    render(<TextField label="Folder path" onChange={onChange} />)
    const input = screen.getByLabelText('Folder path')
    expect(input).toHaveRole('textbox')
    await userEvent.type(input, '/srv')
    expect(input).toHaveValue('/srv')
    expect(onChange).toHaveBeenCalledTimes(4)
  })

  it('works as a controlled field', async () => {
    function Controlled() {
      const [value, setValue] = useState('INV-1')
      return <TextField label="Value" value={value} onChange={(event) => setValue(event.target.value.toUpperCase())} />
    }
    render(<Controlled />)
    await userEvent.type(screen.getByLabelText('Value'), 'x')
    expect(screen.getByLabelText('Value')).toHaveValue('INV-1X')
  })

  it('links supporting text as the description', () => {
    render(<TextField label="Value" supportingText="As written: INV-2026-O412" />)
    expect(screen.getByLabelText('Value')).toHaveAccessibleDescription('As written: INV-2026-O412')
    expect(screen.getByLabelText('Value')).not.toHaveAttribute('aria-invalid')
  })

  it('an error marks the field invalid and replaces the supporting text', () => {
    render(<TextField label="Invoice date" supportingText="Day, month, year" error="This is not a date." />)
    const input = screen.getByLabelText('Invoice date')
    expect(input).toBeInvalid()
    expect(input).toHaveAccessibleDescription('This is not a date.')
    expect(screen.queryByText('Day, month, year')).not.toBeInTheDocument()
  })

  it('the compact size keeps the label as the accessible name', () => {
    render(<TextField size="sm" label="Filter records" placeholder="Filter by text" />)
    expect(screen.getByRole('textbox', { name: 'Filter records' })).toHaveAttribute('placeholder', 'Filter by text')
  })

  it('a press on the padding of the box focuses the input', async () => {
    const { container } = render(<TextField label="Value" />)
    await userEvent.pointer({ keys: '[MouseLeft>]', target: container.querySelector('.ds-field__box')! })
    expect(screen.getByLabelText('Value')).toHaveFocus()
  })

  it('can be disabled, and forwards a ref and other input attributes', () => {
    const ref = { current: null as HTMLInputElement | null }
    render(<TextField label="Value" disabled ref={ref} inputMode="decimal" data-autofocus />)
    const input = screen.getByLabelText('Value')
    expect(input).toBeDisabled()
    expect(ref.current).toBe(input)
    expect(input).toHaveAttribute('inputmode', 'decimal')
    expect(input).toHaveAttribute('data-autofocus')
  })
})

describe('TextArea', () => {
  it('is a labelled multi-line text box with the same error behaviour', async () => {
    render(<TextArea label="Request" error="Say what you need." rows={4} />)
    const area = screen.getByLabelText('Request')
    expect(area.tagName).toBe('TEXTAREA')
    expect(area).toHaveAttribute('rows', '4')
    expect(area).toBeInvalid()
    expect(area).toHaveAccessibleDescription('Say what you need.')
    await userEvent.type(area, 'one{Enter}two')
    expect(area).toHaveValue('one\ntwo')
  })
})
