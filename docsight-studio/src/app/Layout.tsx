import { Suspense, useEffect, type ReactNode } from 'react'
import { isRouteErrorResponse, Outlet, useLocation, useRouteError } from 'react-router'

import { withBase } from '@/api/base'
import { useCurrentJob, useJob, useJobEvents } from '@/api/hooks'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { useT, type MessageKey } from '@/i18n'
import { AppShell } from '@/product/AppShell'

const TITLES: Record<string, MessageKey> = {
  '/ask': 'nav.ask',
  '/inspect': 'nav.inspect',
  '/results': 'nav.results',
  '/review': 'nav.review',
  '/pipelines': 'nav.pipelines',
  '/design': 'design.title',
}

/** The shell around every route: names the browser tab and opens the event stream of the current job. */
export function Layout() {
  const t = useT()
  const location = useLocation()
  const { job } = useCurrentJob()
  // The job's own query knows first that a re-run or a resume made it active again.
  const detail = useJob(job?.id ?? null)
  useJobEvents(job?.id ?? null, detail.data?.status ?? job?.status ?? null)

  // Each workspace names the browser tab and moves focus to the content, as a page load would.
  const titleKey = TITLES[location.pathname]
  const title = titleKey ? t(titleKey) : null
  useEffect(() => {
    document.title = title ? `${title} · docsight Studio` : 'docsight Studio'
  }, [title])

  return (
    <AppShell>
      <Suspense fallback={<WorkspaceLoading />}>
        <Outlet />
      </Suspense>
    </AppShell>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center">{children}</div>
}

/** Shown in the content area while the code of a workspace is on its way. */
function WorkspaceLoading() {
  const t = useT()
  return (
    <SkeletonGroup label={t('common.loading')} className="flex h-full flex-col gap-4 p-6">
      <Skeleton width={200} height={28} />
      <Skeleton height="100%" />
    </SkeletonGroup>
  )
}

export function NotFound() {
  const t = useT()
  return (
    <Centered>
      <EmptyState icon="crop_free" title={t('notFound.title')} headingLevel={2} actions={<Button variant="tonal" onClick={() => window.location.assign(withBase('/ask'))}>{t('notFound.action')}</Button>}>
        {t('notFound.body')}
      </EmptyState>
    </Centered>
  )
}

export function RouteError() {
  const t = useT()
  const error = useRouteError()
  const detail = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : ''
  return (
    <div className="flex h-dvh items-center justify-center bg-background">
      <EmptyState icon="error" title={t('crash.title')} headingLevel={2} actions={<Button variant="filled" icon="refresh" onClick={() => window.location.reload()}>{t('crash.action')}</Button>}>
        {t('crash.body')} {detail && <code className="text-code">{detail}</code>}
      </EmptyState>
    </div>
  )
}
