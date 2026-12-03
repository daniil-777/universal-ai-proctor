/**
 * What the page viewer draws: plain shapes with normalised boxes, independent of the API types.
 * `elementsToLayers` adapts the elements of one page (spec/02) into those shapes.
 */
import type { BBox, Element, Evidence } from '@/api/types'
import type { MessageKey } from '@/i18n'

export type LayerId = 'layout' | 'words' | 'tables' | 'order' | 'evidence' | 'confidence'
export const LAYER_IDS: readonly LayerId[] = ['layout', 'words', 'tables', 'order', 'evidence', 'confidence']

/** Element roles as the layout layer colours them. Each has a colour token and a legend label. */
export type RegionRole = 'title' | 'paragraph' | 'list' | 'table' | 'figure' | 'caption' | 'furniture' | 'key_value' | 'formula' | 'checkbox'

export const ROLE_META: Record<RegionRole, { colour: string; label: MessageKey }> = {
  title: { colour: 'var(--ds-overlay-title)', label: 'viewer.role.title' },
  paragraph: { colour: 'var(--ds-overlay-paragraph)', label: 'viewer.role.paragraph' },
  list: { colour: 'var(--ds-overlay-list)', label: 'viewer.role.list' },
  table: { colour: 'var(--ds-overlay-table)', label: 'viewer.role.table' },
  figure: { colour: 'var(--ds-overlay-figure)', label: 'viewer.role.figure' },
  caption: { colour: 'var(--ds-overlay-caption)', label: 'viewer.role.caption' },
  furniture: { colour: 'var(--ds-overlay-furniture)', label: 'viewer.role.furniture' },
  key_value: { colour: 'var(--ds-overlay-key-value)', label: 'viewer.role.keyValue' },
  formula: { colour: 'var(--ds-overlay-formula)', label: 'viewer.role.formula' },
  checkbox: { colour: 'var(--ds-overlay-checkbox)', label: 'viewer.role.checkbox' },
}

export const LAYER_META: Record<LayerId, { colour: string; label: MessageKey; hint: MessageKey }> = {
  layout: { colour: 'var(--ds-overlay-title)', label: 'viewer.layer.layout', hint: 'viewer.layer.layout.hint' },
  words: { colour: 'var(--ds-overlay-word)', label: 'viewer.layer.words', hint: 'viewer.layer.words.hint' },
  tables: { colour: 'var(--ds-overlay-table)', label: 'viewer.layer.tables', hint: 'viewer.layer.tables.hint' },
  order: { colour: 'var(--ds-overlay-order)', label: 'viewer.layer.order', hint: 'viewer.layer.order.hint' },
  evidence: { colour: 'var(--ds-overlay-evidence)', label: 'viewer.layer.evidence', hint: 'viewer.layer.evidence.hint' },
  confidence: { colour: 'var(--ds-overlay-heat-mid)', label: 'viewer.layer.confidence', hint: 'viewer.layer.confidence.hint' },
}

export interface ViewerRegion {
  /** The element id; selecting the region selects the element. */
  id: string
  bbox: BBox
  role: RegionRole
  /** Reading order on the page, when known. */
  order: number | null
}

export interface ViewerWord {
  id: string
  elementId: string
  bbox: BBox
  text: string
  confidence: number | null
}

export interface ViewerTable {
  id: string
  bbox: BBox
  cells: BBox[]
}

export interface ViewerEvidence {
  id: string
  bbox: BBox
  /** Shown beside the box: the field name. */
  label: string
  /** The element the evidence points at, selected when the box is clicked. */
  elementId: string | null
}

export interface ViewerLayers {
  regions: ViewerRegion[]
  words: ViewerWord[]
  tables: ViewerTable[]
  evidence: ViewerEvidence[]
}

export const EMPTY_LAYERS: ViewerLayers = { regions: [], words: [], tables: [], evidence: [] }

export function roleOf(element: Element): RegionRole {
  switch (element.kind) {
    case 'table':
      return 'table'
    case 'figure':
      return 'figure'
    case 'formula':
      return 'formula'
    case 'key_value':
      return 'key_value'
    case 'checkbox':
      return 'checkbox'
    case 'text':
      if (element.role === 'title' || element.role === 'heading') return 'title'
      if (element.role === 'list_item') return 'list'
      if (element.role === 'caption') return 'caption'
      if (element.role === 'header' || element.role === 'footer' || element.role === 'page_number') return 'furniture'
      return 'paragraph'
  }
}

/** The elements of one page as viewer layers. One word box per token, one cell box per table cell with geometry. */
export function elementsToLayers(elements: readonly Element[], page: number, evidence: ReadonlyArray<Evidence & { label: string }> = []): ViewerLayers {
  const onPage = elements.filter((element) => element.page === page)
  const regions: ViewerRegion[] = []
  const words: ViewerWord[] = []
  const tables: ViewerTable[] = []
  for (const element of onPage) {
    regions.push({ id: element.id, bbox: element.bbox, role: roleOf(element), order: element.order })
    if (element.kind === 'text') {
      element.tokens.forEach((token, index) => {
        words.push({ id: `${element.id}-w${index}`, elementId: element.id, bbox: token.bbox, text: token.text, confidence: token.confidence })
      })
    } else if (element.kind === 'table') {
      tables.push({ id: element.id, bbox: element.bbox, cells: element.cells.flatMap((cell) => (cell.bbox ? [cell.bbox] : [])) })
    }
  }
  return {
    regions,
    words,
    tables,
    evidence: evidence
      .filter((item) => item.page === page)
      .map((item, index) => ({ id: `evidence-${index}-${item.element_id}`, bbox: item.bbox, label: item.label, elementId: item.element_id })),
  }
}

/** Regions in reading order: by `order`, then top to bottom, left to right. */
export function inReadingOrder(regions: readonly ViewerRegion[]): ViewerRegion[] {
  return [...regions].sort((a, b) => {
    if (a.order !== null && b.order !== null && a.order !== b.order) return a.order - b.order
    if (a.order === null !== (b.order === null)) return a.order === null ? 1 : -1
    return a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0
  })
}

/**
 * Colour of a word in the confidence heat map: red below 0.5, through amber at 0.75, to green at 0.95 and above.
 * A presentation ramp only. It decides nothing: accept and review thresholds belong to the service.
 */
export function heatColour(confidence: number): string {
  const value = Math.min(1, Math.max(0, confidence))
  if (value <= 0.75) {
    const share = Math.round(Math.min(1, Math.max(0, (value - 0.5) / 0.25)) * 100)
    return `color-mix(in oklab, var(--ds-overlay-heat-mid) ${share}%, var(--ds-overlay-heat-low))`
  }
  const share = Math.round(Math.min(1, (value - 0.75) / 0.2) * 100)
  return `color-mix(in oklab, var(--ds-overlay-heat-high) ${share}%, var(--ds-overlay-heat-mid))`
}
