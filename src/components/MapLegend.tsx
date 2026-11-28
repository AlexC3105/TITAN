import type { ReactElement } from 'react'
import type { MapOverlays } from '@/hooks/useMapOverlays'
import { FLIGHT_CATEGORY_COLOR, INFRA_COLOR, WATER_COLOR } from '@/services/mapStyle'
import { formatTime } from '@/utils/format'

function Swatch({ color, label, ring }: { color: string; label: string; ring?: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
        style={ring ? { border: `2px solid ${color}` } : { background: color }}
      />
      {label}
    </li>
  )
}

/** Legend entries for whatever is currently drawn. Every colour also has a text label. */
export function legendItems(o: MapOverlays): ReactElement[] {
  const items: ReactElement[] = []
  if (o.airports.length) {
    items.push(<Swatch key="vfr" color={FLIGHT_CATEGORY_COLOR.VFR} label="VFR" />, <Swatch key="mvfr" color={FLIGHT_CATEGORY_COLOR.MVFR} label="MVFR" />)
    items.push(<Swatch key="ifr" color={FLIGHT_CATEGORY_COLOR.IFR} label="IFR" />, <Swatch key="lifr" color={FLIGHT_CATEGORY_COLOR.LIFR} label="LIFR" />)
  }
  if (o.waterLevels.length) items.push(<Swatch key="water" color={WATER_COLOR} label="Tide station (difference from predicted tide)" ring />)
  for (const kind of [...new Set(o.infra.map((p) => p.kind))]) {
    items.push(<Swatch key={`ref-${kind}`} color={INFRA_COLOR[kind]} label={`${kind[0].toUpperCase()}${kind.slice(1)} (reference)`} />)
  }
  if (o.storms.length) items.push(<Swatch key="storm" color="#e2e8f0" label="Tropical system" ring />)
  return items
}

/** Legend content, rendered below the map so it never covers markers, controls or attribution. */
export function MapLegend({ o }: { o: MapOverlays }) {
  const items = legendItems(o)
  if (items.length === 0 && !o.radar) return <p className="text-slate-400">No layers are drawn.</p>
  return (
    <div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">{items}</ul>
      {o.radar && <p className="mt-1 text-slate-300">Radar frame {formatTime(o.radar.frameTime)}</p>}
    </div>
  )
}

/** Overlay attributions (the basemap's own attribution is shown by each renderer). */
export function overlayAttributions(o: MapOverlays): string[] {
  const out: string[] = []
  if (o.radar) out.push('Radar: NOAA MRMS')
  if (o.storms.length) out.push('Storms: NOAA NHC')
  if (o.airports.length) out.push('Airports: NOAA AWC')
  if (o.waterLevels.length) out.push('Water levels: NOAA CO-OPS')
  return out
}
