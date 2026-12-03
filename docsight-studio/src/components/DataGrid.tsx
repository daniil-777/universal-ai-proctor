import {
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
} from '@tanstack/react-table'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { useT } from '@/i18n'
import { Icon } from '@/icons/Icon'
import { cx } from '@/lib/cx'

import { ConfidenceBar } from './ConfidenceBar'
import { compareGridValues, type GridValue } from './gridValues'
import { fieldStatusMeta, type FieldStatus, type Tone } from './status'
import { StatusChip } from './StatusChip'

export interface GridColumn<T extends object> {
  id: string
  header: string
  /** The value used for sorting and, without `cell`, shown as text. */
  value: (row: T) => GridValue
  /** Pixel width. Default 160. */
  width?: number
  /** Share of the spare width this column takes. */
  grow?: number
  align?: 'start' | 'end'
  mono?: boolean
  /** Default true. */
  sortable?: boolean
  /** Custom cell content. */
  cell?: (row: T) => ReactNode
  /** Tints the cell. Never the only signal: the cell content must also carry an icon or a word. */
  tone?: (row: T) => Tone | undefined
}

export interface DataGridProps<T extends object> {
  /** Names the grid. */
  label: string
  columns: ReadonlyArray<GridColumn<T>>
  rows: readonly T[]
  getRowId: (row: T) => string
  /** 36 px by default; 40 px is the comfortable alternative. */
  rowHeight?: number
  initialSort?: { id: string; desc?: boolean }
  /** Highlights one cell, for example the one whose evidence is open. */
  selected?: { rowId: string; columnId: string } | null
  /** Enter, Space or a click on a body cell. */
  onCellActivate?: (row: T, column: GridColumn<T>) => void
  /** Shown instead of rows when there are none. */
  empty?: ReactNode
  className?: string
}

const HEADER_HEIGHT = 40
const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() })
/**
 * A dense, virtualised data grid on TanStack Table and TanStack Virtual.
 * Sticky header, sortable columns, and full keyboard navigation between cells (ARIA grid pattern):
 * arrows, Home/End, Ctrl+Home/End, PageUp/PageDown; Enter or Space sorts a column or activates a cell.
 * Only the rows in view exist in the DOM, so 10,000 rows scroll like 30.
 */
