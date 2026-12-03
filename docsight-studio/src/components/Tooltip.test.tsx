import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { Tooltip } from './Tooltip'

describe('Tooltip', () => {
  it('appears on hover after a short delay and describes its target', async () => {
    render(
      <Tooltip content="No model server is reachable." delay={30}>
        <button type="button">Max</button>
      </Tooltip>,
    )
    const button = screen.getByRole('button', { name: 'Max' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.hover(button)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip).toHaveTextContent('No model server is reachable.')
    expect(button).toHaveAccessibleDescription('No model server is reachable.')
    await userEvent.unhover(button)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('appears at once on keyboard focus and goes on blur', async () => {
    render(
      <>
        <Tooltip content="Fit width" delay={5000}>
          <button type="button">A</button>
        </Tooltip>
        <button type="button">B</button>
      </>,
    )
    await userEvent.tab()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Fit width')
    await userEvent.tab()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('Esc dismisses it without moving focus', async () => {
    render(
      <Tooltip content="Fit width">
        <button type="button">A</button>
      </Tooltip>,
    )
    await userEvent.tab()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'A' })).toHaveFocus()
  })

  it('goes away when its target is pressed', async () => {
    render(
      <Tooltip content="Fit width" delay={0}>
        <button type="button">A</button>
      </Tooltip>,
    )
    await userEvent.hover(screen.getByRole('button'))
    await screen.findByRole('tooltip')
    await userEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('does not describe the target when it only repeats its name, and renders nothing for empty content', async () => {
    const { rerender } = render(
      <Tooltip content="Search" describe={false} delay={0}>
        <button type="button" aria-label="Search" />
      </Tooltip>,
    )
    await userEvent.hover(screen.getByRole('button'))
    await screen.findByRole('tooltip')
    expect(screen.getByRole('button', { name: 'Search' })).not.toHaveAttribute('aria-describedby')

    rerender(
      <Tooltip content="">
        <button type="button" aria-label="Search" />
      </Tooltip>,
    )
    await userEvent.hover(screen.getByRole('button'))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})
