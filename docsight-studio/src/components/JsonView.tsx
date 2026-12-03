import { useState } from 'react'

import { useT, type Translate } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { cx } from '@/lib/cx'

export interface JsonViewProps {
  value: unknown
  /** Names the tree for assistive technology. */
  label: string
  /** Objects and arrays above this depth start open. 1 opens the root only. */
  defaultExpandedDepth?: number
  className?: string
}

const PAGE = 100

type Kind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'

function kindOf(value: unknown): Kind {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  const type = typeof value
  if (type === 'object') return 'object'
  if (type === 'number' || type === 'bigint') return 'number'
  if (type === 'boolean') return 'boolean'
  return 'string'
}

function Node({ name, value, depth, openDepth, t }: { name: string | null; value: unknown; depth: number; openDepth: number; t: Translate }) {
  const kind = kindOf(value)
  const [open, setOpen] = useState(depth < openDepth)
  const [shown, setShown] = useState(PAGE)
  const key = name === null ? null : (
    <>
      <span className="ds-json__key">{name}</span>
      <span className="ds-json__meta">:</span>
    </>
  )

  if (kind !== 'object' && kind !== 'array') {
    const text = kind === 'string' ? JSON.stringify(value) : kind === 'null' ? 'null' : String(value)
    return (
      <li className="ds-json__row">
        {key}
        <span className="ds-json__value" data-type={kind}>
          {text}
        </span>
      </li>
    )
  }

  const entries: Array<[string, unknown]> =
    kind === 'array' ? (value as unknown[]).map((item, index) => [String(index), item]) : Object.entries(value as Record<string, unknown>)
  const summary =
    kind === 'array' ? t('json.items', { count: entries.length }) : t('json.keys', { count: entries.length })

  return (
    <li>
      <button type="button" className="ds-json__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron_right" />
        {key}
        <span className="ds-json__meta">
          {kind === 'array' ? '[' : '{'}
          {open ? '' : ` ${summary} ${kind === 'array' ? ']' : '}'}`}
        </span>
      </button>
      {open && (
        <>
          <ul>
            {entries.slice(0, shown).map(([childName, child]) => (
              <Node key={childName} name={childName} value={child} depth={depth + 1} openDepth={openDepth} t={t} />
            ))}
            {entries.length > shown && (
              <li className="ds-json__row">
                <button type="button" className="ds-json__toggle ds-json__meta" onClick={() => setShown(shown + PAGE)}>
                  {t('json.showMore', { count: Math.min(PAGE, entries.length - shown) })}
                </button>
              </li>
            )}
          </ul>
          <div className="ds-json__row ds-json__meta" aria-hidden="true">
            {kind === 'array' ? ']' : '}'}
          </div>
        </>
      )}
    </li>
  )
}

/** A collapsible view of any JSON value, in Roboto Mono. Long arrays are paged, 100 entries at a time. */
export function JsonView({ value, label, defaultExpandedDepth = 2, className }: JsonViewProps) {
  const t = useT()
  return (
    <ul className={cx('ds-json', className)} aria-label={label}>
      <Node name={null} value={value} depth={0} openDepth={defaultExpandedDepth} t={t} />
    </ul>
  )
}
