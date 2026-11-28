import type { MapOverlays } from '@/hooks/useMapOverlays'
import { useMapFocusStore } from '@/stores/useMapFocusStore'
import { signedFeet } from '@/services/mapStyle'
import { classificationLabel } from '@/services/stormGeometry'

// Text equivalent of the map: every plotted item, with its value in words, and
// a button that centres either map renderer on it. Built from the same overlay
// data the map draws, so the two cannot disagree.

export interface MapItem {
  id: string
  group: string
  label: string
  value: string
  coord: [number, number]
  stormId?: string
}

export function mapItems(o: MapOverlays): MapItem[] {
  const items: MapItem[] = []
  for (const st of o.storms) items.push({ id: `storm-${st.id}`, group: 'Tropical systems (NOAA NHC)', label: `${classificationLabel(st.classification)} ${st.name}`, value: st.intensityKt !== null ? `${st.intensityKt} kt` : 'intensity not reported', coord: st.coord, stormId: st.id })
  for (const a of o.airports) items.push({ id: `airport-${a.icao}`, group: 'Airports (NOAA AWC)', label: `${a.icao} ${a.name}`, value: a.flightCategory ? `flight category ${a.flightCategory}` : 'flight category not reported', coord: a.coord })
  for (const w of o.waterLevels) items.push({ id: `water-${w.stationId}`, group: 'Tide stations (NOAA CO-OPS)', label: w.stationName, value: w.anomalyFt === null ? 'difference not available' : `${signedFeet(w.anomalyFt)} from predicted tide`, coord: w.coord })
  for (const p of o.infra) items.push({ id: `infra-${p.id}`, group: 'Reference locations (not live data)', label: p.name, value: p.kind, coord: p.coord })
  return items
}

export function MapItemList({ o }: { o: MapOverlays }) {
  const show = useMapFocusStore((s) => s.show)
  const target = useMapFocusStore((s) => s.target)
  const items = mapItems(o)
  if (items.length === 0) return <p className="text-slate-400">No items are plotted. Turn layers on under Layers.</p>
  const groups = [...new Set(items.map((i) => i.group))]
  return (
    <div className="space-y-2" data-map-items>
      {groups.map((g) => (
        <div key={g}>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">{g}</h3>
          <ul className="space-y-1">
            {items
              .filter((i) => i.group === g)
              .map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0">
                    <span className="text-slate-100">{i.label}</span> <span className="text-slate-400">{i.value}</span>
                  </span>
                  <span className="flex shrink-0 gap-1.5">
                    {i.stormId && (
                      <button type="button" onClick={() => void o.toggleStorm(i.stormId!)} aria-pressed={o.selectedStormId === i.stormId} className="rounded border border-base-600 px-2 py-0.5 text-slate-100 hover:bg-base-800">
                        {o.selectedStormId === i.stormId ? 'Hide forecast' : 'Show forecast'}
                        <span className="sr-only"> for {i.label}</span>
                      </button>
                    )}
                    <button type="button" data-map-item={i.id} onClick={() => show(i.id, i.label, i.coord)} aria-pressed={target?.id === i.id} className="rounded border border-base-600 px-2 py-0.5 text-slate-100 hover:bg-base-800">
                      Show on map<span className="sr-only">: {i.label}</span>
                    </button>
                  </span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
