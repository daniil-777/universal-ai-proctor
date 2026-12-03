import { cloneElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

import { useDomId } from '@/lib/ids'
import { Portal } from '@/lib/Portal'
import type { Placement } from '@/lib/position'
import { useAnchored } from '@/lib/useAnchored'

export interface TooltipProps {
  /** The text. An empty value renders the child alone. */
  content: ReactNode
  children: ReactElement<{ 'aria-describedby'?: string }>
  placement?: Placement
  /** Link the tooltip as a description. Turn off when the text only repeats the accessible name. */
  describe?: boolean
  /** Hover delay in milliseconds. Keyboard focus shows it at once. */
  delay?: number
}

/** A plain M3 tooltip: shown on hover and on keyboard focus, dismissed by Esc, press, leave or blur. */
export function Tooltip({ content, children, placement = 'bottom', describe = true, delay = 400 }: TooltipProps) {
  const [open, setOpen] = useState(false)
  const id = useDomId('tooltip')
  const wrapperRef = useRef<HTMLSpanElement>(null)
  const anchorRef = useRef<Element | null>(null)
  const floatingRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  /** True between a press and its release: focus that arrives then came from the pointer, not the keyboard. */
  const pressed = useRef(false)
  const style = useAnchored(anchorRef, floatingRef, { open, placement, gap: 8 })

  const show = (wait: number) => {
    window.clearTimeout(timer.current)
    anchorRef.current = wrapperRef.current?.firstElementChild ?? null
    if (wait <= 0) setOpen(true)
    else timer.current = window.setTimeout(() => setOpen(true), wait)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    setOpen(false)
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (content === null || content === undefined || content === '') return children

  return (
    <span
      ref={wrapperRef}
      className="contents"
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') show(delay)
      }}
      onPointerLeave={() => {
        pressed.current = false
        hide()
      }}
      onPointerDown={() => {
        pressed.current = true
        hide()
      }}
      onPointerUp={() => {
        pressed.current = false
      }}
      onFocus={(event) => {
        // Text inputs match :focus-visible on a click too, so the press is checked as well.
        if (!pressed.current && event.target instanceof Element && event.target.matches(':focus-visible')) show(0)
      }}
      onBlur={hide}
    >
      {describe && open ? cloneElement(children, { 'aria-describedby': id }) : children}
      {open && (
        <Portal>
          <div ref={floatingRef} id={id} role="tooltip" className="ds-tooltip" style={style}>
            {content}
          </div>
        </Portal>
      )}
    </span>
  )
}
