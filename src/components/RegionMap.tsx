import { Component, lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { useMapFocusStore } from '@/stores/useMapFocusStore'
import { useMapOverlays } from '@/hooks/useMapOverlays'
import { StaticMap } from '@/components/StaticMap'
import { GlobePlaceholder } from '@/components/GlobePlaceholder'
import { MapLegend } from '@/components/MapLegend'
import { MapItemList, mapItems } from '@/components/MapItemList'

// MapLibre/WebGL map is code-split; only loaded when interactive mode is on.
const MapView = lazy(() => import('@/components/MapView').then((m) => ({ default: m.MapView })))

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') ?? c.getContext('webgl'))
  } catch {
    return false
  }
}

/** If the interactive map chunk cannot load (for example offline before it was ever cached), use the compatibility map. */
class InteractiveBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

const wide = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches

/**
 * Region map with a renderer toggle:
 *  - 'interactive' (default): MapView, MapLibre over the OpenFreeMap vector basemap.
 *  - 'compatibility': StaticMap, USGS raster tiles and DOM markers, no GPU needed.
 * Without WebGL the compatibility renderer is used automatically.
 *
 * Below the map: a collapsible legend, a text list of every plotted item (keyboard
 * and screen reader equivalent of the markers) and the renderer switch. Keeping
 * them outside the map means they never cover markers, controls or attribution.
 */
export function RegionMap({ className = '', legend = true }: { className?: string; legend?: boolean }) {
  const mapMode = useAppStore((s) => s.mapMode)
  const setMapMode = useAppStore((s) => s.setMapMode)
  const o = useMapOverlays()
  const target = useMapFocusStore((s) => s.target)
  const hasWebgl = useMemo(webglAvailable, [])
  const interactive = mapMode === 'interactive' && hasWebgl
  const [legendOpen, setLegendOpen] = useState(() => legend && wide())
  const [listOpen, setListOpen] = useState(false)
  const legendId = useId()
  const listId = useId()
  const count = mapItems(o).length
  const compat = <StaticMap className="h-full w-full" />
  // Load the interactive map library (about 300 KB compressed) only when the map is on or near the screen.
  const mapRef = useRef<HTMLDivElement | null>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')

  useEffect(() => () => useMapFocusStore.getState().clear(), [])
  useEffect(() => {
    if (near || !mapRef.current) return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '300px' })
    io.observe(mapRef.current)
    return () => io.disconnect()
  }, [near])

  const toggle = (open: boolean, label: string, controls: string, onClick: () => void) => (
    <button type="button" aria-expanded={open} aria-controls={controls} onClick={onClick} className="inline-flex items-center gap-1 rounded-md border border-base-700/60 bg-base-900/60 px-2 py-1 text-slate-200 hover:text-slate-100">
      <span aria-hidden="true" className={`inline-block transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}>
        ▸
      </span>
      {label}
    </button>
  )

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <div ref={mapRef} className="relative min-h-0 flex-1">
        {interactive && !near ? (
          <GlobePlaceholder className="h-full w-full" />
        ) : interactive ? (
          <InteractiveBoundary fallback={compat}>
            <Suspense fallback={<GlobePlaceholder className="h-full w-full" />}>
              <MapView className="h-full w-full" />
            </Suspense>
          </InteractiveBoundary>
        ) : (
          compat
        )}
      </div>
      <div className="shrink-0 space-y-2 text-xs" data-map-footer>
        <div className="flex flex-wrap items-center gap-2">
          {toggle(legendOpen, 'Legend', legendId, () => setLegendOpen((v) => !v))}
          {toggle(listOpen, `Plotted items (${count})`, listId, () => setListOpen((v) => !v))}
          <span className="ml-auto">
            {hasWebgl ? (
              <button
                type="button"
                onClick={() => setMapMode(interactive ? 'compatibility' : 'interactive')}
                title={interactive ? 'Switch to the GPU-free compatibility renderer.' : 'Switch to the interactive WebGL map.'}
                className="rounded-md border border-base-700/60 bg-base-900/60 px-2 py-1 text-slate-200 hover:text-slate-100"
              >
                {interactive ? 'Compatibility map' : 'Interactive map'}
              </button>
            ) : (
              mapMode === 'interactive' && <span className="text-slate-300">WebGL unavailable. Showing the compatibility map.</span>
            )}
          </span>
        </div>
        <div id={legendId} hidden={!legendOpen} className="rounded-md border border-base-700/50 bg-base-900/40 px-2 py-1.5 text-slate-200">
          <MapLegend o={o} />
        </div>
        <div id={listId} hidden={!listOpen} className="max-h-72 overflow-y-auto rounded-md border border-base-700/50 bg-base-900/40 px-2 py-1.5 text-slate-200">
          <MapItemList o={o} />
        </div>
        <p role="status" className="sr-only">
          {target ? `Map centred on ${target.label}.` : ''}
        </p>
      </div>
    </div>
  )
}
