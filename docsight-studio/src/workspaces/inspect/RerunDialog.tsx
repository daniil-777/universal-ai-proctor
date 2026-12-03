import { useMemo, useState } from 'react'

import { useEngines, useRerun, useStages } from '@/api/hooks'
import type { StageRun } from '@/api/types'
import { Banner } from '@/components/Banner'
import { Button } from '@/components/Button'
import { Dialog } from '@/components/Dialog'
import { Select } from '@/components/Select'
import { Skeleton } from '@/components/Skeleton'
import { Switch } from '@/components/Switch'
import { TextArea, TextField } from '@/components/TextField'
import { useT, type MessageKey } from '@/i18n'
import { changedValues, fieldsOf, initialText, parseField, type SchemaField } from '@/lib/schemaForm'

import { describeError } from '../errors'

const FIELD_ERRORS: Record<'number' | 'integer' | 'range' | 'json', MessageKey> = {
  number: 'inspect.rerun.error.number',
  integer: 'inspect.rerun.error.integer',
  range: 'inspect.rerun.error.range',
  json: 'inspect.rerun.error.json',
}

function Field({ field, text, onChange }: { field: SchemaField; text: string; onChange: (text: string) => void }) {
  const t = useT()
  const parsed = parseField(field, text)
  const error = parsed.ok ? undefined : t(FIELD_ERRORS[parsed.error], { min: String(field.minimum ?? '−∞'), max: String(field.maximum ?? '∞') })
  const help = field.description || undefined
  if (field.kind === 'boolean') {
    return (
      <div className="flex flex-col gap-1">
        <Switch checked={text === 'true'} onChange={(checked) => onChange(String(checked))} label={field.title} />
        {help && <span className="pl-[68px] text-body-sm text-on-surface-variant">{help}</span>}
      </div>
    )
  }
  if (field.kind === 'enum') {
    return <Select label={field.title} value={text || null} onChange={onChange} supportingText={help} options={(field.options ?? []).map((option) => ({ value: option, label: option }))} />
  }
  if (field.kind === 'json') {
    return <TextArea label={field.title} value={text} mono rows={2} onChange={(event) => onChange(event.target.value)} supportingText={help} error={error} />
  }
  return (
    <TextField
      label={field.title}
      value={text}
      mono={field.kind !== 'string'}
      inputMode={field.kind === 'integer' ? 'numeric' : field.kind === 'number' ? 'decimal' : undefined}
      onChange={(event) => onChange(event.target.value)}
      supportingText={help}
      error={error}
    />
  )
}

/**
 * "Re-run from here": the stage's configuration as a form generated from its JSON Schema, and the engine. Sends
 * only the values that differ from the defaults; the new run appears beside the old one in the timeline.
 */
export function RerunDialog({ open, onClose, jobId, run, scope }: { open: boolean; onClose: () => void; jobId: string; run: StageRun; scope: string }) {
  const t = useT()
  const stages = useStages(open)
  const engines = useEngines(open)
  const rerun = useRerun(jobId)
  const stage = stages.data?.find((item) => item.id === run.stage)
  const fields = useMemo(() => fieldsOf(stage?.config_schema), [stage])
  const [texts, setTexts] = useState<Record<string, string>>({})
  const family = run.engine?.split('.')[0] ?? null
  const choices = (engines.data ?? []).filter((engine) => family !== null && engine.id.startsWith(`${family}.`))
  const [engine, setEngine] = useState<string>(run.engine ?? '')
  const value = (field: SchemaField) => texts[field.name] ?? initialText(field)
  const invalid = fields.some((field) => !parseField(field, value(field)).ok)

  const submit = () => {
    const all = Object.fromEntries(fields.map((field) => [field.name, value(field)]))
    rerun.mutate(
      { stage: run.stage, scope, set: changedValues(fields, all), engine: engine && engine !== run.engine ? engine : null },
      { onSuccess: onClose },
    )
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon="refresh"
      title={t('inspect.rerun.title', { stage: run.stage })}
      actions={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="filled" icon="play_arrow" loading={rerun.isPending} aria-disabled={invalid || undefined} onClick={() => !invalid && submit()}>
            {t('inspect.rerun.run')}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pt-1">
        <p className="m-0 text-body-md text-on-surface-variant">{t('inspect.rerun.lead', { scope })}</p>
        {choices.length > 1 && (
          <Select
            label={t('inspect.rerun.engine')}
            value={engine || null}
            onChange={setEngine}
            options={choices.map((item) => ({ value: item.id, label: item.available ? item.id : `${item.id} · ${t('profile.unavailable')}` }))}
          />
        )}
        {stages.isPending ? (
          <Skeleton height={56} />
        ) : stages.isError ? (
          <Banner tone="error" title={t('inspect.rerun.failed')}>
            {describeError(stages.error, t)}
          </Banner>
        ) : fields.length === 0 ? (
          <p className="m-0 text-body-md">{t('inspect.rerun.noSettings')}</p>
        ) : (
          fields.map((field) => <Field key={field.name} field={field} text={value(field)} onChange={(text) => setTexts((current) => ({ ...current, [field.name]: text }))} />)
        )}
        {rerun.isError && (
          <Banner tone="error" title={t('inspect.rerun.failed')}>
            {describeError(rerun.error, t)}
          </Banner>
        )}
      </div>
    </Dialog>
  )
}
