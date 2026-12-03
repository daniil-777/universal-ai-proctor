import { useT } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { cx } from '@/lib/cx'

import { fieldStatusMeta, stageStatusMeta, type FieldStatus, type StageStatus } from './status'
import { Tooltip } from './Tooltip'

type Common = {
  /** `chip`: tinted container with icon and word. `plain`: icon and word. `icon`: icon only, word as its name. */
  variant?: 'chip' | 'plain' | 'icon'
  className?: string
}
export type StatusChipProps = Common &
  ({ kind?: 'field'; status: FieldStatus } | { kind: 'stage'; status: StageStatus })

/** A field or stage-run status. Colour, icon and word together, so it reads without colour vision. */
export function StatusChip(props: StatusChipProps) {
  const t = useT()
  const { variant = 'chip', className } = props
  const meta = props.kind === 'stage' ? stageStatusMeta[props.status] : fieldStatusMeta[props.status]
  const label = t(meta.label)
  const filled = meta.icon !== 'progress_activity'

  if (variant === 'icon') {
    return (
      <Tooltip content={label} describe={false}>
        <span className={cx('ds-status', className)} data-variant="icon" data-tone={meta.tone} data-status={props.status}>
          <Icon name={meta.icon} filled={filled} spin={meta.spin} label={label} />
        </span>
      </Tooltip>
    )
  }
  return (
    <span className={cx('ds-status', className)} data-variant={variant} data-tone={meta.tone} data-status={props.status}>
      <Icon name={meta.icon} filled={filled} spin={meta.spin} />
      {label}
    </span>
  )
}
