import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'

import { useCurrentJob, useSessionStore } from '@/api/hooks'
import { API_MODE } from '@/api/runtime'
import type { Job, JobStatus } from '@/api/types'
import { Badge } from '@/components/Badge'
import { Button, IconButton } from '@/components/Button'
import { Dialog } from '@/components/Dialog'
import { KeyboardHint } from '@/components/KeyboardHint'
import { Menu, MenuDivider, MenuHeading, MenuItem } from '@/components/Menu'
import { Skeleton } from '@/components/Skeleton'
import { SnackbarHost } from '@/components/Snackbar'
import type { Tone } from '@/components/status'
import { Tooltip } from '@/components/Tooltip'
import { locales, useLocaleStore, useT, type MessageKey } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { isTypingTarget } from '@/lib/focus'
import { useApplyTheme, useThemeStore, type ThemeMode } from '@/theme/theme'

import { DESTINATIONS, type Destination } from './destinations'

const THEMES: ReadonlyArray<{ mode: ThemeMode; icon: IconName; label: MessageKey }> = [
  { mode: 'light', icon: 'light_mode', label: 'theme.light' },
  { mode: 'dark', icon: 'dark_mode', label: 'theme.dark' },
  { mode: 'system', icon: 'computer', label: 'theme.system' },
]

const JOB_STATUS: Record<JobStatus, { tone: Tone; label: MessageKey }> = {
  queued: { tone: 'neutral', label: 'job.status.queued' },
  planning: { tone: 'primary', label: 'job.status.planning' },
  awaiting_confirmation: { tone: 'warning', label: 'job.status.awaitingConfirmation' },
  running: { tone: 'primary', label: 'job.status.running' },
  finished: { tone: 'success', label: 'job.status.finished' },
  failed: { tone: 'error', label: 'job.status.failed' },
  cancelled: { tone: 'neutral', label: 'job.status.cancelled' },
}

/** The product mark: a page with a marked region, the thing docsight is about. */
export function ProductMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="flex-none">
      <rect width="32" height="32" rx="8" fill="var(--md-sys-color-primary)" />
      <path d="M10 7h8.5L23 11.5V24a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" fill="var(--md-sys-color-on-primary)" />
      <path d="M18.5 7v4.5H23Z" fill="var(--md-sys-color-primary-container)" />
      <rect x="12" y="15" width="8" height="5" rx="1" fill="none" stroke="var(--md-sys-color-primary)" strokeWidth="1.6" />
    </svg>
  )
}

function JobDot({ status }: { status: JobStatus }) {
  return <span aria-hidden="true" data-tone={JOB_STATUS[status].tone} className="size-2 flex-none rounded-full bg-[var(--ds-status-color)]" />
}

function JobSwitcher({ job, jobs, pending }: { job: Job | null; jobs: Job[]; pending: boolean }) {
  const t = useT()
  const navigate = useNavigate()
  const setJobId = useSessionStore((state) => state.setJobId)
  if (pending) return <Skeleton width={168} height={40} shape="pill" />
  return (
    <Menu
      label={t('shell.job.switch')}
      trigger={(props) => (
        <button
          type="button"
          className="ds-state flex h-10 min-w-0 max-w-56 flex-none items-center gap-2 rounded-full pl-4 pr-2 text-label-lg text-on-surface shadow-[inset_0_0_0_1px_var(--md-sys-color-outline-variant)]"
          aria-label={job ? t('shell.job.current', { name: job.name, status: t(JOB_STATUS[job.status].label) }) : t('shell.job.none')}
          {...props}
        >
          {job && <JobDot status={job.status} />}
          <span className="truncate">{job ? job.name : t('shell.job.none')}</span>
          <Icon name="unfold_more" className="text-on-surface-variant" />
        </button>
      )}
    >
      <MenuHeading>{t('shell.job.recent')}</MenuHeading>
      {jobs.map((item) => (
        <MenuItem key={item.id} checked={item.id === job?.id} onSelect={() => setJobId(item.id)} trailing={t(JOB_STATUS[item.status].label)}>
          {item.name}
        </MenuItem>
      ))}
      {jobs.length === 0 && <MenuItem disabled>{t('shell.job.empty')}</MenuItem>}
      <MenuDivider />
      <MenuItem icon="add" onSelect={() => void navigate('/ask')}>
        {t('shell.job.new')}
      </MenuItem>
    </Menu>
  )
}

