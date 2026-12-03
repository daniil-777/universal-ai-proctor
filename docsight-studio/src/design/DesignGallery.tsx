import { useMemo, useState, type ReactNode } from 'react'

import { SegmentedButton } from '@/components/SegmentedButton'
import { useT, type MessageKey } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { iconNames } from '@/icons/names'
import { cx } from '@/lib/cx'

import { ComponentSpecimens } from './ComponentSpecimens'
import { ProductSpecimens } from './specimens/Product'
import { useMeasuredContrast } from './useMeasuredContrast'

type Mode = 'current' | 'compare'

const COLOUR_GROUPS: ReadonlyArray<{ title: MessageKey; pairs: ReadonlyArray<[string, string]> }> = [
  {
    title: 'design.colour.accent',
    pairs: [
      ['primary', 'on-primary'],
      ['primary-container', 'on-primary-container'],
      ['secondary', 'on-secondary'],
      ['secondary-container', 'on-secondary-container'],
      ['tertiary', 'on-tertiary'],
      ['tertiary-container', 'on-tertiary-container'],
    ],
  },
  {
    title: 'design.colour.surface',
    pairs: [
      ['background', 'on-surface'],
      ['surface', 'on-surface'],
      ['surface-container-lowest', 'on-surface'],
      ['surface-container-low', 'on-surface'],
      ['surface-container', 'on-surface'],
      ['surface-container-high', 'on-surface-variant'],
      ['surface-container-highest', 'on-surface-variant'],
      ['inverse-surface', 'inverse-on-surface'],
    ],
  },
  {
    title: 'design.colour.semantic',
    pairs: [
      ['error', 'on-error'],
      ['error-container', 'on-error-container'],
      ['success', 'on-success'],
      ['success-container', 'on-success-container'],
      ['warning', 'on-warning'],
      ['warning-container', 'on-warning-container'],
      ['info', 'on-info'],
      ['info-container', 'on-info-container'],
    ],
  },
]

const OUTLINES = ['outline', 'outline-variant'] as const

const OVERLAYS = ['title', 'paragraph', 'list', 'table', 'figure', 'caption', 'furniture', 'key-value', 'formula', 'checkbox', 'word', 'order', 'evidence', 'selected', 'heat-low', 'heat-mid', 'heat-high'] as const

const TYPE_SCALE = [
  ['display-lg', '57/64'],
  ['display-md', '45/52'],
  ['display-sm', '36/44'],
  ['headline-lg', '32/40'],
  ['headline-md', '28/36'],
  ['headline-sm', '24/32'],
  ['title-lg', '22/28'],
  ['title-md', '16/24 · 500'],
  ['title-sm', '14/20 · 500'],
  ['body-lg', '16/24'],
  ['body-md', '14/20'],
  ['body-sm', '12/16'],
  ['label-lg', '14/20 · 500'],
  ['label-md', '12/16 · 500'],
  ['label-sm', '11/16 · 500'],
  ['dense', '13/20'],
  ['code', '12/18 · Roboto Mono'],
] as const

// Written out so Tailwind sees every class name.
const TYPE_CLASS: Record<(typeof TYPE_SCALE)[number][0], string> = {
  'display-lg': 'text-display-lg',
  'display-md': 'text-display-md',
  'display-sm': 'text-display-sm',
  'headline-lg': 'text-headline-lg',
  'headline-md': 'text-headline-md',
  'headline-sm': 'text-headline-sm',
  'title-lg': 'text-title-lg',
  'title-md': 'text-title-md',
  'title-sm': 'text-title-sm',
  'body-lg': 'text-body-lg',
  'body-md': 'text-body-md',
  'body-sm': 'text-body-sm',
  'label-lg': 'text-label-lg',
  'label-md': 'text-label-md',
  'label-sm': 'text-label-sm',
  dense: 'text-dense',
  code: 'font-mono text-code',
}

const SHAPES = [
  ['extra-small', '4'],
  ['small', '8'],
  ['medium', '12'],
  ['large', '16'],
  ['extra-large', '28'],
  ['full', '∞'],
] as const

const EASINGS = ['standard', 'standard-decelerate', 'standard-accelerate', 'emphasized-decelerate', 'emphasized-accelerate', 'linear'] as const
const DURATIONS = ['short2', 'short4', 'medium2', 'medium4', 'long2'] as const

