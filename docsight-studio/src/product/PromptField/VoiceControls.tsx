import { useEffect, useRef, useState } from 'react'

import type { VoiceLanguage } from '@/api/types'
import { Button, IconButton } from '@/components/Button'
import { AssistChip } from '@/components/Chip'
import { Dialog } from '@/components/Dialog'
import { Menu, MenuItem } from '@/components/Menu'
import { CircularProgress, LinearProgress } from '@/components/Progress'
import { Tooltip } from '@/components/Tooltip'
import type { VoiceInput } from '@/hooks/useVoiceInput'
import { useLocale, useT } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { formatClock, formatNumber } from '@/lib/format'

import { unavailableText, VOICE_LANGUAGES } from './voiceText'

/** The chip that picks the dictation language: Auto, English, Deutsch, Français, Italiano. */
export function LanguageChip({ value, onChange, supported, disabled }: { value: VoiceLanguage; onChange: (value: VoiceLanguage) => void; supported: readonly string[]; disabled?: boolean }) {
  const t = useT()
  const name = (id: VoiceLanguage) => VOICE_LANGUAGES.find((item) => item.id === id)?.name ?? t('voice.language.auto')
  return (
    <Menu
      label={t('voice.language.label')}
      placement="top-start"
      trigger={(props) => (
        <Tooltip content={t('voice.language.label')} describe={false} placement="top">
          <AssistChip icon="language" trailingIcon="arrow_drop_down" aria-label={t('voice.language.current', { language: name(value) })} disabled={disabled} {...props}>
            {name(value)}
          </AssistChip>
        </Tooltip>
      )}
    >
      {VOICE_LANGUAGES.map((item) => (
        <MenuItem
          key={item.id}
          checked={item.id === value}
          disabled={item.id !== 'auto' && supported.length > 0 && !supported.includes(item.id)}
          onSelect={() => onChange(item.id)}
        >
          {name(item.id)}
        </MenuItem>
      ))}
    </Menu>
  )
}

const HISTORY = 28

/** The live input level as a short scrolling waveform. Also exposed as a meter for assistive technology. */
export function LevelMeter({ level, elapsedMs }: { level: number; elapsedMs: number }) {
  const t = useT()
  // Mounted in the middle of a recording (a remount, the gallery): start from a plausible trace, not from silence.
  const [history, setHistory] = useState<number[]>(() => Array.from({ length: HISTORY }, (_, index) => (elapsedMs > 0 ? level * (0.3 + 0.7 * Math.abs(Math.sin(index * 1.7))) : 0)))
  const last = useRef(-1)
  useEffect(() => {
    if (elapsedMs === last.current) return
    last.current = elapsedMs
    setHistory((previous) => [...previous.slice(1), level])
  }, [level, elapsedMs])
  return (
    <span
      role="meter"
      aria-label={t('voice.level')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(level * 100)}
      className="flex h-8 items-center gap-[3px]"
    >
      {history.map((value, index) => (
        <span
          key={index}
          aria-hidden="true"
          className="w-[3px] rounded-full bg-error transition-[height] duration-short2 ease-standard"
          style={{ height: `${Math.max(12, Math.min(100, value * 100))}%`, opacity: 0.35 + (index / HISTORY) * 0.65 }}
        />
      ))}
    </span>
  )
}

export interface MicButtonProps {
  voice: VoiceInput
}

function megabytes(bytes: number, locale: string): string {
  const mb = bytes / 1_000_000
  return mb >= 1000 ? `${formatNumber(mb / 1000, locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB` : `${formatNumber(mb, locale, { maximumFractionDigits: 0 })} MB`
}

/**
 * The consent dialog for the speech model. It states the model, its size and that audio stays on this
 * machine; after "Download" it stays open and shows the progress, and it can be hidden while the download
 * goes on. Nothing is downloaded before the person says yes.
 */
