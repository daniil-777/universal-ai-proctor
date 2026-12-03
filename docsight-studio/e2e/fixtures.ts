import { expect, test as base, type Page } from '@playwright/test'

export interface Watch {
  /** Console errors and uncaught exceptions seen so far. */
  errors: string[]
  /** Every URL requested so far. */
  requests: string[]
  /** Requests that went to another origin than the Studio's own. */
  foreign: () => string[]
}

/** Records console errors, page errors and every request of a page, from before the first navigation. */
export function watch(page: Page, origin: string): Watch {
  const errors: string[] = []
  const requests: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => requests.push(request.url()))
  return {
    errors,
    requests,
    // data: and blob: URLs are in-memory resources, not requests to a host.
    foreign: () => requests.filter((url) => !url.startsWith('data:') && !url.startsWith('blob:') && new URL(url).origin !== origin),
  }
}

export const test = base.extend<{ watched: Watch }>({
  watched: async ({ page, baseURL }, use) => {
    const watched = watch(page, new URL(baseURL!).origin)
    await use(watched)
    // Every test ends with the same two promises: nothing went wrong, and nothing left the origin.
    expect(watched.errors, 'console errors and uncaught exceptions').toEqual([])
    expect(watched.foreign(), 'requests to another host').toEqual([])
  },
})

export { expect }
