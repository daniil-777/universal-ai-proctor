import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

import { cx } from '@/lib/cx'

export interface SplitPaneProps {
  /** `horizontal`: panes side by side. `vertical`: one above the other. */
  orientation?: 'horizontal' | 'vertical'
  /** The pane that keeps a pixel size; the other one takes the remaining space. */
  fixed?: 'start' | 'end'
  defaultSize: number
  min?: number
  max?: number
  /** Names the separator: "Resize documents panel". */
  label: string
  /** Remember the size in localStorage under this key. */
  storageKey?: string
  start: ReactNode
  /** The second pane. With null there is no separator and the first pane fills the space; because the first
   *  pane keeps its place in the tree, whatever is in it keeps its state when the second one comes and goes. */
  end: ReactNode
  className?: string
}

const STEP = 16
const BIG_STEP = 64
const storagePrefix = 'docsight.studio.split.'

function readStored(key: string | undefined): number | null {
  if (!key) return null
  try {
    const raw = localStorage.getItem(storagePrefix + key)
    const value = raw === null ? Number.NaN : Number(raw)
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

/**
 * Two panes with a draggable, keyboard-operable separator (ARIA window splitter).
 * Arrow keys move it by 16 px (64 px with Shift), Home and End jump to the limits, a double click resets it.
 */
export function SplitPane({
  orientation = 'horizontal',
  fixed = 'start',
  defaultSize,
  min = 160,
  max = 640,
  label,
  storageKey,
  start,
  end,
  className,
}: SplitPaneProps) {
  const clamp = useCallback((value: number) => Math.round(Math.min(max, Math.max(min, value))), [min, max])
  const [size, setSizeState] = useState(() => clamp(readStored(storageKey) ?? defaultSize))
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ origin: number; size: number } | null>(null)
  const horizontal = orientation === 'horizontal'
  // Moving the separator towards the end grows a fixed start pane and shrinks a fixed end pane.
  const direction = fixed === 'start' ? 1 : -1

  const setSize = (value: number) => {
    const next = clamp(value)
    setSizeState(next)
    if (storageKey) {
      try {
        localStorage.setItem(storagePrefix + storageKey, String(next))
      } catch {
        /* storage unavailable: the size simply is not remembered */
      }
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? BIG_STEP : STEP
    const forward = horizontal ? 'ArrowRight' : 'ArrowDown'
    const backward = horizontal ? 'ArrowLeft' : 'ArrowUp'
    if (event.key === forward) setSize(size + step * direction)
    else if (event.key === backward) setSize(size - step * direction)
    else if (event.key === 'Home') setSize(min)
    else if (event.key === 'End') setSize(max)
    else return
    event.preventDefault()
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus()
    drag.current = { origin: horizontal ? event.clientX : event.clientY, size }
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const position = horizontal ? event.clientX : event.clientY
    setSize(drag.current.size + (position - drag.current.origin) * direction)
  }
  const endDrag = () => {
    drag.current = null
    setDragging(false)
  }

  const fixedStyle = horizontal ? { width: size, flex: 'none' } : { height: size, flex: 'none' }
  const fluidStyle = { flex: '1 1 0%' }
  const single = end === null || end === undefined || end === false

  return (
    <div className={cx('ds-split', className)} data-orientation={orientation}>
      <div className="ds-split__pane" style={fixed === 'start' && !single ? fixedStyle : fluidStyle}>
        {start}
      </div>
      {!single && (
        <>
      <div
        role="separator"
        tabIndex={0}
        className="ds-split__separator"
        aria-label={label}
        aria-orientation={horizontal ? 'vertical' : 'horizontal'}
        aria-valuenow={size}
        aria-valuemin={min}
        aria-valuemax={max}
        data-dragging={dragging ? 'true' : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => setSize(defaultSize)}
      />
      <div className="ds-split__pane" style={fixed === 'end' ? fixedStyle : fluidStyle}>
        {end}
      </div>
        </>
      )}
    </div>
  )
}
