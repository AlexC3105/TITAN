import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useMapOverlays } from '@/hooks/useMapOverlays'
import { boundsCenter, classificationLabel, coneRings, fitZoom, forecastPoints, geometryBounds, trackLines } from '@/services/stormGeometry'
import { USGS_ATTRIBUTION, USGS_DARK_FILTER, USGS_MAX_ZOOM, usgsTileUrl, wmsTileUrl } from '@/services/basemap'
import { FLIGHT_CATEGORY_COLOR, INFRA_COLOR, WATER_COLOR, signedFeet } from '@/services/mapStyle'
import { overlayAttributions } from '@/components/MapLegend'
import { useMapFocusStore } from '@/stores/useMapFocusStore'
import type { Storm } from '@/types'

// Non-WebGL map: USGS raster tiles as <img>, a NOAA radar WMS overlay, and DOM
// markers, with pan and zoom by pointer or keyboard (arrow keys, + and -).
// Works on any browser regardless of GPU support.

const TILE = 256
const MIN_Z = 4
const MAX_Z = USGS_MAX_ZOOM

function project(lon: number, lat: number, worldSize: number): [number, number] {
  const x = ((lon + 180) / 360) * worldSize
  const latRad = (lat * Math.PI) / 180
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * worldSize
  return [x, y]
}

function unproject(x: number, y: number, worldSize: number): [number, number] {
  const lon = (x / worldSize) * 360 - 180
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldSize)))
  return [lon, (latRad * 180) / Math.PI]
}

