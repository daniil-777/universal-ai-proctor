import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Badge } from './Badge'

describe('Badge', () => {
  it('shows the count for the eye and the label for assistive technology', () => {
    const { container } = render(<Badge count={22} label="22 fields to review" />)
    expect(screen.getByText('22 fields to review')).toHaveClass('visually-hidden')
    expect(screen.getByText('22')).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('.ds-badge')).toBeInTheDocument()
  })

  it('caps large counts', () => {
    render(<Badge count={1280} max={999} label="1280 fields to review" />)
    expect(screen.getByText('999+')).toBeInTheDocument()
  })

  it('disappears at zero, and a dot needs no count', () => {
    const { container, rerender } = render(<Badge count={0} label="Nothing to review" />)
    expect(container.querySelector('.ds-badge')).not.toBeInTheDocument()
    rerender(<Badge dot label="New" />)
    expect(container.querySelector('.ds-badge')).toHaveAttribute('data-dot', 'true')
    expect(screen.getByText('New')).toBeInTheDocument()
  })

  it('pins itself to its child and keeps the child when there is nothing to show', () => {
    const { container, rerender } = render(
      <Badge count={3} label="3 fields to review">
        <span>Review</span>
      </Badge>,
    )
    expect(container.querySelector('.ds-badge-anchor')).toContainElement(screen.getByText('Review'))
    rerender(
      <Badge count={0} label="Nothing">
        <span>Review</span>
      </Badge>,
    )
    expect(screen.getByText('Review')).toBeInTheDocument()
    expect(container.querySelector('.ds-badge')).not.toBeInTheDocument()
  })
})
