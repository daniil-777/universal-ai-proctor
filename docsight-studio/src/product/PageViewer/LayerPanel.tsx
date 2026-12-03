import { useMemo } from 'react'

import { Checkbox } from '@/components/Checkbox'
import { KeyboardHint } from '@/components/KeyboardHint'
import { useT } from '@/i18n'

import { LAYER_META, ROLE_META, type LayerId, type RegionRole, type ViewerLayers } from './layers'

export interface LayerPanelProps {
  /** Layers offered as toggles, in this order. */
  available: readonly LayerId[]
  layers: ReadonlySet<LayerId>
  onToggle: (id: LayerId, on: boolean) => void
  data: ViewerLayers
}

const HEAT = 'linear-gradient(90deg, var(--ds-overlay-heat-low), var(--ds-overlay-heat-mid), var(--ds-overlay-heat-high))'

function Swatch({ colour, gradient = false, outlined = false }: { colour: string; gradient?: boolean; outlined?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3 flex-none rounded-[2px]"
      style={outlined ? { boxShadow: `inset 0 0 0 1.5px ${colour}`, background: `color-mix(in srgb, ${colour} 12%, transparent)` } : { background: gradient ? HEAT : colour }}
    />
  )
}

/**
 * The floating panel of the page viewer: one checkbox per layer with its colour and its count, and below
 * them the legend. Every overlay colour is named here; none carries meaning by colour alone.
 */
export function LayerPanel({ available, layers, onToggle, data }: LayerPanelProps) {
  const t = useT()
  const counts: Record<LayerId, number | null> = {
    layout: data.regions.length,
    words: data.words.length,
    tables: data.tables.length,
    order: null,
    evidence: data.evidence.length,
    confidence: null,
  }
  const rolesOnPage = useMemo(() => {
    const seen = new Set<RegionRole>()
    for (const region of data.regions) seen.add(region.role)
    return (Object.keys(ROLE_META) as RegionRole[]).filter((role) => seen.has(role))
  }, [data.regions])

  return (
    <div
      role="group"
      aria-label={t('viewer.layers')}
      className="absolute right-3 top-3 z-10 flex max-h-[calc(100%-24px)] w-60 flex-col overflow-y-auto rounded-md bg-surface-container py-2 shadow-2"
      // The panel floats over the page: a press on it must not pan or select what is underneath.
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex h-8 items-center justify-between pl-4 pr-3">
        <span className="text-title-sm">{t('viewer.layers')}</span>
        <KeyboardHint keys="L" />
      </div>
      <ul className="m-0 list-none p-0">
        {available.map((id) => (
          <li key={id}>
            <Checkbox
              dense
              className="w-full pl-2 pr-4"
              checked={layers.has(id)}
              onChange={(on) => onToggle(id, on)}
              title={t(LAYER_META[id].hint)}
              label={
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <Swatch colour={LAYER_META[id].colour} gradient={id === 'confidence'} />
                  <span className="truncate">{t(LAYER_META[id].label)}</span>
                  {counts[id] !== null && <span className="tabular ml-auto text-body-sm text-on-surface-variant">{counts[id]}</span>}
                </span>
              }
            />
          </li>
        ))}
      </ul>
      {(layers.has('layout') || layers.has('confidence')) && (
        <div className="mt-1 flex flex-col gap-1.5 border-t border-outline-variant px-4 pb-1 pt-3 text-body-sm text-on-surface-variant" data-testid="viewer-legend">
          {layers.has('layout') &&
            rolesOnPage.map((role) => (
              <span key={role} className="flex items-center gap-2">
                <Swatch colour={ROLE_META[role].colour} outlined />
                {t(ROLE_META[role].label)}
              </span>
            ))}
          {layers.has('confidence') && (
            <span className="flex items-center gap-2 pt-1">
              {t('viewer.legend.low')}
              <span className="h-2 flex-1 rounded-full" style={{ background: HEAT }} aria-hidden="true" />
              {t('viewer.legend.high')}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