function SearchField() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(() => new URLSearchParams(location.search).get('q') ?? '')

  // "/" jumps to search from anywhere, unless the person is typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return
      event.preventDefault()
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = query.trim()
    void navigate(trimmed ? `/results?q=${encodeURIComponent(trimmed)}` : '/results')
  }

  return (
    <form role="search" onSubmit={submit} className="mx-auto min-w-0 max-w-[720px] flex-1">
      <label className="group flex h-12 cursor-text items-center gap-3 rounded-full bg-surface-container-high pl-4 pr-3 text-on-surface-variant transition-[background-color,box-shadow] duration-short4 ease-standard focus-within:bg-surface focus-within:shadow-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary">
        <Icon name="search" size={24} />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('shell.search.placeholder')}
          aria-label={t('shell.search.label')}
          aria-keyshortcuts="/"
          className="h-full min-w-0 flex-1 border-0 bg-transparent text-body-lg text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:hidden"
        />
        <KeyboardHint keys="/" className="group-focus-within:hidden max-md:hidden" />
      </label>
    </form>
  )
}

function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const groups: Array<{ title: MessageKey; rows: Array<{ keys: string[]; label: MessageKey }> }> = [
    {
      title: 'shortcuts.group.everywhere',
      rows: [
        { keys: ['/'], label: 'shortcuts.search' },
        { keys: [t('key.ctrl'), t('key.enter')], label: 'shortcuts.plan' },
        { keys: [t('key.esc')], label: 'shortcuts.escape' },
      ],
    },
    {
      title: 'shortcuts.group.page',
      rows: [
        { keys: ['←', '→'], label: 'shortcuts.pages' },
        { keys: ['L'], label: 'shortcuts.layers' },
        { keys: ['E'], label: 'shortcuts.evidence' },
        { keys: ['[', ']'], label: 'shortcuts.elements' },
        { keys: ['+', '−'], label: 'shortcuts.zoom' },
        { keys: ['0'], label: 'shortcuts.fit' },
      ],
    },
    {
      title: 'shortcuts.group.review',
      rows: [
        { keys: ['A'], label: 'shortcuts.accept' },
        { keys: ['C'], label: 'shortcuts.correct' },
        { keys: ['N'], label: 'shortcuts.notInDocument' },
        { keys: ['J', 'K'], label: 'shortcuts.queue' },
      ],
    },
  ]
  return (
    <Dialog open={open} onClose={onClose} icon="keyboard" title={t('shortcuts.title')} actions={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <div className="flex flex-col gap-4 pb-1">
        {groups.map((group) => (
          <section key={group.title}>
            <h3 className="mb-1 text-label-md text-on-surface-variant">{t(group.title)}</h3>
            <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-on-surface">
              {group.rows.map((row) => (
                <div key={row.label} className="contents">
                  <dt>{t(row.label)}</dt>
                  <dd className="m-0 justify-self-end">
                    <KeyboardHint keys={row.keys} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  )
}

function NavItem({ destination, badge, compact }: { destination: Destination; badge?: ReactNode; compact: boolean }) {
  const t = useT()
  return (
    <NavLink
      to={destination.to}
      className={cx('group flex flex-col items-center gap-1 rounded-lg text-on-surface-variant no-underline outline-offset-2', compact ? 'min-w-16 flex-1 py-2' : 'w-full py-1.5')}
    >
      {({ isActive }) => (
        <>
          <span
            className={cx(
              'ds-state relative flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-short4 ease-standard',
              isActive ? 'bg-secondary-container text-on-secondary-container' : 'group-hover:text-on-surface',
            )}
          >
            <Icon name={destination.icon} filled={isActive} size={24} />
            {badge}
          </span>
          <span className={cx('text-label-md', isActive ? 'text-on-surface' : '')}>{t(destination.label)}</span>
        </>
      )}
    </NavLink>
  )
}

export interface AppShellProps {
  children: ReactNode
}

/**
 * The frame of the Studio: a top app bar (product mark, job switcher, search, theme, help), a navigation rail
 * with the five workspaces, and the content as a rounded sheet on the tinted page.
 * From 1024 px up the rail is on the left; below that it becomes a bottom bar.
 */
export function AppShell({ children }: AppShellProps) {
  const t = useT()
  const navigate = useNavigate()
  useApplyTheme()
  const mode = useThemeStore((state) => state.mode)
  const setMode = useThemeStore((state) => state.setMode)
  const locale = useLocaleStore((state) => state.locale)
  const setLocale = useLocaleStore((state) => state.setLocale)
  const { job, jobs, isPending } = useCurrentJob()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const themeNow = THEMES.find((theme) => theme.mode === mode) ?? THEMES[2]!
  const reviewOpen = job?.summary.review_open ?? 0
  // The full path of this page: with a <base href> (the Studio under a path such as /docsight/), a bare "#main"
  // would resolve against the base and leave the page. useLocation re-renders the link when the route changes.
  const { pathname, search } = useLocation()
  const skipHref = `${typeof window === 'undefined' ? pathname : window.location.pathname}${search}#main`

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  const reviewBadge = (
    <span className="absolute left-[calc(50%+6px)] top-0">
      <Badge count={reviewOpen} max={99} label={t('shell.reviewOpen', { count: reviewOpen })} />
    </span>
  )

  return (
    <div className="grid h-dvh grid-cols-1 grid-rows-[var(--ds-layout-app-bar)_minmax(0,1fr)_var(--ds-layout-bottom-bar)] bg-background lg:grid-cols-[var(--ds-layout-rail)_minmax(0,1fr)] lg:grid-rows-[var(--ds-layout-app-bar)_minmax(0,1fr)]">
      <a
        href={skipHref}
        className="absolute left-4 top-3 z-[90] -translate-y-20 rounded-full bg-primary px-4 py-2 text-label-lg text-on-primary no-underline focus-visible:translate-y-0"
      >
        {t('shell.skip')}
      </a>

      <header className="col-span-full flex items-center gap-3 pl-5 pr-3 lg:gap-4">
        <NavLink to="/ask" className="flex flex-none items-center gap-2.5 rounded-sm text-on-surface no-underline outline-offset-4" aria-label={t('shell.home')}>
          <ProductMark />
          <span className="text-title-lg max-md:hidden">
            docsight <span className="text-on-surface-variant">Studio</span>
          </span>
        </NavLink>
        <JobSwitcher job={job} jobs={jobs} pending={isPending} />
        <SearchField />
        <div className="flex flex-none items-center gap-1">
          {API_MODE === 'mock' && (
            <Tooltip content={t('shell.sample.tooltip')}>
              <span tabIndex={0} className="ds-status mr-1 max-xl:hidden" data-tone="neutral">
                <Icon name="science" />
                {t('shell.sample')}
              </span>
            </Tooltip>
          )}
          {API_MODE === 'local' && (
            <Tooltip content={t('shell.local.tooltip')}>
              <span tabIndex={0} className="ds-status mr-1 max-xl:hidden" data-tone="neutral">
                <Icon name="lock" />
                {t('shell.local')}
              </span>
            </Tooltip>
          )}
          <Menu
            label={t('theme.label')}
            placement="bottom-end"
            trigger={(props) => <IconButton icon={themeNow.icon} label={t('theme.current', { theme: t(themeNow.label) })} {...props} />}
          >
            {THEMES.map((theme) => (
              <MenuItem key={theme.mode} checked={theme.mode === mode} onSelect={() => setMode(theme.mode)}>
                {t(theme.label)}
              </MenuItem>
            ))}
          </Menu>
          <Menu label={t('shell.help')} placement="bottom-end" trigger={(props) => <IconButton icon="help" label={t('shell.help')} {...props} />}>
            <MenuItem icon="keyboard" onSelect={() => setShortcutsOpen(true)}>
              {t('shortcuts.title')}
            </MenuItem>
            <MenuItem icon="palette" onSelect={() => void navigate('/design')}>
              {t('shell.designSystem')}
            </MenuItem>
            <MenuDivider />
            <MenuHeading>{t('shell.language')}</MenuHeading>
            {locales.map((item) => (
              <MenuItem key={item.id} checked={item.id === locale} onSelect={() => void setLocale(item.id)}>
                {item.name}
              </MenuItem>
            ))}
          </Menu>
        </div>
      </header>

      <nav
        aria-label={t('nav.label')}
        className="row-start-3 flex items-center justify-around gap-1 px-2 lg:row-start-2 lg:flex-col lg:justify-start lg:gap-3 lg:px-3 lg:pt-3"
      >
        {DESTINATIONS.map((destination) => (
          <div key={destination.to} className="flex flex-1 justify-center lg:w-full lg:flex-none">
            <NavItem destination={destination} compact={false} badge={destination.to === '/review' && reviewOpen > 0 ? reviewBadge : undefined} />
          </div>
        ))}
      </nav>

      <main id="main" tabIndex={-1} className="row-start-2 mx-2 min-h-0 min-w-0 overflow-hidden rounded-lg bg-surface outline-none lg:col-start-2 lg:mb-4 lg:ml-0 lg:mr-4">
        {children}
      </main>

      <SnackbarHost />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  )
}