/** A colour role with its paired text colour and the contrast between them, measured in the browser. */
function ColourSwatch({ role, on }: { role: string; on: string }) {
  const { ref, ratio } = useMeasuredContrast<HTMLDivElement>()
  return (
    <div
      ref={ref}
      className="flex min-h-[72px] flex-col justify-between rounded-sm p-3 shadow-[inset_0_0_0_1px_var(--md-sys-color-outline-variant)]"
      style={{ backgroundColor: `var(--md-sys-color-${role})`, color: `var(--md-sys-color-${on})` }}
    >
      <span className="font-mono text-code">{role}</span>
      <span className="flex items-baseline justify-between gap-2 text-body-sm">
        <span>{on}</span>
        {ratio !== null && (
          <span className="tabular">
            {ratio.toFixed(1)}:1 {ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA 3:1' : ''}
          </span>
        )}
      </span>
    </div>
  )
}

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="m-0 text-headline-sm">
          {title}
        </h2>
        {lead && <p className="m-0 max-w-[72ch] text-on-surface-variant">{lead}</p>}
      </div>
      {children}
    </section>
  )
}

function Tokens({ scope }: { scope: string }) {
  const t = useT()
  const [play, setPlay] = useState(false)
  return (
    <div className="flex flex-col gap-12">
      <Section id={`${scope}-colour`} title={t('design.colour')} lead={t('design.colour.lead')}>
        {COLOUR_GROUPS.map((group) => (
          <div key={group.title} className="flex flex-col gap-2">
            <h3 className="m-0 text-label-lg text-on-surface-variant">{t(group.title)}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-2">
              {group.pairs.map(([role, on]) => (
                <ColourSwatch key={role} role={role} on={on} />
              ))}
            </div>
          </div>
        ))}
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-label-lg text-on-surface-variant">{t('design.colour.outline')}</h3>
          <div className="flex flex-wrap gap-6">
            {OUTLINES.map((role) => (
              <div key={role} className="flex items-center gap-3">
                <span className="h-10 w-24 rounded-sm" style={{ boxShadow: `inset 0 0 0 1px var(--md-sys-color-${role})` }} />
                <span className="font-mono text-code">{role}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-label-lg text-on-surface-variant">{t('design.colour.overlay')}</h3>
          <p className="m-0 max-w-[72ch] text-body-sm text-on-surface-variant">{t('design.colour.overlay.lead')}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-sm bg-[var(--ds-overlay-contrast)] p-4 text-[var(--ds-overlay-ink)]">
            {OVERLAYS.map((name) => (
              <span key={name} className="inline-flex items-center gap-2 font-mono text-code">
                <span className="size-4 rounded-[3px]" style={{ background: `var(--ds-overlay-${name})` }} />
                {name}
              </span>
            ))}
          </div>
        </div>
      </Section>

      <Section id={`${scope}-type`} title={t('design.type')} lead={t('design.type.lead')}>
        <div className="flex flex-col">
          {TYPE_SCALE.map(([name, metrics]) => (
            <div key={name} className="grid grid-cols-[140px_minmax(0,1fr)] items-baseline gap-4 border-t border-outline-variant py-2 first:border-t-0">
              <span className="flex flex-col">
                <span className="font-mono text-code">{name}</span>
                <span className="text-body-sm text-on-surface-variant">{metrics}</span>
              </span>
              <span className={cx(TYPE_CLASS[name], 'truncate')}>{name === 'code' ? 'p0003-e017 · sha256:9f2c41ab · {"total": 1340.44}' : t('design.type.sample')}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section id={`${scope}-shape`} title={t('design.shape')} lead={t('design.shape.lead')}>
        <div className="flex flex-wrap gap-4">
          {SHAPES.map(([name, radius]) => (
            <div key={name} className="flex flex-col items-center gap-2">
              <span className="flex size-20 items-center justify-center bg-secondary-container text-title-md text-on-secondary-container" style={{ borderRadius: `var(--md-sys-shape-corner-${name})` }}>
                {radius}
              </span>
              <span className="font-mono text-code">{name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section id={`${scope}-elevation`} title={t('design.elevation')} lead={t('design.elevation.lead')}>
        <div className="flex flex-wrap gap-6 rounded-md bg-surface-container-low p-6">
          {[0, 1, 2, 3].map((level) => (
            <span key={level} className="flex h-20 w-28 items-center justify-center rounded-md bg-surface text-title-sm" style={{ boxShadow: `var(--md-sys-elevation-level${level})` }}>
              {t('design.elevation.level', { level })}
            </span>
          ))}
        </div>
      </Section>

      <Section id={`${scope}-state`} title={t('design.state')} lead={t('design.state.lead')}>
        <div className="flex flex-wrap gap-4">
          {(
            [
              ['design.state.enabled', 0],
              ['design.state.hover', 0.08],
              ['design.state.focus', 0.1],
              ['design.state.pressed', 0.1],
            ] as const
          ).map(([key, opacity]) => (
            <span key={key} className="relative flex h-14 w-32 items-center justify-center overflow-hidden rounded-full text-label-lg text-primary shadow-[inset_0_0_0_1px_var(--md-sys-color-outline)]">
              <span className="absolute inset-0 bg-current" style={{ opacity }} aria-hidden="true" />
              <span className="relative">
                {t(key)} {opacity > 0 ? `${opacity * 100}%` : ''}
              </span>
            </span>
          ))}
          <span className="flex h-14 w-32 items-center justify-center rounded-full text-label-lg text-primary outline outline-2 outline-offset-2 outline-primary">{t('design.state.ring')}</span>
        </div>
      </Section>

      <Section id={`${scope}-motion`} title={t('design.motion')} lead={t('design.motion.lead')}>
        <div className="flex flex-col gap-2">
          <div>
            <button type="button" className="ds-btn ds-state" data-variant="tonal" onClick={() => setPlay(!play)}>
              {t('design.motion.play')}
            </button>
          </div>
          {EASINGS.map((easing) => (
            <div key={easing} className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
              <span className="font-mono text-code">{easing}</span>
              <span className="relative h-6 rounded-full bg-surface-container">
                <span
                  className="absolute top-1 size-4 rounded-full bg-primary"
                  style={{
                    left: play ? 'calc(100% - 20px)' : '4px',
                    transition: `left var(--md-sys-motion-duration-long2) var(--md-sys-motion-easing-${easing})`,
                  }}
                />
              </span>
            </div>
          ))}
          <p className="m-0 font-mono text-code text-on-surface-variant">{DURATIONS.map((name) => `duration-${name}`).join(' · ')}</p>
        </div>
      </Section>

      <Section id={`${scope}-icons`} title={t('design.icons')} lead={t('design.icons.lead', { count: iconNames.length })}>
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-3 gap-y-1 p-0">
          {iconNames.map((name) => (
            <li key={name} className="flex h-8 items-center gap-2 text-on-surface-variant">
              <Icon name={name} />
              <span className="truncate font-mono text-code">{name}</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}

function Column({ theme, children }: { theme?: 'light' | 'dark'; children: ReactNode }) {
  const t = useT()
  if (!theme) return <div className="flex min-w-0 flex-col gap-12">{children}</div>
  return (
    <div data-theme={theme} className="ds-theme-scope flex min-w-0 flex-col gap-12 rounded-lg p-6 shadow-[inset_0_0_0_1px_var(--md-sys-color-outline-variant)]">
      <p className="m-0 text-label-lg text-on-surface-variant">{t(theme === 'light' ? 'theme.light' : 'theme.dark')}</p>
      {children}
    </div>
  )
}

/** /design: every token and every component in all its states. The review surface of the design system. */
export function DesignGallery() {
  const t = useT()
  const [mode, setMode] = useState<Mode>('current')
  const [part, setPart] = useState<'tokens' | 'components' | 'product'>('tokens')
  const themes = useMemo<Array<'light' | 'dark' | undefined>>(() => (mode === 'compare' ? ['light', 'dark'] : [undefined]), [mode])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[1560px] flex-col gap-8 px-6 pb-20 pt-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="m-0 text-headline-md">{t('design.title')}</h1>
            <p className="m-0 max-w-[72ch] text-on-surface-variant">{t('design.lead')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedButton
              label={t('design.part')}
              value={part}
              onChange={setPart}
              options={[
                { value: 'tokens', label: t('design.part.tokens') },
                { value: 'components', label: t('design.part.components') },
                { value: 'product', label: t('design.part.product') },
              ]}
            />
            <SegmentedButton
              label={t('design.mode')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'current', label: t('design.mode.current'), icon: 'contrast' },
                { value: 'compare', label: t('design.mode.compare') },
              ]}
            />
          </div>
        </header>

        <div className={cx('grid gap-6', mode === 'compare' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1')}>
          {themes.map((theme) => {
            const scope = theme ?? 'page'
            return (
              <Column key={scope} theme={theme}>
                {part === 'tokens' && <Tokens scope={scope} />}
                {part === 'components' && <ComponentSpecimens scope={scope} layout={mode === 'compare' ? 1 : 2} />}
                {part === 'product' && <ProductSpecimens scope={scope} />}
              </Column>
            )
          })}
        </div>
      </div>
    </div>
  )
}