function ModelDialog({ voice, open, onClose }: { voice: VoiceInput; open: boolean; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const { state } = voice
  const privacy = (
    <p className="mt-3 flex items-start gap-2 text-on-surface">
      <Icon name="lock" className="mt-0.5" />
      <span>{t('voice.consent.privacy')}</span>
    </p>
  )

  if (state.status === 'pulling') {
    const known = state.totalBytes !== null && state.totalBytes > 0 && state.progressBytes !== null
    const share = known ? Math.min(1, state.progressBytes! / state.totalBytes!) : undefined
    return (
      <Dialog open={open} onClose={onClose} icon="download" title={t('voice.pull.title')} actions={<Button onClick={onClose}>{t('voice.pull.hide')}</Button>}>
        <p className="mb-3">{t('voice.pulling', { model: state.model })}</p>
        <LinearProgress value={share} label={t('voice.pulling', { model: state.model })} />
        <p className="tabular mt-2 text-body-sm" aria-live="polite">
          {known ? t('voice.pull.progress', { done: megabytes(state.progressBytes!, locale), total: megabytes(state.totalBytes!, locale) }) : t('voice.pull.starting')}
        </p>
        {privacy}
      </Dialog>
    )
  }
  if (state.status === 'error' && state.retry === 'pull') {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        icon="error"
        title={t('voice.error.modelPullFailed')}
        actions={
          <>
            <Button onClick={onClose}>{t('common.close')}</Button>
            <Button variant="filled" onClick={voice.retry}>
              {t('common.retry')}
            </Button>
          </>
        }
      >
        <p>{state.detail || t('voice.pull.failed')}</p>
      </Dialog>
    )
  }
  if (state.status !== 'needs-model') return null
  const size = state.sizeMb === null ? null : megabytes(state.sizeMb * 1_000_000, locale)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon="download"
      title={t('voice.consent.title')}
      actions={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="filled" onClick={voice.confirmModel}>
            {t('voice.consent.confirm')}
          </Button>
        </>
      }
    >
      <p>{size ? t('voice.consent.body', { model: state.model, size }) : t('voice.consent.bodyNoSize', { model: state.model })}</p>
      {privacy}
    </Dialog>
  )
}

/**
 * The microphone button in each state that is not "recording": unavailable (with the reason as its tooltip),
 * checking, needs the model (opens the consent dialog), downloading the model, idle, asking for permission.
 */
export function MicButton({ voice }: MicButtonProps) {
  const t = useT()
  const [dialogOpen, setDialogOpen] = useState(false)
  const { state } = voice
  const modelFlow = state.status === 'needs-model' || state.status === 'pulling' || (state.status === 'error' && state.retry === 'pull')

  // Once the model is installed (or the flow is abandoned) the dialog has nothing left to say.
  useEffect(() => {
    if (!modelFlow) setDialogOpen(false)
  }, [modelFlow])

  let button
  if (state.status === 'unavailable') {
    button = (
      <IconButton icon="mic_off" label={t('voice.unavailable.label')} tooltip={unavailableText(state, t)} tooltipPlacement="top" aria-disabled="true" data-voice="unavailable" />
    )
  } else if (state.status === 'checking') {
    button = <IconButton icon="mic" label={t('voice.checking')} tooltipPlacement="top" aria-disabled="true" data-voice="checking" />
  } else if (state.status === 'pulling') {
    const known = state.totalBytes !== null && state.totalBytes > 0 && state.progressBytes !== null
    const label = t('voice.pulling', { model: state.model })
    button = (
      <Tooltip content={label} describe={false} placement="top">
        <button type="button" className="ds-icon-btn ds-state" data-variant="standard" data-size="md" data-voice="pulling" aria-label={t('voice.pull.show')} onClick={() => setDialogOpen(true)}>
          <CircularProgress size={22} value={known ? Math.min(1, state.progressBytes! / state.totalBytes!) : undefined} label={label} />
        </button>
      </Tooltip>
    )
  } else if (state.status === 'needs-model' || (state.status === 'error' && state.retry === 'pull')) {
    button = <IconButton icon="mic" label={t('voice.start')} tooltip={t('voice.needsModel.tooltip')} tooltipPlacement="top" data-voice="needs-model" onClick={() => setDialogOpen(true)} />
  } else if (state.status === 'requesting') {
    button = <IconButton icon="progress_activity" spin label={t('voice.requesting')} tooltipPlacement="top" aria-disabled="true" data-voice="requesting" />
  } else {
    button = <IconButton icon="mic" label={t('voice.start')} tooltipPlacement="top" data-voice="idle" onClick={voice.start} />
  }

  return (
    <>
      {button}
      {modelFlow && <ModelDialog voice={voice} open={dialogOpen} onClose={() => setDialogOpen(false)} />}
    </>
  )
}

/** The row shown while recording: live level, elapsed time, Stop, and Cancel (Esc). */
export function RecordingBar({ voice }: { voice: VoiceInput }) {
  const t = useT()
  if (voice.state.status !== 'recording') return null
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3" data-voice="recording">
      <span className="relative flex size-2.5 flex-none">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-error opacity-60" />
        <span className="relative inline-flex size-2.5 rounded-full bg-error" />
      </span>
      <span className="text-label-lg text-error" role="status">
        {t('voice.recording')}
      </span>
      <LevelMeter level={voice.state.level} elapsedMs={voice.state.elapsedMs} />
      <span className="tabular text-body-md text-on-surface-variant" role="timer" aria-label={t('voice.elapsed')}>
        {formatClock(voice.state.elapsedMs)}
      </span>
      <span className="flex-1" />
      <Button variant="text" size="sm" onClick={voice.cancel}>
        {t('common.cancel')}
      </Button>
      <Button variant="tonal" size="sm" icon="stop" onClick={voice.stop}>
        {t('voice.stop')}
      </Button>
    </div>
  )
}
