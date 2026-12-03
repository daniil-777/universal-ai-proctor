import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { contrastRatio, parseColour } from '@/lib/contrast'
import { useThemeStore } from '@/theme/theme'

/**
 * The contrast between an element's text colour and its background, as the browser resolved them.
 * Measured again when the theme changes, by the switch or by the system.
 */
export function useMeasuredContrast<T extends HTMLElement>(): { ref: RefObject<T | null>; ratio: number | null } {
  const ref = useRef<T>(null)
  const [ratio, setRatio] = useState<number | null>(null)
  const mode = useThemeStore((state) => state.mode)
  const [systemDark, setSystemDark] = useState(false)

  useLayoutEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  useLayoutEffect(() => {
    // The theme attribute is written by an effect of the shell; measure on the next frame, after it has landed.
    const frame = requestAnimationFrame(() => {
      const element = ref.current
      if (!element) return
      const style = getComputedStyle(element)
      const background = parseColour(style.backgroundColor)
      const text = parseColour(style.color)
      setRatio(background && text ? contrastRatio(text, background) : null)
    })
    return () => cancelAnimationFrame(frame)
  }, [mode, systemDark])

  return { ref, ratio }
}
