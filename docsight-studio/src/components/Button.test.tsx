import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Button, Fab, IconButton } from './Button'

describe('Button', () => {
  it('is a button with its text as the name, and calls onClick', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Plan</Button>)
    const button = screen.getByRole('button', { name: 'Plan' })
    expect(button).toHaveAttribute('type', 'button')
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('exposes its variant, size and tone for styling', () => {
    render(
      <Button variant="filled" size="sm" tone="error" icon="delete">
        Delete
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Delete' })
    expect(button).toHaveAttribute('data-variant', 'filled')
    expect(button).toHaveAttribute('data-size', 'sm')
    expect(button).toHaveAttribute('data-tone', 'error')
    expect(button.querySelector('[data-icon="delete"]')).toBeInTheDocument()
  })

  it('does nothing when disabled', async () => {
    const onClick = vi.fn()
    render(
      <Button disabled onClick={onClick}>
        Run
      </Button>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('while loading it shows progress, says it is busy, stays focusable and does not activate', async () => {
    const onClick = vi.fn()
    render(
      <Button loading icon="route" onClick={onClick}>
        Plan
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Plan' })
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).not.toBeDisabled()
    expect(button.querySelector('[data-icon="progress_activity"]')).toBeInTheDocument()
    expect(button.querySelector('[data-icon="route"]')).not.toBeInTheDocument()
    await userEvent.click(button)
    await userEvent.type(button, '{Enter}')
    expect(onClick).not.toHaveBeenCalled()
  })

  it('submits a form only when asked to', () => {
    render(
      <>
        <Button>Plain</Button>
        <Button type="submit">Send</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Plain' })).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('type', 'submit')
  })
})

describe('IconButton', () => {
  it('always has an accessible name, and shows it as a tooltip on keyboard focus', async () => {
    render(<IconButton icon="search" label="Search results" />)
    const button = screen.getByRole('button', { name: 'Search results' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.tab()
    expect(button).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Search results')
  })

  it('as a toggle it reports its pressed state and uses the filled glyph when on', () => {
    const { rerender } = render(<IconButton icon="layers" label="Layers" selected={false} />)
    const button = screen.getByRole('button', { name: 'Layers' })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    const outlined = button.querySelector('path')!.getAttribute('d')
    rerender(<IconButton icon="layers" label="Layers" selected />)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(button.querySelector('path')!.getAttribute('d')).not.toBe(outlined)
  })

  it('a longer tooltip describes the button without replacing its name', async () => {
    render(<IconButton icon="mic_off" label="Voice input is unavailable" tooltip="The voice extra is not installed." aria-disabled="true" />)
    await userEvent.tab()
    const button = screen.getByRole('button', { name: 'Voice input is unavailable' })
    await screen.findByRole('tooltip')
    expect(button).toHaveAccessibleDescription('The voice extra is not installed.')
  })

  it('calls onClick and respects disabled', async () => {
    const onClick = vi.fn()
    const { rerender } = render(<IconButton icon="close" label="Close" onClick={onClick} />)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(<IconButton icon="close" label="Close" onClick={onClick} disabled />)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('Fab', () => {
  it('names itself by aria-label when it shows only an icon', () => {
    render(<Fab icon="add" label="New job" />)
    expect(screen.getByRole('button', { name: 'New job' })).not.toHaveTextContent('New job')
  })

  it('shows its label when extended', async () => {
    const onClick = vi.fn()
    render(<Fab icon="add" label="New job" extended onClick={onClick} />)
    const button = screen.getByRole('button', { name: 'New job' })
    expect(button).toHaveTextContent('New job')
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
