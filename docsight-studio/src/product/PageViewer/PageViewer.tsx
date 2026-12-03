import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

import { Skeleton } from '@/components/Skeleton'
import { useT } from '@/i18n'
import { cx } from '@/lib/cx'
import { useDevicePixelRatio } from '@/lib/useDevicePixelRatio'
import {
  bboxFromDrag,
  clampZoom,
  clientToPagePoint,
  fitZoom,
  hitTest,
  pageOriginIn,
  pagePointToNormalised,
  pageSizeAt,
  rectToBBox,
  requestWidth,
  scrollToCentre,
  scrollToReveal,
  stepZoom,
  zoomAround,
  zoomToBox,
  type BBox,
  type Point,
  type Size,
} from '@/lib/geometry'

import { LayerPanel } from './LayerPanel'
import { EMPTY_LAYERS, inReadingOrder, LAYER_IDS, ROLE_META, type LayerId, type ViewerLayers } from './layers'
import { Overlay } from './Overlay'
import { useViewerKeys } from './viewerKeys'
import { ViewerToolbar } from './ViewerToolbar'

export interface PageViewerProps {
  /** Names the viewer: "invoice_07.pdf, page 3 of 3". */
  label: string
  /** Natural size of the working image in pixels: boxes are relative to it. */
  size: Size
  /** Returns the image URL for a width in device pixels, so the service renders exactly what is shown. */
  imageUrl: (width: number) => string | null
  page: number
  pageCount: number
  onPageChange?: (page: number) => void
  data?: ViewerLayers
  /** Layers offered as toggles, in this order. */
  availableLayers?: readonly LayerId[]
  layers: ReadonlySet<LayerId>
  onLayersChange: (layers: Set<LayerId>) => void
  selectedId?: string | null
  /** Click on an element, the `[` and `]` keys, or `e` for evidence. Null clears the selection. */
  onSelect?: (elementId: string | null) => void
  /** When true, dragging on the page draws a new evidence box instead of panning. */
  drawing?: boolean
  onDraw?: (box: BBox) => void
  /** A drawn box to keep showing (the new evidence of a correction). */
  draft?: BBox | null
  /** Extra controls at the start of the toolbar, such as original/working. */
  toolbar?: ReactNode
  /** `global`: shortcuts work wherever focus is, except while typing. `focus`: only inside the viewer. */
  shortcuts?: 'global' | 'focus'
  initialFit?: 'width' | 'page'
  /** Open zoomed in on this box and centred on it: the evidence of a field. */
  focusBox?: BBox | null
  /** `auto`: the layer panel starts open when the viewer is wide enough. `closed`: it starts closed. */
  layerPanel?: 'auto' | 'closed'
  /** A small preview: no page navigation, no layer panel. */
  compact?: boolean
  loading?: boolean
  className?: string
}

const PADDING = 24
const DRAG_THRESHOLD = 4
/** Below this width the layer panel would leave too little room for the page, so it starts closed. */
const PANEL_MIN_WIDTH = 620
/** The floating layer panel (w-60) plus its margin: the page keeps clear of this strip while it is open. */
const PANEL_INSET = 240 + 24

/**
 * A page image with independent SVG overlay layers, zoom (fit width, fit page, steps, ctrl/cmd-wheel around the
 * pointer), pan (scroll or drag), click-to-select by hit-testing, and drawing of a new evidence box.
 * Keyboard: ← → pages, L layers, E next evidence, [ ] previous and next element, + − zoom, 0 fit page.
 * All box maths lives in lib/geometry.
 */
