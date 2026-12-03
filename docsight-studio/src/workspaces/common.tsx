import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { useT } from '@/i18n'
import { cx } from '@/lib/cx'

import { describeError } from './errors'

export interface WorkspaceHeaderProps {
  title: string
  /** Shown after the title, in a quieter tone: a count or the open document. */
  detail?: ReactNode
  /** Controls on the right. */
  actions?: ReactNode
  /** A second row: filters. */
  children?: ReactNode
  className?: string
}

/** The header of a working screen: the page's h1, a detail, actions, and an optional row of filters. */
export function WorkspaceHeader({ title, detail, actions, children, className }: WorkspaceHeaderProps) {
  return (
    <div className={cx('flex flex-none flex-col border-b border-outline-variant', className)}>
      <div className="flex min-h-14 items-center gap-4 px-6">
        <h1 className="m-0 flex-none text-title-lg text-on-surface">{title}</h1>
        {detail && <div className="min-w-0 truncate text-body-md text-on-surface-variant">{detail}</div>}
        {actions && <div className="ml-auto flex flex-none items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 px-6 pb-3">{children}</div>}
    </div>
  )
}

/** A request failed: say what happened and offer the one thing that helps. */
export function ErrorState({ error, onRetry, size }: { error: unknown; onRetry?: () => void; size?: 'md' | 'sm' }) {
  const t = useT()
  return (
    <EmptyState
      icon="cloud_off"
      title={t('error.title')}
      size={size}
      actions={
        onRetry && (
          <Button variant="tonal" icon="refresh" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )
      }
    >
      {describeError(error, t)}
    </EmptyState>
  )
}

/** There is no job to show: point at the place where one starts. */
export function NoJobState() {
  const t = useT()
  const navigate = useNavigate()
  return (
    <EmptyState
      icon="folder_open"
      title={t('empty.noJob.title')}
      actions={
        <Button variant="filled" icon="add" onClick={() => void navigate('/ask')}>
          {t('empty.noJob.action')}
        </Button>
      }
    >
      {t('empty.noJob.body')}
    </EmptyState>
  )
}

/** The open job has nothing to show here yet. */
export function NoDocumentsState({ jobName }: { jobName: string }) {
  const t = useT()
  const navigate = useNavigate()
  return (
    <EmptyState
      icon="description"
      title={t('empty.noDocuments.title')}
      actions={
        <Button variant="tonal" icon="add" onClick={() => void navigate('/ask')}>
          {t('empty.noDocuments.action')}
        </Button>
      }
    >
      {t('empty.noDocuments.body', { job: jobName })}
    </EmptyState>
  )
}
