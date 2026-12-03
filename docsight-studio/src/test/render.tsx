import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'

import { useSessionStore } from '@/api/hooks'
import { routes } from '@/app/routes'
import { useSnackbarStore } from '@/components/snackbarStore'
import { useLocaleStore } from '@/i18n'
import { useThemeStore } from '@/theme/theme'

/** A query client for tests: no retries, so a failure shows at once. */
export function testQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
}

/** Puts every store back to its first-visit state. */
export function resetStores(): void {
  useLocaleStore.setState({ locale: 'en' })
  useThemeStore.setState({ mode: 'system' })
  useSessionStore.setState({ jobId: null })
  useSnackbarStore.setState({ queue: [] })
}

/**
 * Forces the mock back end into a state, as ?state= does in the browser. The mock reads the address of the
 * window; the router under test is a memory router, so the two do not interfere.
 */
export function setMockState(state: 'ok' | 'loading' | 'error' | 'empty'): void {
  window.history.replaceState({}, '', state === 'ok' ? '/' : `/?state=${state}`)
}

/** The whole Studio, shell included, at a route, on the mock back end. */
export function renderApp(route = '/ask'): RenderResult & { router: ReturnType<typeof createMemoryRouter> } {
  const router = createMemoryRouter(routes, { initialEntries: [route] })
  const result = render(
    <QueryClientProvider client={testQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...result, router }
}

/** One element with the providers a workspace needs, without the shell. */
export function renderWithProviders(ui: ReactElement, route = '/'): RenderResult {
  const router = createMemoryRouter([{ path: '*', element: ui }], { initialEntries: [route] })
  return render(
    <QueryClientProvider client={testQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

interface LayoutStub {
  restore: () => void
}

/**
 * jsdom has no layout engine. Gives every element a client size and a working scrollTo, which is what the
 * virtualised lists and the page viewer measure.
 */
export function stubLayout(width = 1000, height = 800): LayoutStub {
  const saved = {
    clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
    clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
    scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight'),
    scrollTo: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTo'),
  }
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => height })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      const spacer = this.querySelector<HTMLElement>(':scope > [role="rowgroup"]:last-child, :scope > ul, :scope > div')
      return 40 + (spacer ? Number.parseFloat(spacer.style.height) || 0 : 0)
    },
  })
  Object.defineProperty(Element.prototype, 'scrollTo', {
    configurable: true,
    writable: true,
    value(this: Element, options?: { top?: number; left?: number }) {
      Object.defineProperty(this, 'scrollTop', { configurable: true, writable: true, value: options?.top ?? 0 })
      Object.defineProperty(this, 'scrollLeft', { configurable: true, writable: true, value: options?.left ?? 0 })
      // A browser reports the new position in a later task, never in the middle of the call.
      setTimeout(() => this.dispatchEvent(new Event('scroll')), 0)
    },
  })
  return {
    restore: () => {
      for (const [key, descriptor] of Object.entries(saved)) {
        const target = key === 'scrollTo' || key === 'scrollHeight' ? Element.prototype : HTMLElement.prototype
        if (descriptor) Object.defineProperty(target, key, descriptor)
        else delete (target as unknown as Record<string, unknown>)[key]
      }
    },
  }
}