export function PageViewer({
  label,
  size: natural,
  imageUrl,
  page,
  pageCount,
  onPageChange,
  data = EMPTY_LAYERS,
  availableLayers = LAYER_IDS,
  layers,
  onLayersChange,
  selectedId = null,
  onSelect,
  drawing = false,
  onDraw,
  draft = null,
  toolbar,
  shortcuts = 'focus',
  initialFit = 'width',
  focusBox = null,
  layerPanel = 'auto',
  compact = false,
  loading = false,
  className,
}: PageViewerProps) {
  const t = useT()
  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 })
  const [fit, setFit] = useState<'width' | 'page' | null>(initialFit)
  const [manualZoom, setManualZoom] = useState(1)
  /** null: not chosen yet, so it follows the width of the viewer. */
  const [panelChoice, setPanelChoice] = useState<boolean | null>(layerPanel === 'closed' ? false : null)
  const [dragBox, setDragBox] = useState<BBox | null>(null)
  const [panning, setPanning] = useState(false)
  const pendingScroll = useRef<Point | null>(null)
  const gesture = useRef<{ client: Point; scroll: Point; start: Point; moved: boolean; mode: 'pan' | 'draw' } | null>(null)
  const devicePixelRatio = useDevicePixelRatio()

  const panelOpen = !compact && (panelChoice ?? container.width >= PANEL_MIN_WIDTH)
  // The part of the stage the page may use: everything except the strip under the open layer panel.
  // In a narrow viewer that strip would leave almost nothing, so there the panel simply floats over the page.
  const inset = panelOpen && container.width >= PANEL_MIN_WIDTH ? PANEL_INSET : 0
  const view = useMemo<Size>(() => ({ width: Math.max(0, container.width - inset), height: container.height }), [container, inset])
  const zoom = fit && container.width > 0 ? fitZoom(natural, view, fit, PADDING) : manualZoom
  const pageSize = useMemo(() => pageSizeAt(natural, zoom), [natural, zoom])
  const origin = pageOriginIn(view, pageSize, PADDING)
  const url = container.width > 0 ? imageUrl(requestWidth(pageSize.width, devicePixelRatio)) : null

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => setContainer({ width: stage.clientWidth, height: stage.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  // Apply the scroll position computed for a zoom change after the new size has been laid out.
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (stage && pendingScroll.current) {
      stage.scrollLeft = pendingScroll.current.x
      stage.scrollTop = pendingScroll.current.y
      pendingScroll.current = null
    }
  }, [zoom])

  const zoomTo = useCallback(
    (next: number, focal?: Point) => {
      const stage = stageRef.current
      const target = clampZoom(next)
      if (stage) {
        const centre = focal ?? { x: view.width / 2, y: view.height / 2 }
        const nextOrigin = pageOriginIn(view, pageSizeAt(natural, target), PADDING)
        pendingScroll.current = zoomAround(centre, { x: stage.scrollLeft, y: stage.scrollTop }, zoom, target, origin, nextOrigin)
      }
      setFit(null)
      setManualZoom(target)
    },
    [view, natural, origin, zoom],
  )

  // Zoom in on the focus box whenever it changes (another field, another page) and once the size is known.
  const focusKey = focusBox ? `${page}:${focusBox.x0}:${focusBox.y0}:${focusBox.x1}:${focusBox.y1}` : ''
  const ready = container.width > 0
  useLayoutEffect(() => {
    if (!focusBox || !ready) return
    const target = zoomToBox(focusBox, natural, view, PADDING)
    const nextSize = pageSizeAt(natural, target)
    pendingScroll.current = scrollToCentre(focusBox, nextSize, pageOriginIn(view, nextSize, PADDING), view)
    setFit(null)
    setManualZoom(target)
    const stage = stageRef.current
    if (stage) {
      // The zoom may be unchanged, in which case the zoom effect above does not run: scroll here as well.
      requestAnimationFrame(() => {
        if (!pendingScroll.current) return
        stage.scrollLeft = pendingScroll.current.x
        stage.scrollTop = pendingScroll.current.y
        pendingScroll.current = null
      })
    }
    // `container` is read once the stage has a size; later resizes keep the person's zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, ready])

  // Ctrl/cmd + wheel zooms around the pointer. Needs a non-passive listener to stop the browser's own zoom.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const bounds = stage.getBoundingClientRect()
      zoomTo(zoom * Math.exp(-event.deltaY * 0.0015), { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [zoom, zoomTo])

  const reveal = useCallback(
    (box: BBox) => {
      const stage = stageRef.current
      if (!stage) return
      const next = scrollToReveal(box, pageSize, origin, view, { x: stage.scrollLeft, y: stage.scrollTop })
      stage.scrollTo({ left: next.x, top: next.y, behavior: 'smooth' })
    },
    [view, origin, pageSize],
  )

  // Selecting an element anywhere brings it into view here.
  useEffect(() => {
    if (!selectedId) return
    const region = data.regions.find((item) => item.id === selectedId)
    if (region) reveal(region.bbox)
    // Only when the selection or the page content changes, not on every scroll-affecting render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, data.regions])

  const toggleLayer = (id: LayerId, on: boolean) => {
    const next = new Set(layers)
    if (on) next.add(id)
    else next.delete(id)
    onLayersChange(next)
  }

  const stepSelection = (delta: 1 | -1) => {
    const ordered = inReadingOrder(data.regions)
    if (ordered.length === 0) return
    const current = ordered.findIndex((region) => region.id === selectedId)
    const next = ordered[(current + delta + ordered.length) % ordered.length] ?? ordered[0]!
    onSelect?.(next.id)
  }

  const nextEvidence = () => {
    if (data.evidence.length === 0) return
    if (!layers.has('evidence')) toggleLayer('evidence', true)
    const current = data.evidence.findIndex((item) => item.elementId === selectedId)
    const next = data.evidence[(current + 1) % data.evidence.length]!
    if (next.elementId) onSelect?.(next.elementId)
    reveal(next.bbox)
  }

  const goToPage = (next: number) => {
    if (next >= 1 && next <= pageCount && next !== page) onPageChange?.(next)
  }

  const onKeyDown = useViewerKeys(rootRef, shortcuts, {
    page: (delta) => goToPage(page + delta),
    toggleLayers: () => setPanelChoice(!panelOpen),
    nextEvidence,
    stepElement: stepSelection,
    zoom: (direction) => zoomTo(stepZoom(zoom, direction)),
    fitPage: () => setFit('page'),
    clearSelection: () => {
      if (!selectedId) return false
      onSelect?.(null)
      return true
    },
  })

  const toPagePoint = (event: { clientX: number; clientY: number }): Point => {
    const stage = stageRef.current!
    const bounds = stage.getBoundingClientRect()
    return clientToPagePoint({ x: event.clientX, y: event.clientY }, { x: bounds.left, y: bounds.top }, { x: stage.scrollLeft, y: stage.scrollTop }, origin)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !stageRef.current) return
    const stage = stageRef.current
    // A press on the scrollbar is not a gesture on the page.
    const bounds = stage.getBoundingClientRect()
    if (event.clientX - bounds.left > stage.clientWidth || event.clientY - bounds.top > stage.clientHeight) return
    stage.setPointerCapture(event.pointerId)
    gesture.current = {
      client: { x: event.clientX, y: event.clientY },
      scroll: { x: stage.scrollLeft, y: stage.scrollTop },
      start: toPagePoint(event),
      moved: false,
      mode: drawing ? 'draw' : 'pan',
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current
    const stage = stageRef.current
    if (!current || !stage) return
    const dx = event.clientX - current.client.x
    const dy = event.clientY - current.client.y
    if (!current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    current.moved = true
    if (current.mode === 'draw') {
      const end = toPagePoint(event)
      setDragBox(
        rectToBBox(
          { x: Math.min(current.start.x, end.x), y: Math.min(current.start.y, end.y), width: Math.abs(end.x - current.start.x), height: Math.abs(end.y - current.start.y) },
          pageSize,
        ),
      )
    } else {
      setPanning(true)
      stage.scrollLeft = current.scroll.x - dx
      stage.scrollTop = current.scroll.y - dy
    }
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current
    gesture.current = null
    setPanning(false)
    if (!current) return
    if (current.mode === 'draw') {
      setDragBox(null)
      const box = bboxFromDrag(current.start, toPagePoint(event), pageSize)
      if (box) onDraw?.(box)
      return
    }
    if (current.moved) return
    // A click: select the innermost element under the pointer. Evidence boxes win when their layer is shown.
    const point = pagePointToNormalised(current.start, pageSize)
    const slop = 3 / Math.max(1, pageSize.width)
    const evidenceHit = layers.has('evidence') ? hitTest(point, data.evidence, slop) : null
    const hit = evidenceHit?.elementId ?? hitTest(point, data.regions, slop)?.id ?? null
    onSelect?.(hit)
  }

  const contentWidth = Math.max(view.width, pageSize.width + PADDING * 2) + inset
  const contentHeight = Math.max(container.height, pageSize.height + PADDING * 2)
  const selected = selectedId ? data.regions.find((region) => region.id === selectedId) : undefined

  return (
    <div ref={rootRef} className={cx('@container/viewer flex h-full min-h-0 flex-col bg-surface-container-low', className)} onKeyDown={onKeyDown}>
      <ViewerToolbar
        start={toolbar}
        compact={compact}
        page={page}
        pageCount={pageCount}
        onPage={goToPage}
        zoom={zoom}
        onZoomStep={(direction) => zoomTo(stepZoom(zoom, direction))}
        onZoomReset={() => zoomTo(1)}
        fit={fit}
        onFit={setFit}
        layersOpen={panelOpen}
        onToggleLayers={() => setPanelChoice(!panelOpen)}
      />

      <div className="relative min-h-0 flex-1">
      <div
        ref={stageRef}
        role="group"
        aria-label={label}
        aria-roledescription={t('viewer.roleDescription')}
        tabIndex={0}
        className={cx('absolute inset-0 overflow-auto outline-offset-[-2px]', drawing ? 'cursor-crosshair' : panning ? 'cursor-grabbing' : 'cursor-default')}
        style={{ touchAction: 'pan-x pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          gesture.current = null
          setPanning(false)
          setDragBox(null)
        }}
      >
        <div className="relative" style={{ width: contentWidth, height: contentHeight }}>
          {container.width > 0 && (
            <div
              className="absolute bg-[var(--ds-overlay-contrast)] shadow-1"
              style={{ left: origin.x, top: origin.y, width: pageSize.width, height: pageSize.height }}
              data-testid="viewer-page"
            >
              {url && !loading ? (
                <img src={url} alt={label} width={pageSize.width} height={pageSize.height} draggable={false} className="block h-full w-full select-none" />
              ) : (
                <Skeleton width="100%" height="100%" />
              )}
              {!loading && <Overlay size={pageSize} devicePixelRatio={devicePixelRatio} data={data} visible={layers} selectedId={selectedId} draft={dragBox ?? draft} />}
            </div>
          )}
        </div>
      </div>
      {panelOpen && <LayerPanel available={availableLayers} layers={layers} onToggle={toggleLayer} data={data} />}
      </div>
      <div className="visually-hidden" aria-live="polite">
        {selected ? t('viewer.selected', { id: selected.id, role: t(ROLE_META[selected.role].label) }) : ''}
      </div>
    </div>
  )
}
