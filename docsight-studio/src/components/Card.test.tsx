import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { Card, CardButton } from './Card'

describe('Card', () => {
  it('is a plain container: no role of its own, attributes pass through', () => {
    render(
      <Card variant="elevated" role="region" aria-label="Plan">
        Seven fields
      </Card>,
    )
    const card = screen.getByRole('region', { name: 'Plan' })
    expect(card).toHaveTextContent('Seven fields')
    expect(card).toHaveAttribute('data-variant', 'elevated')
  })
})

describe('CardButton', () => {
  function Profiles() {
    const [profile, setProfile] = useState('lite')
    return (
      <div role="radiogroup" aria-label="Profile">
        {['lite', 'standard'].map((id) => (
          <CardButton key={id} role="radio" aria-checked={profile === id} selected={profile === id} onClick={() => setProfile(id)}>
            {id}
          </CardButton>
        ))}
      </div>
    )
  }

  it('is one control: a whole card that can be chosen by click or keyboard', async () => {
    render(<Profiles />)
    expect(screen.getByRole('radio', { name: 'lite' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'standard' }))
    expect(screen.getByRole('radio', { name: 'standard' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'standard' })).toHaveAttribute('data-selected', 'true')
    screen.getByRole('radio', { name: 'lite' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('radio', { name: 'lite' })).toBeChecked()
  })

  it('does not submit a surrounding form', () => {
    render(<CardButton>Card</CardButton>)
    expect(screen.getByRole('button', { name: 'Card' })).toHaveAttribute('type', 'button')
  })
})
