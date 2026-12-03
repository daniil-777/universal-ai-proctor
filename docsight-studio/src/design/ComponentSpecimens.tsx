import { DataSpecimens } from './specimens/Data'
import { InputSpecimens } from './specimens/Inputs'
import { SurfaceSpecimens } from './specimens/Surfaces'

/** Every base component, in each of its states. `layout` 2 sets the specimens in two columns on wide screens. */
export function ComponentSpecimens({ scope, layout = 1 }: { scope: string; layout?: 1 | 2 }) {
  return (
    <div className={layout === 2 ? 'grid grid-cols-1 gap-x-10 gap-y-12 xl:grid-cols-2' : 'grid grid-cols-1 gap-x-10 gap-y-12'}>
      <InputSpecimens scope={scope} />
      <SurfaceSpecimens />
      <DataSpecimens />
    </div>
  )
}
