import { useNavigate } from 'react-router'

import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { useT } from '@/i18n'

import { WorkspaceHeader } from './common'

/**
 * Workspace 5, the pipeline constructor. It arrives with milestone M14; until then this screen says so
 * plainly and points at what already works.
 */
export function PipelinesWorkspace() {
  const t = useT()
  const navigate = useNavigate()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <WorkspaceHeader title={t('nav.pipelines')} />
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto">
        <EmptyState
          icon="account_tree"
          title={t('pipelines.empty.title')}
          actions={
            <>
              <Button variant="tonal" icon="frame_inspect" onClick={() => void navigate('/inspect')}>
                {t('pipelines.empty.inspect')}
              </Button>
              <Button onClick={() => void navigate('/ask')}>{t('pipelines.empty.ask')}</Button>
            </>
          }
        >
          {t('pipelines.empty.body')}
        </EmptyState>
      </div>
    </div>
  )
}
