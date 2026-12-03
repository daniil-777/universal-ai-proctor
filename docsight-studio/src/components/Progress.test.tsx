import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { CircularProgress, LinearProgress } from './Progress'

describe('LinearProgress', () => {
  it('reports a value as a percentage and draws it', () => {
    const { container } = render(<LinearProgress value={0.62} label="Review progress" />)
    const bar = screen.getByRole('progressbar', { name: 'Review progress' })
    expect(bar).toHaveAttribute('aria-valuenow', '62')
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
    expect(container.querySelector('.ds-linear__bar')).toHaveStyle({ width: '62%' })
  })

  it('clamps values outside 0..1', () => {
    const { rerender } = render(<LinearProgress value={1.7} label="x" />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    rerender(<LinearProgress value={-3} label="x" />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
  })

  it('without a value it is indeterminate: no value is claimed', () => {
    render(<LinearProgress label="Transcribing" />)
    const bar = screen.getByRole('progressbar', { name: 'Transcribing' })
    expect(bar).not.toHaveAttribute('aria-valuenow')
    expect(bar).toHaveAttribute('data-indeterminate', 'true')
  })

  it('keeps moving under reduced motion: it is marked as motion that carries meaning', () => {
    const { container } = render(<LinearProgress label="Transcribing" />)
    expect(container.querySelector('[data-essential-motion]')).toBeInTheDocument()
  })
})

describe('CircularProgress', () => {
  it('reports a value and draws the matching arc', () => {
    const { container } = render(<CircularProgress value={0.25} size={40} label="Downloading" />)
    const ring = screen.getByRole('progressbar', { name: 'Downloading' })
    expect(ring).toHaveAttribute('aria-valuenow', '25')
    const arc = container.querySelector('.ds-circular__arc')!
    const length = Number(arc.getAttribute('stroke-dasharray'))
    expect(Number(arc.getAttribute('stroke-dashoffset'))).toBeCloseTo(length * 0.75, 6)
  })

  it('is indeterminate without a value, at any size', () => {
    render(<CircularProgress size={22} label="Loading" />)
    const ring = screen.getByRole('progressbar', { name: 'Loading' })
    expect(ring).not.toHaveAttribute('aria-valuenow')
    expect(ring).toHaveAttribute('width', '22')
    expect(ring).toHaveAttribute('data-indeterminate', 'true')
  })
})
