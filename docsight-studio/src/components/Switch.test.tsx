import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Switch } from './Switch'

function Remote({ onChange = () => undefined }: { onChange?: (value: boolean) => void }) {
  const [on, setOn] = useState(false)
  return (
    <Switch
      checked={on}
      label="Allow remote engines"
      onChange={(value) => {
        setOn(value)
        onChange(value)
      }}
    />
  )
}

describe('Switch', () => {
  it('is a switch named by its label that toggles on click', async () => {
    const onChange = vi.fn()
    render(<Remote onChange={onChange} />)
    const control = screen.getByRole('switch', { name: 'Allow remote engines' })
    expect(control).not.toBeChecked()
    await userEvent.click(control)
    expect(control).toBeChecked()
    expect(onChange).toHaveBeenLastCalledWith(true)
  })

  it('toggles from the keyboard and from its label', async () => {
    render(<Remote />)
    const control = screen.getByRole('switch')
    await userEvent.tab()
    expect(control).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(control).toBeChecked()
    await userEvent.keyboard('{Enter}')
    expect(control).not.toBeChecked()
    await userEvent.click(screen.getByText('Allow remote engines'))
    expect(control).toBeChecked()
  })

  it('without a visible label it takes aria-label, and does nothing when disabled', async () => {
    const onChange = vi.fn()
    render(<Switch checked={false} onChange={onChange} aria-label="Dense rows" disabled />)
    const control = screen.getByRole('switch', { name: 'Dense rows' })
    expect(control).toBeDisabled()
    await userEvent.click(control)
    expect(onChange).not.toHaveBeenCalled()
  })
})
