import { useMemo, useState } from 'react'

import { ApiError } from '@/api/client'
import { useCreateJob, usePipelines, usePlan, useProfiles } from '@/api/hooks'
import { API_MODE, RUNS_JOBS, apiFetch, isServed } from '@/api/runtime'
import type { CascadeLevel, JobCreate, PlanResponse, ProfileId, ProfileInfo } from '@/api/types'
import { Banner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { Card } from '@/components/Card'
import { SegmentedButton } from '@/components/SegmentedButton'
import { Select } from '@/components/Select'
import { Skeleton, SkeletonGroup } from '@/components/Skeleton'
import { snackbar } from '@/components/snackbarStore'
import { Switch } from '@/components/Switch'
import { browserVoiceDeps } from '@/hooks/voiceBrowser'
import { useLocale, useT, type MessageKey } from '@/i18n'
import { Icon, type IconName } from '@/icons/Icon'
import { cx } from '@/lib/cx'
import { formatBytes, formatNumber, formatSeconds } from '@/lib/format'
import { EXAMPLE_REQUESTS, PromptField, useVoiceLanguage, type AttachedItem } from '@/product/PromptField'

import { JobCard } from './ask/JobCard'
import { describeError } from './errors'

const PROFILE_META: Record<ProfileId, { icon: IconName; name: MessageKey; body: MessageKey }> = {
  auto: { icon: 'bolt', name: 'profile.auto', body: 'profile.auto.body' },
  lite: { icon: 'speed', name: 'profile.lite', body: 'profile.lite.body' },
  standard: { icon: 'memory', name: 'profile.standard', body: 'profile.standard.body' },
  max: { icon: 'widgets', name: 'profile.max', body: 'profile.max.body' },
  cloud: { icon: 'cloud', name: 'profile.cloud', body: 'profile.cloud.body' },
}

const LEVELS: CascadeLevel[] = [0, 1, 2, 3, 4]

/**
 * The profiles a job accepts (JobCreate.profile), shown by name while GET /v1/profiles answers 501: the service
 * does not describe them before the planner (M07), so no speed, cost or availability is claimed here.
 */
const BASIC_PROFILES: ProfileInfo[] = (['auto', 'lite', 'standard', 'max', 'cloud'] as const).map((id) => ({
  id,
  available: true,
  reason: '',
  hint: '',
  needs: [],
  pages_per_minute: null,
  max_level: 3,
  remote: id === 'cloud',
  resolves_to: null,
}))

const notYet = (error: unknown) => error instanceof ApiError && (error.status === 501 || error.code === 'api.not_implemented')

/** One profile as a row of the picker: what it is, what it costs in time, and whether pages stay local. */
function ProfileRow({ profile, selected, onSelect }: { profile: ProfileInfo; selected: boolean; onSelect: () => void }) {
  const t = useT()
  const locale = useLocale()
  const meta = PROFILE_META[profile.id]
  const resolves = profile.resolves_to ? t(PROFILE_META[profile.resolves_to].name) : null
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={!profile.available || undefined}
      tabIndex={selected ? 0 : -1}
      data-profile={profile.id}
      className={cx(
        'ds-state grid w-full grid-cols-[24px_112px_minmax(0,1fr)_auto] items-center gap-x-3 border-0 border-t border-outline-variant px-4 py-3 text-left outline-offset-[-2px] first:border-t-0',
        selected ? 'bg-secondary-container text-on-secondary-container' : 'bg-transparent text-on-surface',
      )}
      onClick={() => profile.available && onSelect()}
    >
      <Icon name={selected ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} className={cx(selected ? 'text-primary' : 'text-on-surface-variant', !profile.available && 'opacity-40')} />
      <span className={cx('flex items-center gap-2 text-title-sm', !profile.available && 'text-on-surface-variant')}>
        <Icon name={meta.icon} size={20} className={selected ? '' : 'text-on-surface-variant'} />
        {t(meta.name)}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className={cx('text-body-md', !profile.available && 'text-on-surface-variant')}>
          {t(meta.body)}
          {resolves && <span className={selected ? '' : 'text-on-surface-variant'}> {t('profile.auto.resolves', { profile: resolves })}</span>}
        </span>
        {!profile.available && (
          <span className="text-body-sm text-on-surface-variant">
            <span className="font-medium text-on-surface">{t('profile.unavailable')}</span> {profile.reason}
            {profile.hint && <code className="ml-1.5 rounded-xs bg-surface-container-high px-1 text-code">{profile.hint}</code>}
          </span>
        )}
      </span>
      <span className={cx('flex flex-none flex-col items-end gap-0.5 text-body-sm', selected ? '' : 'text-on-surface-variant')}>
        {profile.pages_per_minute !== null && <span className="tabular">{t('profile.speed', { count: formatNumber(profile.pages_per_minute, locale) })}</span>}
        <span className="inline-flex items-center gap-1">
          <Icon name={profile.remote ? 'cloud' : 'lock'} size={16} />
          {profile.remote ? t('profile.remote') : t('profile.local')}
        </span>
      </span>
    </button>
  )
}

