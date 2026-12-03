import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { SegmentedButton, type Segment } from './SegmentedButton'

const levels: Segment[] = [
  { value: '0', label: 'L0' },
  { value: '1', label: 'L1' },
  { value: '2', label: 'L2', disabled: true },
  { value: '3', label: 'L3' },
]

function Levels({ onChange = () => undefined }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('1')
  return (
    <SegmentedButton
      label="Highest cascade level"
      options={levels}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

describe('SegmentedButton', () => {
  it('is a radio group with exactly one choice checked', () => {
    render(<Levels />)
    expect(screen.getByRole('radiogroup', { name: 'Highest cascade level' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false'])
  })

  it('selects on click', async () => {
    const onChange = vi.fn()
    render(<Levels onChange={onChange} />)
    await userEvent.click(screen.getByRole('radio', { name: 'L3' }))
    expect(onChange).toHaveBeenCalledWith('3')
    expect(screen.getByRole('radio', { name: 'L3' })).toBeChecked()
  })

  it('takes one tab stop; arrows move and select, skip disabled choices and wrap', async () => {
    render(
      <>
        <Levels />
        <button type="button">After</button>
      </>,
    )
    await userEvent.tab()
    expect(screen.getByRole('radio', { name: 'L1' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'L3' })).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'L3' })).toBeChecked()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'L0' })).toBeChecked()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('radio', { name: 'L3' })).toBeChecked()
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('radio', { name: 'L0' })).toBeChecked()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('radio', { name: 'L3' })).toBeChecked()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus()
  })

  it('an icon-only choice keeps its label as the accessible name', () => {
    render(
      <SegmentedButton
        label="Theme"
        value="dark"
        onChange={() => undefined}
        options={[
          { value: 'light', label: 'Light', icon: 'light_mode', iconOnly: true },
          { value: 'dark', label: 'Dark', icon: 'dark_mode', iconOnly: true },
        ]}
      />,
    )
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Light' })).not.toHaveTextContent('Light')
  })
})
