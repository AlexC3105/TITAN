import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
// MapLibre 6 loads its worker from a separate module next to its own script; after
// bundling that path does not exist, so point it at the copied asset explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { GlobePlaceholder } from '@/components/GlobePlaceholder'
import { useMapFocusStore, prefersReducedMotion } from '@/stores/useMapFocusStore'
import { useMapOverlays, type MapOverlays } from '@/hooks/useMapOverlays'
import { FALLBACK_STYLE, OPENFREEMAP_STYLE_URL } from '@/services/basemap'
import { FLIGHT_CATEGORY_COLOR, INFRA_COLOR, WATER_COLOR, signedFeet } from '@/services/mapStyle'
import { classificationLabel, geometryBounds } from '@/services/stormGeometry'
import type { GeoFeatureCollection, StormGeometry } from '@/types'

// Interactive map (MapLibre GL) over the keyless OpenFreeMap vector basemap.
// If the basemap cannot be loaded the map switches to a plain background and
// keeps drawing every data overlay, with a notice saying so.

maplibregl.setWorkerUrl(workerUrl)

const EMPTY_FC: GeoFeatureCollection = { type: 'FeatureCollection', features: [] }

function markerEl(color: string, text: string | null, ring = false, focused = false): HTMLElement {
  const el = document.createElement('div')
  el.style.cssText = `display:flex;align-items:center;gap:4px;pointer-events:auto${focused ? ';z-index:2' : ''}`
  if (focused) el.dataset.focused = 'true'
  const dot = document.createElement('span')
  dot.style.cssText = `display:block;width:10px;height:10px;border-radius:9999px;${ring ? `border:2px solid ${color};background:#0b1220` : `background:${color}`}${focused ? ';box-shadow:0 0 0 2px #0b1220,0 0 0 4px #f8fafc' : ''}`
  el.append(dot)
  if (text) {
    const label = document.createElement('span')
    label.textContent = text
    label.style.cssText = 'white-space:nowrap;border-radius:4px;background:rgba(11,18,32,.85);padding:0 4px;font-size:0.6875rem;color:#f1f5f9'
    el.append(label)
  }
  return el
}

function marker(coord: [number, number], el: HTMLElement, title: string) {
  el.title = title
  return new maplibregl.Marker({ element: el, anchor: 'left', offset: [-5, 0] }).setLngLat(coord)
}

/** (Re)create overlay sources and layers; safe to call after every style change. */
function ensureLayers(map: maplibregl.Map, o: MapOverlays) {
  if (o.radar) {
    const src = map.getSource('radar') as maplibregl.RasterTileSource | undefined
    if (src && (src as unknown as { tiles?: string[] }).tiles?.[0] !== o.radar.tileTemplate) {
      map.removeLayer('radar')
      map.removeSource('radar')
    }
    if (!map.getSource('radar')) {
      map.addSource('radar', { type: 'raster', tiles: [o.radar.tileTemplate], tileSize: 256, attribution: 'Radar: NOAA MRMS' })
      map.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.7 } })
    }
  } else if (map.getSource('radar')) {
    map.removeLayer('radar')
    map.removeSource('radar')
  }
  if (!map.getSource('nhc-cone')) {
    map.addSource('nhc-cone', { type: 'geojson', data: EMPTY_FC as GeoJSON.FeatureCollection, attribution: 'Storms: NOAA NHC' })
    map.addSource('nhc-track', { type: 'geojson', data: EMPTY_FC as GeoJSON.FeatureCollection })
    map.addLayer({ id: 'nhc-cone-fill', type: 'fill', source: 'nhc-cone', paint: { 'fill-color': '#cbd5e1', 'fill-opacity': 0.14 } })
    map.addLayer({ id: 'nhc-cone-line', type: 'line', source: 'nhc-cone', paint: { 'line-color': '#cbd5e1', 'line-opacity': 0.6, 'line-width': 1 } })
    map.addLayer({
      id: 'nhc-track-line',
      type: 'line',
      source: 'nhc-track',
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#f8fafc', 'line-width': 1.5, 'line-dasharray': [3, 2] },
    })
    map.addLayer({
      id: 'nhc-track-points',
      type: 'circle',
      source: 'nhc-track',
      filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 3.5, 'circle-color': '#0b1220', 'circle-stroke-color': '#f8fafc', 'circle-stroke-width': 1.5 },
    })
  }
  setStormGeometry(map, o.geometry)
}

function setStormGeometry(map: maplibregl.Map, geometry: StormGeometry | null) {
  ;(map.getSource('nhc-cone') as maplibregl.GeoJSONSource | undefined)?.setData((geometry?.cone ?? EMPTY_FC) as GeoJSON.FeatureCollection)
  ;(map.getSource('nhc-track') as maplibregl.GeoJSONSource | undefined)?.setData((geometry?.track ?? EMPTY_FC) as GeoJSON.FeatureCollection)
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') ?? c.getContext('webgl'))
  } catch {
    return false
  }
}