function PlanCard({ plan, onRun, onEdit, onCancel }: { plan: PlanResponse; onRun: () => void; onEdit: () => void; onCancel: () => void }) {
  const t = useT()
  const locale = useLocale()
  const { task, manifest, estimate } = plan
  const types = Object.entries(manifest.by_media_type)
  const facts: Array<{ label: string; value: string }> = [
    { label: t('ask.plan.files'), value: formatNumber(manifest.files, locale) },
    { label: t('ask.plan.size'), value: formatBytes(manifest.bytes, locale) },
    { label: t('ask.plan.duplicates'), value: formatNumber(manifest.duplicates, locale) },
    { label: t('ask.plan.time'), value: formatSeconds(estimate.seconds, locale) },
    { label: t('ask.plan.cost'), value: estimate.cost === null ? t('ask.plan.free') : `${formatNumber(estimate.cost, locale, { minimumFractionDigits: 2 })} ${estimate.currency ?? ''}` },
    { label: t('ask.plan.level'), value: `L${estimate.max_level}` },
  ]
  return (
    <Card variant="outlined" className="flex flex-col" aria-labelledby="plan-title" role="region">
      <div className="flex flex-wrap items-center gap-3 px-6 pt-5">
        <h2 id="plan-title" className="m-0 text-title-lg">
          {t('ask.plan.title')}
        </h2>
        <span className="ds-status" data-tone="primary">
          <Icon name="route" />
          {t(`task.${task.task}`)}
        </span>
        <span className="text-body-sm text-on-surface-variant">{t('ask.plan.planner', { planner: task.planner })}</span>
      </div>
      <dl className="m-0 grid grid-cols-3 gap-x-6 gap-y-4 px-6 py-5 md:grid-cols-6">
        {facts.map((fact) => (
          <div key={fact.label} className="flex flex-col gap-0.5">
            <dt className="text-label-md text-on-surface-variant">{fact.label}</dt>
            <dd className="tabular m-0 text-title-md">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {types.length > 0 && (
        <p className="m-0 px-6 pb-4 text-body-sm text-on-surface-variant">
          {types.map(([type, count]) => `${formatNumber(count, locale)} × ${type}`).join(' · ')}
        </p>
      )}
      {task.fields.length > 0 && (
        <div className="border-t border-outline-variant px-6 py-4">
          <h3 className="m-0 mb-2 text-label-lg text-on-surface-variant">{t('ask.plan.fields', { count: task.fields.length })}</h3>
          <table className="w-full border-collapse text-left text-dense">
            <thead>
              <tr className="text-label-md text-on-surface-variant">
                <th className="h-8 pr-4 font-medium">{t('ask.plan.field.name')}</th>
                <th className="h-8 pr-4 font-medium">{t('ask.plan.field.meaning')}</th>
                <th className="h-8 pr-4 font-medium">{t('ask.plan.field.type')}</th>
                <th className="h-8 font-medium">{t('ask.plan.field.checks')}</th>
              </tr>
            </thead>
            <tbody>
              {task.fields.map((field) => (
                <tr key={field.name} className="border-t border-outline-variant">
                  <td className="h-9 whitespace-nowrap pr-4 font-mono text-code">{field.name}</td>
                  <td className="h-9 pr-4">{field.description}</td>
                  <td className="h-9 whitespace-nowrap pr-4 text-on-surface-variant">
                    {field.type}
                    {field.unit ? ` · ${field.unit}` : ''}
                    {field.critical ? ` · ${t('ask.plan.field.critical')}` : field.required ? ` · ${t('ask.plan.field.required')}` : ''}
                  </td>
                  <td className="h-9 font-mono text-code text-on-surface-variant">{field.checks.join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {task.questions.length > 0 && (
        <div className="px-6 pb-4">
          <Banner tone="info" title={t('ask.plan.questions', { count: task.questions.length })}>
            <ul className="m-0 list-none p-0">
              {task.questions.map((question) => (
                <li key={question}>{question}</li>
              ))}
            </ul>
          </Banner>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-outline-variant px-6 py-4">
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button variant="outlined" icon="edit" onClick={onEdit}>
          {t('ask.plan.edit')}
        </Button>
        <Button variant="filled" icon="play_arrow" onClick={onRun}>
          {t('ask.plan.run')}
        </Button>
      </div>
    </Card>
  )
}

/** Workspace 1: drop documents, say what you want, pick a profile, review the plan before anything runs. */
export function AskWorkspace() {
  const t = useT()
  const [request, setRequest] = useState('')
  const [items, setItems] = useState<AttachedItem[]>([])
  const [language, setLanguage] = useVoiceLanguage() // the language picked last: naming it halves the wait
  const [profile, setProfile] = useState<ProfileId>('auto')
  const [advanced, setAdvanced] = useState(false)
  const [maxLevel, setMaxLevel] = useState<CascadeLevel>(3)
  const [allowRemote, setAllowRemote] = useState(false)
  const [pipeline, setPipeline] = useState('profile')
  const profiles = useProfiles()
  const plan = usePlan()
  const createJob = useCreateJob()
  const pipelines = usePipelines()
  const [budgetTouched, setBudgetTouched] = useState(false)
  const [startedJob, setStartedJob] = useState<string | null>(null)
  const [inputProblem, setInputProblem] = useState<MessageKey | null>(null)
  const basicProfiles = !isServed('GET /v1/profiles') || (profiles.isError && notYet(profiles.error))
  const profileItems = profiles.data ?? (basicProfiles ? BASIC_PROFILES : [])
  const voiceDeps = useMemo(() => browserVoiceDeps(apiFetch), [])
  const examples = useMemo(() => EXAMPLE_REQUESTS.map((example) => ({ id: example.id, label: t(example.label), text: t(example.text) })), [t])

  /** The live service: start the job at once (planning before a run arrives with M07). */
  const startJob = () => {
    const paths = items.filter((item) => item.kind === 'path').map((item) => item.name)
    const files = items.flatMap((item) => item.files ?? [])
    setInputProblem(null)
    if (paths.length === 0 && files.length === 0) return setInputProblem('ask.job.empty')
    if (paths.length > 0 && files.length > 0) return setInputProblem('ask.job.mixed')
    const ask = request.trim()
    // Sent only when changed: the service refuses a limit raised above its default.
    const budget = budgetTouched ? { max_level: maxLevel, allow_remote: allowRemote } : null
    const chosenPipeline = pipeline === 'profile' ? null : pipeline
    let body: JobCreate | FormData
    if (files.length > 0) {
      const form = new FormData()
      for (const file of files) form.append('files', file, file.webkitRelativePath || file.name)
      if (ask) form.set('ask', ask)
      form.set('profile', profile)
      if (budget) form.set('budget', JSON.stringify(budget))
      if (chosenPipeline) form.set('pipeline', chosenPipeline)
      body = form
    } else {
      body = { inputs: paths, ask: ask || null, profile, pipeline: chosenPipeline, ...(budget ? { budget } : {}) }
    }
    createJob.mutate({ body, idempotencyKey: crypto.randomUUID() }, { onSuccess: (job) => setStartedJob(job.id) })
  }

  const submit = () => {
    if (RUNS_JOBS) return startJob()
    plan.mutate({
      inputs: items.map((item) => item.name),
      ask: request.trim() || null,
      output_schema: null,
      profile,
      confirm_plan: true,
      budget: { max_level: maxLevel, allow_remote: allowRemote },
    })
  }

  const moveProfile = (delta: 1 | -1) => {
    const available = profileItems.filter((item) => item.available)
    const index = available.findIndex((item) => item.id === profile)
    const next = available[(index + delta + available.length) % available.length]
    if (next) {
      setProfile(next.id)
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-profile="${next.id}"]`)?.focus())
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[920px] flex-col gap-8 px-6 pb-16 pt-10 lg:pt-14">
        <header className="flex flex-col gap-2">
          <h1 id="ask-title" className="m-0 text-headline-lg text-on-surface">
            {t('ask.title')}
          </h1>
          <p className="m-0 max-w-[640px] text-body-lg text-on-surface-variant">{t('ask.lead')}</p>
        </header>

        <PromptField
          label={t('ask.title')}
          placeholder={t('prompt.placeholder')}
          value={request}
          onChange={setRequest}
          items={items}
          onItemsChange={setItems}
          onSubmit={submit}
          busy={plan.isPending || createJob.isPending}
          submit={RUNS_JOBS ? { label: t('ask.plan.run'), hint: t(API_MODE === 'local' ? 'prompt.runHint.local' : 'prompt.runHint'), icon: 'play_arrow' } : undefined}
          language={language}
          onLanguageChange={setLanguage}
          examples={plan.data || plan.isPending || startedJob ? [] : examples}
          voiceDeps={voiceDeps}
          serverPaths={API_MODE !== 'local'}
        />

        {inputProblem && (
          <Banner tone="warning" title={t(inputProblem)} onDismiss={() => setInputProblem(null)} />
        )}
        {createJob.isError && (
          <Banner tone="error" title={t('ask.job.failed')} actions={<Button onClick={startJob}>{t('common.retry')}</Button>}>
            {describeError(createJob.error, t)}
          </Banner>
        )}
        {startedJob && <JobCard jobId={startedJob} />}

        {plan.isPending && (
          <SkeletonGroup label={t('ask.plan.loading')}>
            <Card className="flex flex-col gap-4 p-6">
              <Skeleton width={160} height={24} />
              <div className="grid grid-cols-3 gap-6 md:grid-cols-6">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} height={40} />
                ))}
              </div>
              <Skeleton height={120} />
            </Card>
          </SkeletonGroup>
        )}
        {plan.isError && (
          <Banner tone="error" title={t('ask.plan.failed')} actions={<Button onClick={submit}>{t('common.retry')}</Button>}>
            {describeError(plan.error, t)}
          </Banner>
        )}
        {plan.data && !plan.isPending && (
          <PlanCard
            plan={plan.data}
            onCancel={() => plan.reset()}
            onEdit={() => snackbar.show(t('ask.plan.edit.later'))}
            onRun={() => snackbar.show(API_MODE === 'mock' ? t('ask.run.sample') : t('ask.run.started'))}
          />
        )}

        <section aria-labelledby="profile-title" className="flex flex-col gap-3">
          <div className="flex items-baseline gap-3">
            <h2 id="profile-title" className="m-0 text-title-md">
              {t('ask.profile.title')}
            </h2>
            <span className="text-body-sm text-on-surface-variant">{t('ask.profile.lead')}</span>
          </div>
          {profiles.isPending && !basicProfiles ? (
            <SkeletonGroup label={t('ask.profile.loading')} className="flex flex-col gap-2">
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} height={52} style={{ borderRadius: 12 }} />
              ))}
            </SkeletonGroup>
          ) : profiles.isError && !basicProfiles ? (
            <Banner tone="error" title={t('ask.profile.failed')} actions={<Button onClick={() => void profiles.refetch()}>{t('common.retry')}</Button>}>
              {describeError(profiles.error, t)}
            </Banner>
          ) : (
            <Card
              role="radiogroup"
              aria-labelledby="profile-title"
              className="flex flex-col overflow-hidden"
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight' || event.key === 'ArrowDown') moveProfile(1)
                else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') moveProfile(-1)
                else return
                event.preventDefault()
              }}
            >
              {basicProfiles && <p className="m-0 px-4 py-3 text-body-sm text-on-surface-variant">{t('ask.profile.basic')}</p>}
              {profileItems.map((item) => (
                <ProfileRow key={item.id} profile={item} selected={item.id === profile} onSelect={() => setProfile(item.id)} />
              ))}
            </Card>
          )}

          <div>
            <Button icon={advanced ? 'keyboard_arrow_up' : 'keyboard_arrow_down'} aria-expanded={advanced} aria-controls="ask-advanced" onClick={() => setAdvanced(!advanced)}>
              {t('ask.advanced')}
            </Button>
          </div>
          {advanced && (
            <Card id="ask-advanced" variant="filled" className="grid gap-6 p-6 md:grid-cols-2">
              <div className="flex flex-col gap-2">
                <span className="text-label-lg" id="max-level-label">
                  {t('ask.advanced.level')}
                </span>
                <SegmentedButton
                  label={t('ask.advanced.level')}
                  size="sm"
                  value={String(maxLevel)}
                  onChange={(value) => {
                    setMaxLevel(Number(value) as CascadeLevel)
                    setBudgetTouched(true)
                  }}
                  options={LEVELS.map((level) => ({ value: String(level), label: `L${level}` }))}
                />
                <span className="text-body-sm text-on-surface-variant">{t(`level.${maxLevel}`)}</span>
              </div>
              <Select
                label={t('ask.advanced.pipeline')}
                value={pipeline}
                onChange={setPipeline}
                supportingText={t('ask.advanced.pipeline.help')}
                options={[
                  { value: 'profile', label: t('ask.advanced.pipeline.profile') },
                  ...(RUNS_JOBS && pipelines.data
                    ? pipelines.data.map((item) => ({ value: item.id, label: `${item.name}.yaml` }))
                    : RUNS_JOBS
                      ? []
                      : [
                        { value: 'lite', label: 'lite.yaml' },
                        { value: 'standard', label: 'standard.yaml' },
                      ]),
                ]}
              />
              <div className="flex flex-col gap-1 md:col-span-2">
                <Switch
                  checked={allowRemote}
                  onChange={(value) => {
                    setAllowRemote(value)
                    setBudgetTouched(true)
                  }}
                  label={t('ask.advanced.remote')}
                />
                <span className="pl-[68px] text-body-sm text-on-surface-variant">{t('ask.advanced.remote.help')}</span>
              </div>
            </Card>
          )}
        </section>
      </div>
    </div>
  )
}
