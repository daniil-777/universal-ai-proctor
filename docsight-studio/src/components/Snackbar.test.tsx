import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SnackbarHost } from './Snackbar'
import { snackbar, useSnackbarStore } from './snackbarStore'

describe('Snackbar', () => {
  beforeEach(() => useSnackbarStore.setState({ queue: [] }))
  afterEach(() => vi.useRealTimers())

  it('is a polite live region that exists before any message does', () => {
    render(<SnackbarHost />)
    const region = screen.getByRole('status')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toBeEmptyDOMElement()
  })

  it('shows a message and lets the person dismiss it', async () => {
    render(<SnackbarHost />)
    act(() => void snackbar.show('Accepted total.'))
    expect(screen.getByRole('status')).toHaveTextContent('Accepted total.')
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('runs its action once and then leaves', async () => {
    const onAction = vi.fn()
    render(<SnackbarHost />)
    act(() => void snackbar.show('Accepted total.', { action: { label: 'Undo', onAction } }))
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Accepted total.')).not.toBeInTheDocument()
  })

  it('leaves by itself, later when it carries an action', () => {
    vi.useFakeTimers()
    render(<SnackbarHost />)
    act(() => void snackbar.show('Saved.'))
    act(() => void vi.advanceTimersByTime(4999))
    expect(screen.getByText('Saved.')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(1))
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument()

    act(() => void snackbar.show('Corrected.', { action: { label: 'Undo', onAction: () => undefined } }))
    act(() => void vi.advanceTimersByTime(7999))
    expect(screen.getByText('Corrected.')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(1))
    expect(screen.queryByText('Corrected.')).not.toBeInTheDocument()
  })

  it('queues messages and shows them one at a time, oldest first', () => {
    vi.useFakeTimers()
    render(<SnackbarHost />)
    act(() => {
      snackbar.show('First')
      snackbar.show('Second', { duration: 1000 })
    })
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.queryByText('Second')).not.toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(5000))
    expect(screen.getByText('Second')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(1000))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('waits while the pointer rests on it', () => {
    vi.useFakeTimers()
    render(<SnackbarHost />)
    act(() => void snackbar.show('Saved.'))
    const bar = screen.getByText('Saved.').parentElement!
    act(() => {
      bar.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    })
    act(() => void vi.advanceTimersByTime(20_000))
    expect(screen.getByText('Saved.')).toBeInTheDocument()
  })

  it('can be dismissed by id from code', () => {
    render(<SnackbarHost />)
    let id = 0
    act(() => {
      id = snackbar.show('Working')
    })
    act(() => snackbar.dismiss(id))
    expect(screen.queryByText('Working')).not.toBeInTheDocument()
  })
})
