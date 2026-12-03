import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'

import { isTypingTarget } from '@/lib/focus'

/** What the keyboard can ask of the page viewer. */
export interface ViewerKeyActions {
  /** Go back (-1) or forward (+1) one page. */
  page: (delta: 1 | -1) => void
  toggleLayers: () => void
  nextEvidence: () => void
  /** Select the previous (-1) or next (+1) element in reading order. */
  stepElement: (delta: 1 | -1) => void
  zoom: (direction: 1 | -1) => void
  fitPage: () => void
  /** Returns false when nothing was selected, so Esc can go on to whatever else wants it. */
  clearSelection: () => boolean
}

interface KeyLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

/**
 * The keyboard map of the page viewer (spec/09 "Design rules"):
 * ← → pages (also PageUp/PageDown), L layers, E next evidence, [ ] elements, + − zoom, 0 fit page, Esc clears.
 * Returns true when the key was one of these.
 */
export function dispatchViewerKey(event: KeyLike, actions: ViewerKeyActions): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  switch (event.key) {
    case 'ArrowLeft':
    case 'PageUp':
      actions.page(-1)
      return true
    case 'ArrowRight':
    case 'PageDown':
      actions.page(1)
      return true
    case 'l':
    case 'L':
      actions.toggleLayers()
      return true
    case 'e':
    case 'E':
      actions.nextEvidence()
      return true
    case ']':
      actions.stepElement(1)
      return true
    case '[':
      actions.stepElement(-1)
      return true
    case '+':
    case '=':
      actions.zoom(1)
      return true
    case '-':
      actions.zoom(-1)
      return true
    case '0':
      actions.fitPage()
      return true
    case 'Escape':
      return actions.clearSelection()
    default:
      return false
  }
}

/**
 * Wires the keyboard map. Returns the handler for the viewer's own onKeyDown.
 * With scope `global` the shortcuts also work while focus is elsewhere on the page, with two limits: never
 * while the person is typing, and arrow keys stay with whatever widget has focus (tabs, lists, grids).
 */
export function useViewerKeys(rootRef: RefObject<HTMLElement | null>, scope: 'global' | 'focus', actions: ViewerKeyActions): (event: ReactKeyboardEvent<HTMLElement>) => void {
  const current = useRef(actions)
  useEffect(() => {
    current.current = actions
  })

  useEffect(() => {
    if (scope !== 'global') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return
      const target = event.target as HTMLElement | null
      const inside = target ? (rootRef.current?.contains(target) ?? false) : false
      if (inside) return // the viewer's own handler takes it
      const free = target === document.body
      const moves = event.key.startsWith('Arrow') || event.key.startsWith('Page') || event.key === 'Escape'
      if (moves && !free) return
      if (!free && target?.closest('[role="dialog"],[role="menu"],[role="listbox"]')) return
      if (dispatchViewerKey(event, current.current)) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [scope, rootRef])

  return (event) => {
    if (isTypingTarget(event.target)) return
    const target = event.target as HTMLElement
    // Leave arrow keys to toolbar widgets such as the segmented button.
    if (event.key.startsWith('Arrow') && target.closest('[role="radiogroup"],[role="tablist"]')) return
    if (dispatchViewerKey(event, current.current)) event.preventDefault()
  }
}