export function StaticMap({ className = '' }: { className?: string }) {
  const o = useMapOverlays()
  const containerRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number } | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(9)
  const [center, setCenter] = useState<[number, number]>(() => [o.region.center[0], o.region.center[1]])
  const [tileErrors, setTileErrors] = useState(0)
  const [tileLoads, setTileLoads] = useState(0)
  const focus = useMapFocusStore((s) => s.target)

  useEffect(() => {
    setCenter([o.region.center[0], o.region.center[1]])
    setZoom(9)
  }, [o.region.id])

  // Frame the selected storm's official forecast (or the storm itself).
  useEffect(() => {
    if (!o.selectedStormId || size.w === 0) return
    const bounds = geometryBounds(o.geometry)
    if (bounds) {
      setCenter(boundsCenter(bounds))
      setZoom(fitZoom(bounds, size.w, size.h, MIN_Z, 9))
    } else {
      const storm = o.storms.find((st) => st.id === o.selectedStormId)
      if (storm) {
        setCenter(storm.coord)
        setZoom(6)
      }
    }
  }, [o.selectedStormId, o.geometry])

  // Centre on an item chosen from the accessible list of plotted items.
  useEffect(() => {
    if (!focus) return
    setCenter(focus.coord)
    setZoom((z) => Math.max(z, 10))
  }, [focus?.seq])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const worldSize = 2 ** zoom * TILE
  const n = 2 ** zoom
  const [cx, cy] = project(center[0], center[1], worldSize)
  const originX = cx - size.w / 2
  const originY = cy - size.h / 2
  const toScreen = (lon: number, lat: number): [number, number] => {
    const [x, y] = project(lon, lat, worldSize)
    return [x - originX, y - originY]
  }

  const tiles: { key: string; z: number; x: number; y: number; left: number; top: number }[] = []
  if (size.w > 0 && size.h > 0) {
    for (let tx = Math.floor(originX / TILE); tx <= Math.floor((originX + size.w) / TILE); tx++) {
      for (let ty = Math.floor(originY / TILE); ty <= Math.floor((originY + size.h) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue
        tiles.push({ key: `${zoom}_${tx}_${ty}`, z: zoom, x: ((tx % n) + n) % n, y: ty, left: tx * TILE - originX, top: ty * TILE - originY })
      }
    }
  }
  const basemapFailed = tileErrors > 0 && tileLoads === 0

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    dragRef.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    const dx = e.clientX - dragRef.current.x
    const dy = e.clientY - dragRef.current.y
    dragRef.current = { x: e.clientX, y: e.clientY }
    setCenter(unproject(cx - dx, cy - dy, worldSize))
  }
  function onPointerUp() {
    dragRef.current = null
  }
  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const step = 80
    const pan: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    if (pan[e.key]) {
      e.preventDefault()
      setCenter(unproject(cx + pan[e.key][0], cy + pan[e.key][1], worldSize))
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      setZoom((z) => Math.min(MAX_Z, z + 1))
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault()
      setZoom((z) => Math.max(MIN_Z, z - 1))
    }
  }
  const focused = (id: string) => focus?.id === id

  const path = (coords: number[][]) => coords.map((c) => toScreen(c[0], c[1]).join(',')).join(' ')
  const attributions = [USGS_ATTRIBUTION, ...overlayAttributions(o)]

  return (
    <div className={`relative overflow-hidden rounded-xl border border-base-700/60 bg-base-950 ${className}`}>
      <div
        ref={containerRef}
        className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onKeyDown={onKeyDown}
        tabIndex={0}
        role="region"
        aria-roledescription="map"
        aria-label={`Map of ${o.region.name}. Arrow keys pan, plus and minus zoom. Every plotted item is listed under Plotted items below the map.`}
      >
        <div className="absolute inset-0" style={{ filter: USGS_DARK_FILTER }}>
          {tiles.map((t) => (
            <img
              key={t.key}
              src={usgsTileUrl(t.z, t.x, t.y)}
              alt=""
              draggable={false}
              onLoad={() => setTileLoads((c) => c + 1)}
              onError={() => setTileErrors((c) => c + 1)}
              className="pointer-events-none absolute max-w-none select-none"
              style={{ left: t.left, top: t.top, width: TILE, height: TILE }}
            />
          ))}
        </div>

        {o.radar &&
          tiles.map((t) => (
            <img
              key={`r${t.key}`}
              src={wmsTileUrl(o.radar!.tileTemplate, t.z, t.x, t.y)}
              alt=""
              draggable={false}
              className="pointer-events-none absolute max-w-none select-none opacity-70"
              style={{ left: t.left, top: t.top, width: TILE, height: TILE }}
            />
          ))}

        {size.w > 0 && o.geometry && (
          <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
            {coneRings(o.geometry.cone).map((ring, i) => (
              <polygon key={`c${i}`} points={path(ring)} fill="#cbd5e1" fillOpacity={0.14} stroke="#cbd5e1" strokeOpacity={0.6} strokeWidth={1} />
            ))}
            {trackLines(o.geometry.track).map((line, i) => (
              <polyline key={`t${i}`} points={path(line)} fill="none" stroke="#f8fafc" strokeWidth={1.5} strokeDasharray="4 3" />
            ))}
            {forecastPoints(o.geometry.track).map((pt, i) => {
              const [x, y] = toScreen(pt.coord[0], pt.coord[1])
              return <circle key={`p${i}`} cx={x} cy={y} r={3.5} fill="#0b1220" stroke="#f8fafc" strokeWidth={1.5} />
            })}
          </svg>
        )}

        {size.w > 0 && (
          <>
            {o.infra.map((p) => (
              <Dot key={p.id} pos={toScreen(p.coord[0], p.coord[1])} color={INFRA_COLOR[p.kind]} size={9} title={`${p.name} (reference location)`} focused={focused(`infra-${p.id}`)} />
            ))}
            {o.waterLevels.map((w) => (
              <Label
                key={w.stationId}
                pos={toScreen(w.coord[0], w.coord[1])}
                color={WATER_COLOR}
                ring
                text={signedFeet(w.anomalyFt)}
                title={`${w.stationName} tide station. Observed ${w.observedFt ?? 'n/a'} ft, predicted ${w.predictedFt ?? 'n/a'} ft above MLLW`}
                focused={focused(`water-${w.stationId}`)}
              />
            ))}
            {o.airports.map((a) => (
              <Label
                key={a.icao}
                pos={toScreen(a.coord[0], a.coord[1])}
                color={FLIGHT_CATEGORY_COLOR[a.flightCategory ?? 'unknown']}
                text={`${a.icao} ${a.flightCategory ?? 'n/a'}`}
                title={`${a.name}: ${a.flightCategory ?? 'flight category not reported'}`}
                focused={focused(`airport-${a.icao}`)}
              />
            ))}
            {o.storms.map((st) => (
              <StormMarker
                key={st.id}
                storm={st}
                pos={toScreen(st.coord[0], st.coord[1])}
                selected={st.id === o.selectedStormId}
                onSelect={() => void o.toggleStorm(st.id)}
              />
            ))}
          </>
        )}
      </div>

      <div className="absolute right-2 top-2 z-10 flex flex-col overflow-hidden rounded-md border border-base-700/60 bg-base-850 font-mono">
        <button onClick={() => setZoom((z) => Math.min(MAX_Z, z + 1))} className="h-8 w-8 text-slate-100 hover:bg-base-800" aria-label="Zoom in">
          +
        </button>
        <button
          onClick={() => setZoom((z) => Math.max(MIN_Z, z - 1))}
          className="h-8 w-8 border-t border-base-700/60 text-slate-100 hover:bg-base-800"
          aria-label="Zoom out"
        >
          −
        </button>
      </div>

      {basemapFailed && (
        <div role="status" className="pointer-events-none absolute left-2 right-12 top-2 z-10 rounded-md border border-base-700/60 bg-base-900/90 px-3 py-1.5 text-xs text-slate-200">
          Basemap tiles could not be loaded. Data overlays are still shown.
        </div>
      )}

      <div className="pointer-events-none absolute bottom-1 right-1 z-10 max-w-[calc(100%-0.5rem)] rounded bg-base-900/80 px-1.5 py-0.5 text-right text-xs text-slate-300">
        {attributions.join(' · ')}
      </div>
    </div>
  )
}

