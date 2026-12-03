import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Skeleton, SkeletonGroup } from './Skeleton'

describe('Skeleton', () => {
  it('is decoration with the size of what it stands for', () => {
    const { container } = render(<Skeleton width={120} height={32} shape="pill" />)
    const block = container.firstElementChild!
    expect(block).toHaveAttribute('aria-hidden', 'true')
    expect(block).toHaveStyle({ width: '120px', height: '32px' })
    expect(block).toHaveAttribute('data-shape', 'pill')
  })

  it('a group announces loading once, whatever it contains', () => {
    render(
      <SkeletonGroup label="Loading results">
        <Skeleton />
        <Skeleton />
        <Skeleton />
      </SkeletonGroup>,
    )
    const group = screen.getByRole('status')
    expect(group).toHaveTextContent('Loading results')
    expect(group).toHaveAttribute('aria-busy', 'true')
    expect(group.querySelectorAll('.ds-skeleton')).toHaveLength(3)
  })
})
