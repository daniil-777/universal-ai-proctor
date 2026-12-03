import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { KeyboardHint } from './KeyboardHint'

describe('KeyboardHint', () => {
  it('sets one key in <kbd> next to what it does', () => {
    const { container } = render(<KeyboardHint keys="A" label="Accept" />)
    expect(container.querySelectorAll('kbd')).toHaveLength(1)
    expect(container.querySelector('kbd')).toHaveTextContent('A')
    expect(screen.getByText('Accept')).toBeInTheDocument()
  })

  it('sets every key of a chord in its own <kbd>', () => {
    const { container } = render(<KeyboardHint keys={['Ctrl', 'Enter']} />)
    expect([...container.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual(['Ctrl', 'Enter'])
  })
})
