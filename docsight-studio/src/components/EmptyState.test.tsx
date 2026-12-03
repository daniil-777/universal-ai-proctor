import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Button } from './Button'
import { EmptyState } from './EmptyState'

describe('EmptyState', () => {
  it('says what happened in a heading, what to do next in a sentence, and offers the action', async () => {
    const onOpen = vi.fn()
    render(
      <EmptyState icon="fact_check" title="Nothing to review" actions={<Button onClick={onOpen}>Open results</Button>}>
        No field of this job was flagged or rejected.
      </EmptyState>,
    )
    expect(screen.getByRole('heading', { level: 2, name: 'Nothing to review' })).toBeInTheDocument()
    expect(screen.getByText('No field of this job was flagged or rejected.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open results' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('takes the heading level of the place it is used in', () => {
    render(<EmptyState icon="rule" title="No other readings" headingLevel={4} size="xs" />)
    expect(screen.getByRole('heading', { level: 4, name: 'No other readings' })).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps its icon out of the accessibility tree', () => {
    const { container } = render(<EmptyState icon="cloud_off" title="This could not be loaded" />)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })
})