const FOCUS_RING = '0 0 0 2px #0b1220, 0 0 0 4px #f8fafc'

function Dot({ pos, color, size, title, focused }: { pos: [number, number]; color: string; size: number; title: string; focused?: boolean }) {
  return (
    <div
      title={title}
      data-focused={focused || undefined}
      className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
      style={{ left: pos[0], top: pos[1], width: size, height: size, background: color, boxShadow: focused ? FOCUS_RING : `0 0 0 3px ${color}33` }}
    />
  )
}

function Label({ pos, color, text, title, ring, focused }: { pos: [number, number]; color: string; text: string; title: string; ring?: boolean; focused?: boolean }) {
  return (
    <div title={title} data-focused={focused || undefined} className={`absolute flex -translate-y-1/2 items-center gap-1 ${focused ? 'z-10' : ''}`} style={{ left: pos[0] - 5, top: pos[1] }}>
      <span
        className="block h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ ...(ring ? { border: `2px solid ${color}`, background: '#0b1220' } : { background: color }), ...(focused ? { boxShadow: FOCUS_RING } : {}) }}
      />
      <span className="whitespace-nowrap rounded bg-base-900/85 px-1 text-[0.6875rem] text-slate-100">{text}</span>
    </div>
  )
}

function StormMarker({ storm, pos, selected, onSelect }: { storm: Storm; pos: [number, number]; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onSelect}
      title={`${storm.name}, ${classificationLabel(storm.classification)} (NHC)`}
      aria-pressed={selected}
      className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1"
      style={{ left: pos[0], top: pos[1] }}
    >
      <span
        className="block rounded-full border-2 bg-base-950"
        style={{ width: 14, height: 14, borderColor: selected ? '#f8fafc' : '#cbd5e1', boxShadow: selected ? '0 0 0 3px #f8fafc55' : 'none' }}
      />
      <span className="whitespace-nowrap rounded bg-base-900/85 px-1 text-[0.6875rem] text-slate-100">
        {storm.classification} {storm.name}
      </span>
    </button>
  )
}
