import type { Ref } from 'react'

import type { ReviewItem } from '@/api/types'
import { Banner } from '@/components/Banner'
import { Button, IconButton } from '@/components/Button'
import { ConfidenceBar } from '@/components/ConfidenceBar'
import { Select } from '@/components/Select'
import { fieldStatusMeta } from '@/components/status'
import { StatusChip } from '@/components/StatusChip'
import { TextField } from '@/components/TextField'
import { useT, type MessageKey } from '@/i18n'
import { Icon } from '@/icons/Icon'

const REASON_KEYS: Record<string, MessageKey> = {
  misread: 'review.reason.misread',
  wrong_region: 'review.reason.wrongRegion',
  wrong_field: 'review.reason.wrongField',
  document_error: 'review.reason.documentError',
  other: 'review.reason.other',
}

export interface DecisionPanelProps {
  item: ReviewItem
  /** The value in the field: the proposed one, or what the reviewer has typed. */
  value: string
  onValueChange: (value: string) => void
  /** The reviewer changed the value. */
  changed: boolean
  onReset: () => void
  /** The reviewer changed the value or drew a new evidence box. */
  correcting: boolean
  /** Page of the evidence. */
  page: number
  /** A new evidence box has been drawn. */
  hasNewBox: boolean
  onDiscardBox: () => void
  /** Reason codes the service accepts; the built-in ones when it sent none. */
  reasonCodes: readonly string[]
  reasonCode: string | null
  onReasonChange: (code: string) => void
  /** A decision that needs a reason was tried without one. */
  reasonMissing: boolean
  onAccept: () => void
  onCorrect: () => void
  onNotInDocument: () => void
  valueRef?: Ref<HTMLInputElement>
}

/** The id of the reason select, so that the workspace can move focus to it when a reason is missing. */
export const REASON_FIELD_ID = 'review-reason'

/** The right pane of Review: the field in question, why it is here, and the three decisions. */
export function DecisionPanel({
  item,
  value,
  onValueChange,
  changed,
  onReset,
  correcting,
  page,
  hasNewBox,
  onDiscardBox,
  reasonCodes,
  reasonCode,
  onReasonChange,
  reasonMissing,
  onAccept,
  onCorrect,
  onNotInDocument,
  valueRef,
}: DecisionPanelProps) {
  const t = useT()
  const tone = fieldStatusMeta[item.value.status].tone
  const codes = reasonCodes.length > 0 ? reasonCodes : Object.keys(REASON_KEYS)
  const reasons = codes.map((code) => ({ value: code, label: REASON_KEYS[code] ? t(REASON_KEYS[code]) : code }))
  const hasEvidence = item.value.evidence.length > 0

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={t('review.decision')}>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <h2 className="m-0 truncate font-mono text-title-md">{item.field.name}</h2>
            <span className="text-body-sm text-on-surface-variant">{item.field.description}</span>
          </div>
          <StatusChip status={item.value.status} />
        </div>

        <Banner tone={tone === 'error' ? 'error' : 'warning'}>{item.reason}</Banner>

        <TextField
          ref={valueRef}
          label={item.field.unit ? t('review.value.unit', { unit: item.field.unit }) : t('review.value')}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          supportingText={item.value.raw !== null ? t('review.value.raw', { raw: item.value.raw }) : undefined}
          trailing={changed ? <IconButton icon="undo" size="sm" label={t('review.value.reset')} onClick={onReset} /> : undefined}
        />

        <div className="flex items-center gap-3">
          <span className="text-label-md text-on-surface-variant">{t('confidence.label')}</span>
          <ConfidenceBar value={item.value.confidence} tone={tone} showValue className="flex-1" />
        </div>

        {item.alternatives.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-label-md text-on-surface-variant">{t('review.alternatives')}</span>
            <ul className="m-0 flex list-none flex-col p-0">
              {item.alternatives.map((reading, index) => (
                <li key={index} className="flex items-center gap-2 border-t border-outline-variant py-1.5 text-dense first:border-t-0">
                  <span className="min-w-0 flex-1 truncate">{reading.text}</span>
                  <span className="flex-none font-mono text-code text-on-surface-variant">
                    {reading.provenance.engine} L{reading.provenance.level}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex items-center gap-2 text-dense">
          <Icon name="crop_free" className="text-on-surface-variant" />
          <span className="min-w-0 flex-1">{hasNewBox ? t('review.evidence.new', { page }) : hasEvidence ? t('review.evidence.current', { page }) : t('review.evidence.none')}</span>
          {hasNewBox && (
            <Button size="sm" onClick={onDiscardBox}>
              {t('review.evidence.discard')}
            </Button>
          )}
        </div>

        <Select
          id={REASON_FIELD_ID}
          label={t('review.reason')}
          value={reasonCode}
          onChange={onReasonChange}
          options={reasons}
          error={reasonMissing ? t('review.reason.required') : undefined}
          supportingText={t('review.reason.help')}
        />
      </div>

      <div className="flex flex-none flex-col gap-2 border-t border-outline-variant px-5 py-4">
        <div className="grid grid-cols-2 gap-2">
          <Button variant="filled" icon="check" aria-keyshortcuts="A" onClick={onAccept} disabled={correcting}>
            {t('review.accept')}
          </Button>
          <Button variant="tonal" icon="edit" aria-keyshortcuts="C" onClick={onCorrect}>
            {correcting ? t('review.correct.save') : t('review.correct')}
          </Button>
        </div>
        <Button variant="outlined" icon="do_not_disturb_on" aria-keyshortcuts="N" onClick={onNotInDocument}>
          {t('review.notInDocument')}
        </Button>
      </div>
    </section>
  )
}
