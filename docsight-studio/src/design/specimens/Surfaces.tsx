import { useState } from 'react'

import { Badge } from '@/components/Badge'
import { Banner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { Card, CardButton } from '@/components/Card'
import { Dialog } from '@/components/Dialog'
import { EmptyState } from '@/components/EmptyState'
import { List, ListItem } from '@/components/List'
import { Menu, MenuDivider, MenuHeading, MenuItem } from '@/components/Menu'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { snackbar } from '@/components/snackbarStore'
import { StatusChip } from '@/components/StatusChip'
import { Tooltip } from '@/components/Tooltip'
import { useT } from '@/i18n'
import { Icon } from '@/icons/Icon'

import { Row, Specimen } from '../Specimen'

/** Surfaces and containers: dialog, menu, snackbar, tooltip, cards, lists, badges, banners, empty states. */
export function SurfaceSpecimens() {
  const t = useT()
  const [dialog, setDialog] = useState(false)
  const [profile, setProfile] = useState('standard')

  return (
    <>
      <Specimen title="Dialog · Menu · Snackbar · Tooltip" note={t('design.note.overlays')}>
        <Row>
          <Button variant="outlined" onClick={() => setDialog(true)}>
            {t('design.sample.openDialog')}
          </Button>
          <Menu
            label={t('results.export')}
            trigger={(props) => (
              <Button variant="outlined" icon="download" {...props}>
                {t('design.sample.openMenu')}
              </Button>
            )}
          >
            <MenuHeading>{t('results.export')}</MenuHeading>
            <MenuItem icon="data_object" trailing=".json">
              JSON
            </MenuItem>
            <MenuItem icon="table" trailing=".csv">
              CSV
            </MenuItem>
            <MenuItem icon="article" disabled>
              Markdown
            </MenuItem>
            <MenuDivider />
            <MenuItem checked>{t('theme.system')}</MenuItem>
            <MenuItem checked={false}>{t('theme.dark')}</MenuItem>
          </Menu>
          <Button variant="outlined" onClick={() => snackbar.show(t('review.done.accepted', { field: 'total' }), { action: { label: t('common.undo'), onAction: () => undefined } })}>
            {t('design.sample.showSnackbar')}
          </Button>
          <Tooltip content={t('shell.sample.tooltip')}>
            <Button variant="outlined">{t('design.sample.tooltip')}</Button>
          </Tooltip>
        </Row>
        <Dialog
          open={dialog}
          onClose={() => setDialog(false)}
          icon="download"
          title={t('voice.consent.title')}
          actions={
            <>
              <Button onClick={() => setDialog(false)}>{t('common.cancel')}</Button>
              <Button variant="filled" onClick={() => setDialog(false)}>
                {t('voice.consent.confirm')}
              </Button>
            </>
          }
        >
          <p>{t('voice.consent.body', { model: 'whisper-large-v3-turbo', size: '1.6 GB' })}</p>
          <p className="mt-3">{t('voice.consent.privacy')}</p>
        </Dialog>
      </Specimen>

      <Specimen title="Card" note={t('design.note.card')}>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['outlined', 'filled', 'elevated'] as const).map((variant) => (
            <Card key={variant} variant={variant} className="flex flex-col gap-1 p-4">
              <span className="text-title-sm">{variant}</span>
              <span className="text-body-sm text-on-surface-variant">{t('profile.lite.body')}</span>
            </Card>
          ))}
        </div>
        <div role="radiogroup" aria-label={t('ask.profile.title')} className="grid gap-3 sm:grid-cols-3">
          {(['lite', 'standard', 'max'] as const).map((id) => (
            <CardButton key={id} role="radio" aria-checked={profile === id} selected={profile === id} className="flex flex-col gap-1 p-4" onClick={() => setProfile(id)}>
              <span className="text-title-sm">{t(`profile.${id}`)}</span>
              <span className="text-body-sm">{t(`profile.${id}.body`)}</span>
            </CardButton>
          ))}
        </div>
      </Specimen>

      <Specimen title="List · Badge">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="py-2">
            <List>
              <ListItem icon="picture_as_pdf" headline="invoice_07.pdf" supporting="finance.invoice · 3" trailing={<StatusChip status="flagged" variant="icon" />} onClick={() => undefined} />
              <ListItem icon="image" headline="scan_0113.jpg" supporting="finance.invoice · 1" selected onClick={() => undefined} />
              <ListItem icon="description" headline="statement_2026-03.pdf" supporting="finance.bank_statement · 2" disabled onClick={() => undefined} />
            </List>
          </Card>
          <Card className="py-2">
            <List dense>
              {['render', 'assess', 'layout', 'read'].map((stage, index) => (
                <ListItem key={stage} headline={<span className="font-mono text-code">{stage}</span>} leading={<StatusChip kind="stage" status={index === 2 ? 'cached' : 'ok'} variant="icon" />} trailing={<span className="tabular">{`0.${index + 1} s`}</span>} selected={index === 1} onClick={() => undefined} />
              ))}
            </List>
          </Card>
        </div>
        <Row>
          <Badge count={12} label={t('shell.reviewOpen', { count: 12 })}>
            <Icon name="fact_check" size={24} />
          </Badge>
          <Badge count={1280} max={999} label={t('shell.reviewOpen', { count: 1280 })}>
            <Icon name="fact_check" size={24} />
          </Badge>
          <Badge dot label={t('design.sample.new')}>
            <Icon name="chat_bubble" size={24} />
          </Badge>
          <Badge count={7} tone="primary" label={t('shell.reviewOpen', { count: 7 })} />
          <Badge count={3} tone="neutral" label={t('shell.reviewOpen', { count: 3 })} />
        </Row>
      </Specimen>

      <Specimen title="Banner">
        <div className="flex flex-col gap-2">
          <Banner tone="info" title={t('ask.plan.questions', { count: 1 })}>
            {t('design.sample.bannerInfo')}
          </Banner>
          <Banner tone="success">{t('review.finished.title')}</Banner>
          <Banner tone="warning" actions={<Button size="sm">{t('nav.review')}</Button>}>
            {t('design.sample.bannerWarning')}
          </Banner>
          <Banner tone="error" title={t('error.title')} actions={<Button size="sm">{t('common.retry')}</Button>} onDismiss={() => undefined}>
            {t('error.network')}
          </Banner>
        </div>
      </Specimen>

      <Specimen title="EmptyState · Skeleton">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <EmptyState icon="fact_check" title={t('review.empty.title')} headingLevel={4} actions={<Button variant="tonal">{t('review.empty.action')}</Button>}>
              {t('review.empty.body')}
            </EmptyState>
          </Card>
          <div className="flex flex-col gap-4">
            <Card>
              <EmptyState icon="cloud_off" size="sm" title={t('error.title')} headingLevel={4}>
                {t('error.network')}
              </EmptyState>
            </Card>
            <SkeletonGroup label={t('common.loading')} className="flex flex-col gap-2">
              <span className="flex items-center gap-3">
                <Skeleton shape="circle" width={40} height={40} />
                <span className="flex flex-1 flex-col gap-2">
                  <Skeleton width="60%" />
                  <Skeleton width="40%" height={12} />
                </span>
              </span>
              <Skeleton height={64} />
              <Skeleton shape="pill" width={120} height={32} />
            </SkeletonGroup>
          </div>
        </div>
      </Specimen>

    </>
  )
}
