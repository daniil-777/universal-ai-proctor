import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ConfidenceBar } from './ConfidenceBar'

describe('ConfidenceBar', () => {
  it('is a meter from 0 to 1 whose text value is the percentage', () => {
    const { container } = render(<ConfidenceBar value={0.71} showValue />)
    const meter = screen.getByRole('meter', { name: 'Confidence' })
    expect(meter).toHaveAttribute('aria-valuenow', '0.71')
    expect(meter).toHaveAttribute('aria-valuemin', '0')
    expect(meter).toHaveAttribute('aria-valuemax', '1')
    expect(meter).toHaveAttribute('aria-valuetext', '71%')
    expect(container.querySelector('.ds-confidence__fill')).toHaveStyle({ width: '71%' })
    expect(screen.getByText('71%')).toBeInTheDocument()
  })

  it('clamps scores outside 0..1', () => {
    const { rerender } = render(<ConfidenceBar value={1.4} />)
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '1')
    rerender(<ConfidenceBar value={-0.2} />)
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '0')
  })

  it('says so when there is no score, instead of drawing zero', () => {
    const { container } = render(<ConfidenceBar value={null} showValue />)
    const meter = screen.getByRole('meter')
    expect(meter).not.toHaveAttribute('aria-valuenow')
    expect(meter).toHaveAttribute('aria-valuetext', 'No score')
    expect(container.querySelector('.ds-confidence__fill')).not.toBeInTheDocument()
  })

  it('takes its colour from the status the service decided, never from a threshold of its own', () => {
    const { rerender } = render(<ConfidenceBar value={0.99} tone="error" />)
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'error')
    rerender(<ConfidenceBar value={0.2} />)
    expect(screen.getByRole('meter')).not.toHaveAttribute('data-tone')
  })

  it('can be named for what it measures', () => {
    render(<ConfidenceBar value={0.5} label="Confidence of total" />)
    expect(screen.getByRole('meter', { name: 'Confidence of total' })).toBeInTheDocument()
  })
})
