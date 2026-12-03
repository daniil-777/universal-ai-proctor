import { useState } from 'react'

import { Button, Fab, IconButton } from '@/components/Button'
import { Checkbox } from '@/components/Checkbox'
import { AssistChip, FilterChip, InputChip } from '@/components/Chip'
import { SegmentedButton } from '@/components/SegmentedButton'
import { Select } from '@/components/Select'
import { fieldStatuses, stageStatuses } from '@/components/status'
import { StatusChip } from '@/components/StatusChip'
import { Switch } from '@/components/Switch'
import { TabPanel, Tabs } from '@/components/Tabs'
import { TextArea, TextField } from '@/components/TextField'
import { useT } from '@/i18n'

import { Row, Specimen } from '../Specimen'

/** Actions and inputs: buttons, chips, status chips, fields, selection controls and tabs. */
export function InputSpecimens({ scope }: { scope: string }) {
  const t = useT()
  const [filterOn, setFilterOn] = useState(true)
  const [chips, setChips] = useState(['invoice_07.pdf', 'scan_0113.jpg'])
  const [text, setText] = useState('INV-2026-0412')
  const [select, setSelect] = useState<string | null>('misread')
  const [switchOn, setSwitchOn] = useState(true)
  const [checked, setChecked] = useState(true)
  const [segment, setSegment] = useState('working')
  const [tab, setTab] = useState('output')
  const reasons = [
    { value: 'misread', label: t('review.reason.misread') },
    { value: 'wrong_region', label: t('review.reason.wrongRegion') },
    { value: 'wrong_field', label: t('review.reason.wrongField') },
    { value: 'other', label: t('review.reason.other'), disabled: true },
  ]

  return (
    <>
      <Specimen title="Button" note={t('design.note.button')}>
        <Row>
          <Button variant="filled">{t('prompt.plan')}</Button>
          <Button variant="tonal">{t('results.export')}</Button>
          <Button variant="outlined">{t('ask.plan.edit')}</Button>
          <Button variant="text">{t('common.cancel')}</Button>
        </Row>
        <Row>
          <Button variant="filled" icon="play_arrow">
            {t('ask.plan.run')}
          </Button>
          <Button variant="tonal" icon="download">
            {t('results.export')}
          </Button>
          <Button variant="outlined" icon="refresh">
            {t('common.retry')}
          </Button>
          <Button variant="text" icon="undo">
            {t('common.undo')}
          </Button>
        </Row>
        <Row>
          <Button variant="filled" disabled>
            {t('design.state.disabled')}
          </Button>
          <Button variant="tonal" disabled>
            {t('design.state.disabled')}
          </Button>
          <Button variant="outlined" disabled>
            {t('design.state.disabled')}
          </Button>
          <Button variant="text" disabled>
            {t('design.state.disabled')}
          </Button>
          <Button variant="filled" loading>
            {t('common.loading')}
          </Button>
        </Row>
        <Row>
          <Button variant="filled" tone="error" icon="delete">
            {t('design.sample.delete')}
          </Button>
          <Button variant="text" tone="error">
            {t('design.sample.delete')}
          </Button>
          <Button variant="filled" size="sm">
            {t('design.sample.compact')}
          </Button>
          <Button variant="outlined" size="sm" icon="refresh">
            {t('inspect.rerun')}
          </Button>
        </Row>
      </Specimen>

      <Specimen title="IconButton · Fab" note={t('design.note.iconButton')}>
        <Row>
          <IconButton icon="search" label={t('shell.search.label')} />
          <IconButton icon="layers" label={t('viewer.toggleLayers')} selected />
          <IconButton icon="mic" label={t('voice.start')} variant="tonal" />
          <IconButton icon="add" label={t('shell.job.new')} variant="filled" />
          <IconButton icon="tune" label={t('ask.advanced')} variant="outlined" />
          <IconButton icon="delete" label={t('design.sample.delete')} tone="error" />
          <IconButton icon="mic_off" label={t('voice.unavailable.label')} disabled />
          <IconButton icon="zoom_in" label={t('viewer.zoomIn')} size="sm" />
          <IconButton icon="close" label={t('common.close')} size="sm" variant="tonal" />
        </Row>
        <Row>
          <Fab icon="add" label={t('shell.job.new')} />
          <Fab icon="add" label={t('shell.job.new')} extended />
          <Fab icon="edit" label={t('review.correct')} variant="primary" />
          <Fab icon="mic" label={t('voice.start')} variant="surface" size="sm" />
        </Row>
      </Specimen>

      <Specimen title="Chip" note={t('design.note.chip')}>
        <Row>
          <AssistChip>{t('examples.invoices.label')}</AssistChip>
          <AssistChip icon="language" trailingIcon="arrow_drop_down">
            Deutsch
          </AssistChip>
          <AssistChip disabled>{t('design.state.disabled')}</AssistChip>
          <FilterChip selected={filterOn} onSelectedChange={setFilterOn}>
            {t('viewer.layer.words')}
          </FilterChip>
          <FilterChip selected={!filterOn} onSelectedChange={(on) => setFilterOn(!on)} icon="flag">
            {t('status.field.flagged')}
          </FilterChip>
        </Row>
        <Row>
          {chips.map((name) => (
            <InputChip key={name} icon={name.endsWith('.pdf') ? 'picture_as_pdf' : 'image'} onRemove={() => setChips(chips.filter((item) => item !== name))}>
              {name}
            </InputChip>
          ))}
          {chips.length < 2 && (
            <Button size="sm" onClick={() => setChips(['invoice_07.pdf', 'scan_0113.jpg'])}>
              {t('common.undo')}
            </Button>
          )}
        </Row>
      </Specimen>

      <Specimen title="StatusChip" note={t('design.note.status')}>
        {(['chip', 'plain', 'icon'] as const).map((variant) => (
          <Row key={variant}>
            {fieldStatuses.map((status) => (
              <StatusChip key={status} status={status} variant={variant} />
            ))}
            <span className="mx-1 h-5 w-px bg-outline-variant" aria-hidden="true" />
            {stageStatuses.map((status) => (
              <StatusChip key={status} kind="stage" status={status} variant={variant} />
            ))}
          </Row>
        ))}
      </Specimen>

      <Specimen title="TextField · TextArea" note={t('design.note.field')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label={t('review.value')} defaultValue="" />
          <TextField label={t('review.value')} value={text} onChange={(event) => setText(event.target.value)} supportingText={t('review.value.raw', { raw: 'INV-2026-O412' })} />
          <TextField label={t('prompt.path.label')} mono defaultValue="/srv/inbox/2026-03" leadingIcon="folder_open" />
          <TextField label={t('review.value')} defaultValue="12.O3.2026" error={t('design.sample.fieldError')} />
          <TextField label={t('design.state.disabled')} defaultValue="CHF 1 340.44" disabled />
          <TextField size="sm" label={t('results.filter.label')} placeholder={t('results.filter.placeholder')} leadingIcon="search" />
          <TextArea className="sm:col-span-2" label={t('design.sample.notes')} defaultValue={t('examples.invoices.text')} supportingText={t('prompt.submitHint')} />
        </div>
      </Specimen>

      <Specimen title="Select" note={t('design.note.select')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t('review.reason')} value={select} onChange={setSelect} options={reasons} supportingText={t('review.reason.help')} />
          <Select label={t('review.reason')} value={null} onChange={setSelect} options={reasons} error={t('review.reason.required')} />
          <Select label={t('design.state.disabled')} value="misread" onChange={setSelect} options={reasons} disabled />
          <Select size="sm" label={t('review.reason')} value={select} onChange={setSelect} options={reasons} placeholder={t('review.reason')} />
        </div>
      </Specimen>

      <Specimen title="Switch · Checkbox · SegmentedButton">
        <Row>
          <Switch checked={switchOn} onChange={setSwitchOn} label={t('ask.advanced.remote')} />
          <Switch checked={false} onChange={() => undefined} aria-label={t('design.state.disabled')} disabled />
          <Switch checked onChange={() => undefined} aria-label={t('design.state.disabled')} disabled />
        </Row>
        <Row>
          <Checkbox checked={checked} onChange={setChecked} label={t('viewer.layer.layout')} />
          <Checkbox checked={false} onChange={() => undefined} label={t('viewer.layer.words')} />
          <Checkbox checked={false} indeterminate onChange={() => undefined} label={t('viewer.layers')} />
          <Checkbox checked onChange={() => undefined} label={t('design.state.disabled')} disabled />
          <Checkbox checked={false} onChange={() => undefined} label={t('design.sample.required')} invalid />
        </Row>
        <Row>
          <SegmentedButton
            label={t('inspect.variant')}
            value={segment}
            onChange={setSegment}
            options={[
              { value: 'original', label: t('inspect.variant.original') },
              { value: 'working', label: t('inspect.variant.working') },
            ]}
          />
          <SegmentedButton
            label={t('theme.label')}
            size="sm"
            value="system"
            onChange={() => undefined}
            options={[
              { value: 'light', label: t('theme.light'), icon: 'light_mode', iconOnly: true },
              { value: 'dark', label: t('theme.dark'), icon: 'dark_mode', iconOnly: true },
              { value: 'system', label: t('theme.system'), icon: 'computer', iconOnly: true },
            ]}
          />
          <SegmentedButton
            label={t('ask.advanced.level')}
            size="sm"
            value="3"
            onChange={() => undefined}
            options={[0, 1, 2, 3, 4].map((level) => ({ value: String(level), label: `L${level}`, disabled: level === 4 }))}
          />
        </Row>
      </Specimen>

      <Specimen title="Tabs">
        <div>
          <Tabs
            label={t('inspect.selection')}
            idBase={`${scope}-demo-tabs`}
            value={tab}
            onChange={setTab}
            items={[
              { value: 'output', label: t('inspect.tab.output') },
              { value: 'alternatives', label: t('inspect.tab.alternatives'), icon: 'rule' },
              { value: 'decisions', label: t('inspect.tab.decisions') },
              { value: 'json', label: t('inspect.tab.json'), disabled: true },
            ]}
          />
          <TabPanel idBase={`${scope}-demo-tabs`} value={tab} className="p-4 text-on-surface-variant">
            {t('design.sample.panel', { tab })}
          </TabPanel>
        </div>
      </Specimen>

    </>
  )
}
