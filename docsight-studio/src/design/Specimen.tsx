import type { ReactNode } from 'react'

/** One entry of the gallery: a title, an optional note, and the component in its states. */
export function Specimen({ title, note, children, wide = false }: { title: string; note?: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={wide ? 'col-span-full flex flex-col gap-3' : 'flex flex-col gap-3'} aria-label={title}>
      <div className="flex flex-col">
        <h3 className="m-0 text-title-md">{title}</h3>
        {note && <p className="m-0 text-body-sm text-on-surface-variant">{note}</p>}
      </div>
      {children}
    </section>
  )
}

/** A wrapping row of specimens. */
export function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>
}