export function MapView({ className = '' }: { className?: string }) {
  const o = useMapOverlays()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const overlaysRef = useRef(o)
  const markersRef = useRef<maplibregl.Marker[]>([])
  const teardownRef = useRef<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [basemapFailed, setBasemapFailed] = useState(false)
  const focus = useMapFocusStore((s) => s.target)
  overlaysRef.current = o

  // Create the map once; survive StrictMode's double invoke by deferring teardown.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    if (teardownRef.current !== null) {
      clearTimeout(teardownRef.current)
      teardownRef.current = null
    }
    if (!mapRef.current) {
      if (!webglAvailable()) {
        setFailed(true)
        return
      }
      try {
        const map = new maplibregl.Map({
          container,
          style: OPENFREEMAP_STYLE_URL,
          center: [o.region.center[0], o.region.center[1]],
          zoom: 9,
          // Always expanded: OpenFreeMap and OpenStreetMap attribution must stay visible.
          attributionControl: { compact: false, customAttribution: 'Data: NOAA NWS, NHC, AWC, CO-OPS' },
          canvasContextAttributes: { preserveDrawingBuffer: true },
        })
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
        let fellBack = false
        map.on('error', (e) => {
          const sourceId = (e as { sourceId?: string }).sourceId
          // Style JSON failed (no style yet) or basemap tiles failed: fall back or flag, keep overlays.
          if (!fellBack && !map.isStyleLoaded() && !sourceId) {
            fellBack = true
            setBasemapFailed(true)
            map.setStyle(FALLBACK_STYLE)
          } else if (sourceId && !['radar', 'nhc-cone', 'nhc-track'].includes(sourceId)) {
            setBasemapFailed(true)
          }
        })
        map.on('style.load', () => ensureLayers(map, overlaysRef.current))
        const ro = new ResizeObserver(() => map.resize())
        ro.observe(container)
        map.once('remove', () => ro.disconnect())
        mapRef.current = map
      } catch {
        setFailed(true)
      }
    }
    return () => {
      teardownRef.current = window.setTimeout(() => {
        mapRef.current?.remove()
        mapRef.current = null
        teardownRef.current = null
      }, 150)
    }
  }, [])

  useEffect(() => {
    mapRef.current?.flyTo({ center: [o.region.center[0], o.region.center[1]], zoom: 9, speed: 1.4, animate: !prefersReducedMotion() })
  }, [o.region.id])

  // Centre on an item chosen from the accessible list of plotted items.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !focus) return
    map.flyTo({ center: focus.coord, zoom: Math.max(map.getZoom(), 10), animate: !prefersReducedMotion() })
  }, [focus?.seq])

  // Markers (HTML, so they need no basemap fonts).
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    markersRef.current.forEach((m) => m.remove())
    const ms: maplibregl.Marker[] = []
    const f = (id: string) => focus?.id === id
    for (const p of o.infra) ms.push(marker(p.coord, markerEl(INFRA_COLOR[p.kind], null, false, f(`infra-${p.id}`)), `${p.name} (reference location)`))
    for (const w of o.waterLevels)
      ms.push(marker(w.coord, markerEl(WATER_COLOR, signedFeet(w.anomalyFt), true, f(`water-${w.stationId}`)), `${w.stationName} tide station`))
    for (const a of o.airports)
      ms.push(marker(a.coord, markerEl(FLIGHT_CATEGORY_COLOR[a.flightCategory ?? 'unknown'], `${a.icao} ${a.flightCategory ?? 'n/a'}`, false, f(`airport-${a.icao}`)), a.name))
    for (const st of o.storms) {
      const selected = st.id === o.selectedStormId
      const el = markerEl(selected ? '#f8fafc' : '#cbd5e1', `${st.classification} ${st.name}`, true)
      el.style.cursor = 'pointer'
      // Keyboard reachable, like the compatibility map's storm buttons.
      el.setAttribute('role', 'button')
      el.tabIndex = 0
      el.setAttribute('aria-pressed', String(selected))
      el.setAttribute('aria-label', `${classificationLabel(st.classification)} ${st.name}. ${selected ? 'Hide' : 'Show'} the NHC forecast track and cone`)
      el.addEventListener('click', (e) => {
        e.stopPropagation()
        void o.toggleStorm(st.id)
      })
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          void o.toggleStorm(st.id)
        }
      })
      ms.push(marker(st.coord, el, `${st.name}, ${classificationLabel(st.classification)} (NHC)`))
    }
    ms.forEach((m) => m.addTo(map))
    markersRef.current = ms
  }, [o.infra, o.waterLevels, o.airports, o.storms, o.selectedStormId, o.toggleStorm, focus?.id])

  // Raster and GeoJSON overlays, and storm framing.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      ensureLayers(map, o)
      const bounds = geometryBounds(o.geometry)
      if (bounds) map.fitBounds([[bounds[0], bounds[1]], [bounds[2], bounds[3]]], { padding: 40, maxZoom: 9, duration: prefersReducedMotion() ? 0 : 800 })
    }
    if (map.isStyleLoaded()) apply()
    else map.once('idle', apply)
    return () => {
      map.off('idle', apply)
    }
  }, [o.radar, o.geometry])

  if (failed) return <GlobePlaceholder className={className} failed />

  return (
    <div className={`relative overflow-hidden rounded-xl border border-base-700/60 bg-base-950 ${className}`}>
      {/* Inline position: maplibre-gl.css sets .maplibregl-map { position: relative }. */}
      <div
        ref={containerRef}
        style={{ position: 'absolute', inset: 0 }}
        role="region"
        aria-label={`Interactive map of ${o.region.name}. Every plotted item is listed under Plotted items below the map.`}
      />
      {basemapFailed && (
        <div role="status" className="pointer-events-none absolute left-2 right-12 top-2 z-10 rounded-md border border-base-700/60 bg-base-900/90 px-3 py-1.5 text-center text-xs text-slate-200">
          The OpenFreeMap basemap could not be loaded. Data overlays are still shown.
        </div>
      )}
    </div>
  )
}
