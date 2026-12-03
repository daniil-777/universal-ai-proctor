import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'

import { useSessionStore } from '@/api/hooks'
import { renderApp, resetStores, setMockState } from '@/test/render'
import { THEME_STORAGE_KEY } from '@/theme/theme'

beforeEach(() => {
  resetStores()
  setMockState('ok')
})

describe('AppShell', () => {
  it('frames every page with a banner, the workspace navigation and the main content', async () => {
    renderApp('/pipelines')
    expect(screen.getByRole('banner')).toHaveTextContent('docsight Studio')
    const nav = screen.getByRole('navigation', { name: 'Workspaces' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Ask', 'Inspect', 'Results', 'Review', 'Pipelines'])
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/ask', '/inspect', '/results', '/review', '/pipelines'])
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
    // The page's own path: under a <base href>, a bare #main would lead to the base instead of this page.
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', `${window.location.pathname}${window.location.search}#main`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Pipelines' })).toBeInTheDocument()
  })

  it('marks the current workspace and follows navigation', async () => {
    renderApp('/pipelines')
    const nav = screen.getByRole('navigation', { name: 'Workspaces' })
    expect(within(nav).getByRole('link', { name: 'Pipelines' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Ask' })).not.toHaveAttribute('aria-current')
    await userEvent.click(within(nav).getByRole('link', { name: 'Ask' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'What do you want from these documents?' })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Ask' })).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(document.title).toBe('Ask · docsight Studio'))
  })

  it('opens "/" on Ask and says so when a page does not exist', async () => {
    const first = renderApp('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'What do you want from these documents?' })).toBeInTheDocument()
    first.unmount()
    renderApp('/nowhere')
    expect(await screen.findByRole('heading', { name: 'This page does not exist' })).toBeInTheDocument()
  })

  it('shows the open job and lets the person switch to another one', async () => {
    renderApp('/pipelines')
    const switcher = await screen.findByRole('button', { name: 'Job inbox-0412, Finished. Switch job' })
    await userEvent.click(switcher)
    const menu = screen.getByRole('menu', { name: 'Switch job' })
    const jobs = within(menu).getAllByRole('menuitemradio')
    expect(jobs.map((job) => job.textContent)).toEqual(['inbox-0412Finished', 'onboarding-q1Running', 'lab-notebook-17Waiting for you', 'drawings-rev-cFailed'])
    expect(jobs[0]).toBeChecked()
    await userEvent.click(jobs[1]!)
    expect(await screen.findByRole('button', { name: 'Job onboarding-q1, Running. Switch job' })).toBeInTheDocument()
    expect(useSessionStore.getState().jobId).toBe('job_0192f3b90a2c7e11')
  })

  it('counts the fields waiting for review on the Review destination', async () => {
    renderApp('/pipelines')
    const nav = screen.getByRole('navigation', { name: 'Workspaces' })
    expect(await within(nav).findByText(/^\d+ fields to review$/)).toBeInTheDocument()
  })

  it('switches the theme, applies it to the page and remembers it', async () => {
    renderApp('/pipelines')
    await userEvent.click(screen.getByRole('button', { name: 'Theme: System' }))
    const options = within(screen.getByRole('menu', { name: 'Theme' })).getAllByRole('menuitemradio')
    expect(options.map((option) => option.textContent)).toEqual(['Light', 'Dark', 'System'])
    expect(options[2]).toBeChecked()
    await userEvent.click(options[1]!)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.getByRole('button', { name: 'Theme: Dark' })).toBeInTheDocument()
    expect((JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!) as { state: { mode: string } }).state.mode).toBe('dark')

    await userEvent.click(screen.getByRole('button', { name: 'Theme: Dark' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'System' }))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })

  it('offers help: the keyboard shortcuts and the language', async () => {
    renderApp('/pipelines')
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Keyboard shortcuts' }))
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(within(dialog).getByText('Jump to the next evidence box')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Deutsch' }))
    // The German catalogue is a lazily loaded chunk: wait for it instead of racing it.
    const nav = await screen.findByRole('navigation', { name: 'Arbeitsbereiche' }, { timeout: 5000 })
    // The label is the link's last child; the review badge, which comes with the job data, sits beside the icon.
    expect(within(nav).getAllByRole('link').map((link) => link.lastElementChild?.textContent)).toEqual(['Anfragen', 'Untersuchen', 'Ergebnisse', 'Prüfen', 'Pipelines'])
    expect(document.documentElement.lang).toBe('de')
    expect(screen.getByRole('button', { name: 'Hilfe' })).toBeInTheDocument()
  })

  it('"/" jumps to search from anywhere, and a search opens the results filtered by it', async () => {
    const { router } = renderApp('/pipelines')
    const search = screen.getByRole('searchbox', { name: 'Search results' })
    expect(search).not.toHaveFocus()
    await userEvent.keyboard('/')
    expect(search).toHaveFocus()
    await userEvent.keyboard('Alpenglow{Enter}')
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/results?q=Alpenglow'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Results' })).toBeInTheDocument()
  })

  it('typing "/" in a field types a slash', async () => {
    renderApp('/pipelines')
    const search = screen.getByRole('searchbox', { name: 'Search results' })
    await userEvent.click(search)
    await userEvent.keyboard('a/b')
    expect(search).toHaveValue('a/b')
  })

  it('says plainly that it is showing sample data', () => {
    renderApp('/pipelines')
    expect(screen.getByText('Sample data')).toBeInTheDocument()
  })
})
