import { useId } from 'react'

/** A DOM-safe id, stable for the life of the component. React's useId contains colons. */
export function useDomId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
}
