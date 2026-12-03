import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Renders floating surfaces at the end of <body>, clear of any clipping or stacking context. */
export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body)
}
