import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Button } from './Button'
import { Dialog } from './Dialog'

function Consent({ onConfirm = () => undefined, dismissible = true }: { onConfirm?: () => void; dismissible?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Dictate</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        dismissible={dismissible}
        title="Download the speech model?"
        actions={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="filled" onClick={onConfirm}>
              Download
            </Button>
          </>
        }
      >
        Audio never leaves this machine.
      </Dialog>
    </>
  )
}

describe('Dialog', () => {
  it('renders nothing while closed', () => {
    render(<Consent />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('is a modal dialog named by its title and described by its body', async () => {
    render(<Consent />)
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    const dialog = screen.getByRole('dialog', { name: 'Download the speech model?' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription('Audio never leaves this machine.')
  })

  it('takes focus on itself, so that Enter cannot confirm something unread', async () => {
    const onConfirm = vi.fn()
    render(<Consent onConfirm={onConfirm} />)
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    expect(screen.getByRole('dialog')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('keeps Tab inside, in both directions', async () => {
    render(<Consent />)
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus()
  })

  it('Esc closes it and returns focus to what opened it', async () => {
    render(<Consent />)
    const opener = screen.getByRole('button', { name: 'Dictate' })
    await userEvent.click(opener)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('a press on the scrim closes it; a press inside does not', async () => {
    render(<Consent />)
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    await userEvent.click(screen.getByText('Audio never leaves this machine.'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(document.querySelector('.ds-scrim')!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('when not dismissible, only its own buttons close it', async () => {
    render(<Consent dismissible={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(document.querySelector('.ds-scrim')!)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('focuses the element marked data-autofocus when there is one', async () => {
    function WithField() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <Button onClick={() => setOpen(true)}>Add</Button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Add a folder">
            <input aria-label="Folder path" data-autofocus />
          </Dialog>
        </>
      )
    }
    render(<WithField />)
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('textbox', { name: 'Folder path' })).toHaveFocus()
  })
})
