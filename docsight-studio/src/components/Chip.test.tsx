import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { AssistChip, FilterChip, InputChip } from './Chip'

describe('AssistChip', () => {
  it('is a button that runs its action', async () => {
    const onClick = vi.fn()
    render(<AssistChip onClick={onClick}>Invoice fields and totals</AssistChip>)
    await userEvent.click(screen.getByRole('button', { name: 'Invoice fields and totals' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('can be disabled', async () => {
    const onClick = vi.fn()
    render(
      <AssistChip disabled onClick={onClick}>
        Later
      </AssistChip>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('FilterChip', () => {
  function Words() {
    const [on, setOn] = useState(false)
    return (
      <FilterChip icon="flag" selected={on} onSelectedChange={setOn}>
        Flagged
      </FilterChip>
    )
  }

  it('toggles, reports its state, and shows a check mark when on: not colour alone', async () => {
    render(<Words />)
    const chip = screen.getByRole('button', { name: 'Flagged' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    expect(chip.querySelector('[data-icon="flag"]')).toBeInTheDocument()
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(chip.querySelector('[data-icon="check"]')).toBeInTheDocument()
    await userEvent.keyboard(' ')
    expect(chip).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('InputChip', () => {
  it('names its remove button after the item', async () => {
    const onRemove = vi.fn()
    render(
      <InputChip icon="picture_as_pdf" onRemove={onRemove}>
        invoice_07.pdf
      </InputChip>,
    )
    expect(screen.getByText('invoice_07.pdf')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove invoice_07.pdf' }))
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('has no button when it cannot be removed', () => {
    render(<InputChip>scan_0113.jpg</InputChip>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
