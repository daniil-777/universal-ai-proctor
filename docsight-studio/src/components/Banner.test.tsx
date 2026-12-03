import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Banner } from './Banner'
import { Button } from './Button'

describe('Banner', () => {
  it('errors and warnings interrupt; information and success are announced politely', () => {
    const { rerender } = render(<Banner tone="error">The service did not answer.</Banner>)
    expect(screen.getByRole('alert')).toHaveTextContent('The service did not answer.')
    rerender(<Banner tone="warning">27 fields need review.</Banner>)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    rerender(<Banner tone="info">The planner has a question.</Banner>)
    expect(screen.getByRole('status')).toHaveTextContent('The planner has a question.')
    rerender(<Banner tone="success">The queue is clear.</Banner>)
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('carries a distinct icon per tone, so the tone is not colour alone', () => {
    const icons = (['info', 'success', 'warning', 'error'] as const).map((tone) => {
      const { container, unmount } = render(<Banner tone={tone}>Text</Banner>)
      const icon = container.querySelector('[data-icon]')!.getAttribute('data-icon')
      unmount()
      return icon
    })
    expect(new Set(icons).size).toBe(4)
  })

  it('shows a title, actions and a dismiss button', async () => {
    const onRetry = vi.fn()
    const onDismiss = vi.fn()
    render(
      <Banner tone="error" title="This could not be loaded" actions={<Button onClick={onRetry}>Try again</Button>} onDismiss={onDismiss}>
        Check that the service is running.
      </Banner>,
    )
    expect(screen.getByText('This could not be loaded')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
