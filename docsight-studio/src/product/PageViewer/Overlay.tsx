import { memo } from 'react'

import { bboxCentre, bboxToRect, snapRect, type BBox, type Size } from '@/lib/geometry'

import { heatColour, inReadingOrder, ROLE_META, type LayerId, type ViewerLayers } from './layers'

export interface OverlayProps {
  /** The displayed size of the page in CSS pixels. All boxes are converted with the tested geometry module. */
  size: Size
  devicePixelRatio: number
  data: ViewerLayers
  visible: ReadonlySet<LayerId>
  selectedId: string | null
  /** A box being drawn, or one drawn and not yet saved. */
  draft: BBox | null
}

/**
 * The SVG drawn over the page image: one <g data-layer> per layer, in a fixed stacking order.
 * It takes no pointer events; selection is done by hit-testing in PageViewer, so boxes never fight for clicks.
 */
export const Overlay = memo(function Overlay({ size, devicePixelRatio, data, visible, selectedId, draft }: OverlayProps) {
  const rect = (box: BBox) => snapRect(bboxToRect(box, size), devicePixelRatio)
  const point = (box: BBox) => {
    const centre = bboxCentre(box)
    return { x: centre.x * size.width, y: centre.y * size.height }
  }
  const ordered = visible.has('order') ? inReadingOrder(data.regions).filter((region) => region.role !== 'furniture') : []
  const selected = selectedId ? data.regions.find((region) => region.id === selectedId) : undefined
  const selectedRect = selected ? rect(selected.bbox) : null

  return (
    <svg
      className="pointer-events-none absolute inset-0"
      width={size.width}
      height={size.height}
      viewBox={`0 0 ${size.width} ${size.height}`}
      aria-hidden="true"
    >
      <defs>
        <marker id="viewer-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="var(--ds-overlay-order)" />
        </marker>
      </defs>

      {visible.has('confidence') && (
        <g data-layer="confidence">
          {data.words.map((word) => {
            if (word.confidence === null) return null
            const r = rect(word.bbox)
            return <rect key={word.id} x={r.x} y={r.y} width={r.width} height={r.height} fill={heatColour(word.confidence)} fillOpacity={0.42} />
          })}
        </g>
      )}

      {visible.has('layout') && (
        <g data-layer="layout">
          {data.regions.map((region) => {
            const r = rect(region.bbox)
            const colour = ROLE_META[region.role].colour
            return (
              <rect key={region.id} x={r.x} y={r.y} width={r.width} height={r.height} rx={2} fill={colour} fillOpacity={0.07} stroke={colour} strokeWidth={1.5} />
            )
          })}
        </g>
      )}

      {visible.has('tables') && (
        <g data-layer="tables" fill="none" stroke="var(--ds-overlay-table)">
          {data.tables.map((table) => {
            const outer = rect(table.bbox)
            return (
              <g key={table.id}>
                {table.cells.map((cell, index) => {
                  const r = rect(cell)
                  return <rect key={index} data-cell="" x={r.x} y={r.y} width={r.width} height={r.height} strokeWidth={1} />
                })}
                <rect x={outer.x} y={outer.y} width={outer.width} height={outer.height} strokeWidth={2} />
              </g>
            )
          })}
        </g>
      )}

      {visible.has('words') && (
        <g data-layer="words" fill="none" stroke="var(--ds-overlay-word)" strokeWidth={1}>
          {data.words.map((word) => {
            const r = rect(word.bbox)
            return <rect key={word.id} x={r.x} y={r.y} width={r.width} height={r.height} />
          })}
        </g>
      )}

      {visible.has('order') && (
        <g data-layer="order">
          {ordered.slice(1).map((region, index) => {
            const from = point(ordered[index]!.bbox)
            const to = point(region.bbox)
            return (
              <line key={region.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--ds-overlay-order)" strokeWidth={1.5} strokeOpacity={0.8} markerEnd="url(#viewer-arrow)" />
            )
          })}
          {ordered.map((region, index) => {
            const centre = point(region.bbox)
            return (
              <g key={region.id}>
                <circle cx={centre.x} cy={centre.y} r={9} fill="var(--ds-overlay-order)" stroke="var(--ds-overlay-contrast)" strokeWidth={1.5} />
                <text x={centre.x} y={centre.y + 3.5} textAnchor="middle" fontSize={10} fontWeight={500} fill="var(--ds-overlay-contrast)">
                  {index + 1}
                </text>
              </g>
            )
          })}
        </g>
      )}

      {visible.has('evidence') && (
        <g data-layer="evidence">
          {data.evidence.map((item) => {
            const r = rect(item.bbox)
            // Labels would pile up on a dense page: name the box only when it is the one in question.
            const named = data.evidence.length === 1 || (item.elementId !== null && item.elementId === selectedId)
            return (
              <g key={item.id}>
                <rect x={r.x - 2} y={r.y - 2} width={r.width + 4} height={r.height + 4} rx={3} fill="var(--ds-overlay-evidence)" fillOpacity={0.28} stroke="var(--ds-overlay-evidence-outline)" strokeWidth={1.5} />
                {named && <Tag x={r.x - 2} y={r.y - 2} text={item.label} colour="var(--ds-overlay-evidence-outline)" maxX={size.width} />}
              </g>
            )
          })}
        </g>
      )}

      {selectedRect && selected && (
        <g data-layer="selection">
          <rect x={selectedRect.x - 3} y={selectedRect.y - 3} width={selectedRect.width + 6} height={selectedRect.height + 6} rx={4} fill="none" stroke="var(--ds-overlay-contrast)" strokeWidth={4.5} />
          <rect x={selectedRect.x - 3} y={selectedRect.y - 3} width={selectedRect.width + 6} height={selectedRect.height + 6} rx={4} fill="var(--ds-overlay-selected)" fillOpacity={0.06} stroke="var(--ds-overlay-selected)" strokeWidth={2.5} />
          <Tag x={selectedRect.x - 3} y={selectedRect.y + selectedRect.height + 3 + 18} text={selected.id} colour="var(--ds-overlay-selected)" maxX={size.width} mono />
        </g>
      )}

      {draft && (
        <g data-layer="draft">
          {(() => {
            const r = bboxToRect(draft, size)
            return <rect x={r.x} y={r.y} width={r.width} height={r.height} rx={2} fill="var(--ds-overlay-evidence)" fillOpacity={0.25} stroke="var(--ds-overlay-evidence-outline)" strokeWidth={2} strokeDasharray="6 4" />
          })()}
        </g>
      )}
    </svg>
  )
})

/** A small filled label sitting on top of a box. Width is estimated; it is decoration, the legend carries the meaning. */
function Tag({ x, y, text, colour, maxX, mono = false }: { x: number; y: number; text: string; colour: string; maxX: number; mono?: boolean }) {
  const width = Math.round(text.length * (mono ? 6.7 : 6.2) + 12)
  const left = Math.max(0, Math.min(x, maxX - width))
  const top = Math.max(0, y - 18)
  return (
    <g>
      <rect x={left} y={top} width={width} height={18} rx={3} fill={colour} />
      <text x={left + 6} y={top + 13} fontSize={11} fontWeight={500} fill="var(--ds-overlay-contrast)" fontFamily={mono ? 'var(--md-ref-typeface-mono)' : undefined}>
        {text}
      </text>
    </g>
  )
}
