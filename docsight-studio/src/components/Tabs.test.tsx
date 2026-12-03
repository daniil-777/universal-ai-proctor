import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { TabPanel, Tabs, type TabItem } from './Tabs'

const items: TabItem[] = [
  { value: 'output', label: 'Output' },
  { value: 'alternatives', label: 'Alternatives' },
  { value: 'model', label: 'Model call', disabled: true },
  { value: 'json', label: 'Raw JSON' },
]

function Detail() {
  const [tab, setTab] = useState('output')
  return (
    <>
      <Tabs label="Selection" idBase="detail" items={items} value={tab} onChange={setTab} />
      <TabPanel idBase="detail" value={tab}>
        Panel: {tab}
      </TabPanel>
    </>
  )
}

describe('Tabs', () => {
  it('is a tab list whose selected tab controls the panel that it labels', () => {
    render(<Detail />)
    expect(screen.getByRole('tablist', { name: 'Selection' })).toBeInTheDocument()
    const selected = screen.getByRole('tab', { name: 'Output' })
    expect(selected).toHaveAttribute('aria-selected', 'true')
    const panel = screen.getByRole('tabpanel', { name: 'Output' })
    expect(selected).toHaveAttribute('aria-controls', panel.id)
    expect(panel).toHaveTextContent('Panel: output')
  })

  it('switches on click', async () => {
    render(<Detail />)
    await userEvent.click(screen.getByRole('tab', { name: 'Raw JSON' }))
    expect(screen.getByRole('tab', { name: 'Raw JSON' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel', { name: 'Raw JSON' })).toHaveTextContent('Panel: json')
  })

  it('arrows, Home and End move between enabled tabs; Tab goes into the panel', async () => {
    render(<Detail />)
    await userEvent.tab()
    expect(screen.getByRole('tab', { name: 'Output' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Alternatives' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Raw JSON' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Output' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Raw JSON' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('tab', { name: 'Output' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Raw JSON' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('tabpanel')).toHaveFocus()
  })

  it('a disabled tab cannot be selected', async () => {
    render(<Detail />)
    await userEvent.click(screen.getByRole('tab', { name: 'Model call' }))
    expect(screen.getByRole('tab', { name: 'Output' })).toHaveAttribute('aria-selected', 'true')
  })
})