export function DataGrid<T extends object>({
  label,
  columns,
  rows,
  getRowId,
  rowHeight = 36,
  initialSort,
  selected,
  onCellActivate,
  empty,
  className,
}: DataGridProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null)
  // Row -1 is the header row.
  const [focus, setFocus] = useState<{ row: number; col: number }>({ row: -1, col: 0 })
  const wantsFocus = useRef(false)

  const columnDefs = useMemo<Array<ColumnDef<typeof features, T>>>(
    () =>
      columns.map((column) => ({
        id: column.id,
        // Empty values are handed over as undefined, which is what `sortUndefined: 'last'` keeps at the end
        // in both directions. A null would be sorted like any other value and come first when descending.
        accessorFn: (row: T) => column.value(row) ?? undefined,
        header: column.header,
        enableSorting: column.sortable !== false,
        // Every column sorts ascending first, numbers included: one rule for the whole grid.
        sortDescFirst: false,
        sortUndefined: 'last' as const,
        sortFn: (a, b, columnId) => compareGridValues(a.getValue(columnId), b.getValue(columnId)),
      })),
    [columns],
  )
  const data = useMemo(() => [...rows], [rows])

  const table = useTable({
    features,
    columns: columnDefs,
    data,
    getRowId: (row) => getRowId(row),
    initialState: initialSort ? { sorting: [{ id: initialSort.id, desc: initialSort.desc ?? false }] } : undefined,
  })
  const sorting = table.state.sorting
  const modelRows = table.getRowModel().rows
  const headers = table.getHeaderGroups()[0]?.headers ?? []
  const lastRow = modelRows.length - 1
  const lastCol = columns.length - 1
  const row = Math.min(focus.row, lastRow)
  const col = Math.min(focus.col, lastCol)

  const virtualizer = useVirtualizer({
    count: modelRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    getItemKey: (index) => modelRows[index]?.id ?? index,
    overscan: 8,
    scrollPaddingStart: HEADER_HEIGHT,
    // The row that holds the active cell is always rendered, even when it is scrolled far out of view:
    // it keeps keyboard focus alive and is the grid's one tab stop.
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range)
      if (row >= 0 && !indexes.includes(row)) {
        indexes.push(row)
        indexes.sort((a, b) => a - b)
      }
      return indexes
    },
  })

  const template = columns
    .map((column) => {
      const width = column.width ?? 160
      return column.grow ? `minmax(${width}px, ${column.grow}fr)` : `${width}px`
    })
    .join(' ')
  const minWidth = columns.reduce((sum, column) => sum + (column.width ?? 160), 0)

  // Move DOM focus to the active cell once it is rendered (it may first have to scroll into view).
  useEffect(() => {
    if (!wantsFocus.current) return
    let frame = 0
    let tries = 0
    const attempt = () => {
      const cell = scrollRef.current?.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)
      if (cell) {
        cell.focus({ preventScroll: row >= 0 })
        wantsFocus.current = false
      } else if (tries++ < 10) {
        frame = requestAnimationFrame(attempt)
      }
    }
    attempt()
    return () => cancelAnimationFrame(frame)
  }, [row, col, sorting])

  // The highlighted cell is brought into view sideways when it changes: its evidence opens beside the grid
  // and makes the grid narrower, which could otherwise leave the cell outside.
  const selectedKey = selected ? `${selected.rowId}/${selected.columnId}` : ''
  useEffect(() => {
    if (!selectedKey) return
    const frame = requestAnimationFrame(() => {
      scrollRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [selectedKey])

  const moveTo = (nextRow: number, nextCol: number) => {
    const target = { row: Math.max(-1, Math.min(lastRow, nextRow)), col: Math.max(0, Math.min(lastCol, nextCol)) }
    wantsFocus.current = true
    if (target.row >= 0) virtualizer.scrollToIndex(target.row)
    else scrollRef.current?.scrollTo({ top: 0 })
    setFocus(target)
  }

  const activate = () => {
    if (row === -1) {
      wantsFocus.current = true
      headers[col]?.column.toggleSorting()
      return
    }
    const model = modelRows[row]
    const column = columns[col]
    if (model && column) onCellActivate?.(model.original, column)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 0) - HEADER_HEIGHT) / rowHeight) - 1)
    const jump = event.ctrlKey || event.metaKey
    switch (event.key) {
      case 'ArrowRight':
        moveTo(row, col + 1)
        break
      case 'ArrowLeft':
        moveTo(row, col - 1)
        break
      case 'ArrowDown':
        moveTo(row + 1, col)
        break
      case 'ArrowUp':
        moveTo(row - 1, col)
        break
      case 'Home':
        moveTo(jump ? 0 : row, 0)
        break
      case 'End':
        moveTo(jump ? lastRow : row, lastCol)
        break
      case 'PageDown':
        moveTo(Math.max(0, row) + page, col)
        break
      case 'PageUp':
        moveTo(Math.max(0, row - page), col)
        break
      case 'Enter':
      case ' ':
        activate()
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div
      ref={scrollRef}
      role="grid"
      aria-label={label}
      aria-rowcount={modelRows.length + 1}
      aria-colcount={columns.length}
      className={cx('ds-grid', className)}
      onKeyDown={onKeyDown}
    >
      <div role="rowgroup" style={{ position: 'sticky', top: 0, zIndex: 3, minWidth }}>
        <div role="row" aria-rowindex={1} className="ds-grid__header" style={{ gridTemplateColumns: template, height: HEADER_HEIGHT }}>
          {headers.map((header, index) => {
            const column = columns[index]!
            const sortable = header.column.getCanSort()
            const sorted = header.column.getIsSorted()
            return (
              <div
                key={header.id}
                role="columnheader"
                aria-colindex={index + 1}
                aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : sortable ? 'none' : undefined}
                className="ds-grid__head ds-state"
                data-row={-1}
                data-col={index}
                data-align={column.align}
                data-sortable={sortable ? 'true' : undefined}
                tabIndex={row === -1 && col === index ? 0 : -1}
                onFocus={() => setFocus({ row: -1, col: index })}
                onClick={() => {
                  if (sortable) header.column.toggleSorting()
                }}
              >
                <span>{column.header}</span>
                {sortable && <Icon name={sorted === 'desc' ? 'arrow_downward' : sorted === 'asc' ? 'arrow_upward' : 'swap_vert'} />}
              </div>
            )
          })}
        </div>
      </div>
      {modelRows.length === 0 ? (
        <div role="rowgroup" className="ds-grid__empty">
          {empty}
        </div>
      ) : (
        <div role="rowgroup" style={{ position: 'relative', height: virtualizer.getTotalSize(), minWidth }}>
          {virtualizer.getVirtualItems().map((item) => {
            const model = modelRows[item.index]
            if (!model) return null
            const original = model.original
            return (
              <div
                key={model.id}
                role="row"
                aria-rowindex={item.index + 2}
                aria-selected={selected?.rowId === model.id ? true : undefined}
                className="ds-grid__row"
                style={{ gridTemplateColumns: template, height: rowHeight, width: '100%', transform: `translateY(${item.start}px)` }}
              >
                {columns.map((column, index) => {
                  const value = column.value(original)
                  const isSelected = selected?.rowId === model.id && selected.columnId === column.id
                  return (
                    <div
                      key={column.id}
                      role="gridcell"
                      aria-colindex={index + 1}
                      className="ds-grid__cell"
                      data-row={item.index}
                      data-col={index}
                      data-align={column.align}
                      data-mono={column.mono ? 'true' : undefined}
                      data-tone={column.tone?.(original)}
                      data-active={isSelected ? 'true' : undefined}
                      tabIndex={row === item.index && col === index ? 0 : -1}
                      onFocus={() => setFocus({ row: item.index, col: index })}
                      onClick={() => onCellActivate?.(original, column)}
                    >
                      {column.cell ? column.cell(original) : <span className="ds-grid__text">{value ?? ''}</span>}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export interface FieldCellProps {
  /** The value as text, already formatted. Null when the document does not state it. */
  text: string | null
  status: FieldStatus
  confidence: number | null
  align?: 'start' | 'end'
}

/** Content of a result cell: the value, a status mark with a name, and confidence as a thin bar. */
export function FieldCell({ text, status, confidence, align }: FieldCellProps) {
  const t = useT()
  const tone = fieldStatusMeta[status].tone
  return (
    <>
      {align !== 'end' && status !== 'ok' && <StatusChip status={status} variant="icon" />}
      <span className="ds-grid__text" style={align === 'end' ? { flex: 1 } : undefined}>
        {text ?? '—'}
      </span>
      {align === 'end' && status !== 'ok' && <StatusChip status={status} variant="icon" />}
      {status === 'ok' && <span className="visually-hidden">{t(fieldStatusMeta.ok.label)}</span>}
      {status !== 'missing' && <ConfidenceBar value={confidence} tone={tone} variant="edge" />}
    </>
  )
}
