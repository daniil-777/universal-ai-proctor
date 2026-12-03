import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Checkbox } from './Checkbox'

function Layer({ onChange = () => undefined }: { onChange?: (value: boolean) => void }) {
  const [on, setOn] = useState(false)
  return (
    <Checkbox
      checked={on}
      label="Words"
      onChange={(value) => {
        setOn(value)
        onChange(value)
      }}
    />
  )
}

describe('Checkbox', () => {
  it('is a native checkbox named by its label; click, label and Space all toggle it', async () => {
    const onChange = vi.fn()
    render(<Layer onChange={onChange} />)
    const box = screen.getByRole('checkbox', { name: 'Words' })
    await userEvent.click(box)
    expect(box).toBeChecked()
    expect(onChange).toHaveBeenLastCalledWith(true)
    await userEvent.click(screen.getByText('Words'))
    expect(box).not.toBeChecked()
    box.focus()
    await userEvent.keyboard(' ')
    expect(box).toBeChecked()
  })

  it('shows the mixed state', () => {
    const { rerender } = render(<Checkbox checked={false} indeterminate label="Layers" onChange={() => undefined} />)
    expect(screen.getByRole('checkbox', { name: 'Layers' })).toBePartiallyChecked()
    rerender(<Checkbox checked={false} label="Layers" onChange={() => undefined} />)
    expect(screen.getByRole('checkbox', { name: 'Layers' })).not.toBePartiallyChecked()
  })

  it('does nothing when disabled and reports an invalid state', async () => {
    const onChange = vi.fn()
    render(
      <>
        <Checkbox checked={false} label="Locked" disabled onChange={onChange} />
        <Checkbox checked={false} label="Required" invalid onChange={onChange} />
      </>,
    )
    await userEvent.click(screen.getByRole('checkbox', { name: 'Locked' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: 'Required' })).toBeInvalid()
  })
})
