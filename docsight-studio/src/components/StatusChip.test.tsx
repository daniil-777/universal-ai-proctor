import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useLocaleStore } from '@/i18n'

import { fieldStatuses, fieldStatusMeta, stageStatuses, stageStatusMeta } from './status'
import { StatusChip } from './StatusChip'

describe('StatusChip', () => {
  it('shows every field status as a word and an icon', () => {
    const words: Record<string, string> = { ok: 'OK', flagged: 'Flagged', rejected: 'Rejected', missing: 'Missing', corrected: 'Corrected' }
    for (const status of fieldStatuses) {
      const { container, unmount } = render(<StatusChip status={status} />)
      expect(screen.getByText(words[status]!)).toBeInTheDocument()
      expect(container.querySelector(`[data-icon="${fieldStatusMeta[status].icon}"]`)).toBeInTheDocument()
      expect(container.firstElementChild).toHaveAttribute('data-tone', fieldStatusMeta[status].tone)
      unmount()
    }
  })

  it('shows every stage status as a word and an icon, with a moving one for running', () => {
    const words: Record<string, string> = { ok: 'OK', cached: 'Cached', failed: 'Failed', skipped: 'Skipped', running: 'Running' }
    for (const status of stageStatuses) {
      const { container, unmount } = render(<StatusChip kind="stage" status={status} />)
      expect(screen.getByText(words[status]!)).toBeInTheDocument()
      expect(container.querySelector(`[data-icon="${stageStatusMeta[status].icon}"]`)).toBeInTheDocument()
      unmount()
    }
    const { container } = render(<StatusChip kind="stage" status="running" />)
    expect(container.querySelector('.ds-spin')).toBeInTheDocument()
  })

  it('never relies on colour alone: within a set, every status has its own icon and its own word', () => {
    for (const meta of [fieldStatusMeta, stageStatusMeta]) {
      const entries = Object.values(meta)
      expect(new Set(entries.map((entry) => entry.icon)).size).toBe(entries.length)
      expect(new Set(entries.map((entry) => entry.label)).size).toBe(entries.length)
    }
  })

  it('as an icon it keeps the word as its accessible name', () => {
    render(<StatusChip status="flagged" variant="icon" />)
    expect(screen.getByRole('img', { name: 'Flagged' })).toBeInTheDocument()
  })

  it('follows the locale', () => {
    useLocaleStore.setState({ locale: 'de' })
    render(<StatusChip status="rejected" />)
    expect(screen.getByText('Abgelehnt')).toBeInTheDocument()
    useLocaleStore.setState({ locale: 'en' })
  })
})
