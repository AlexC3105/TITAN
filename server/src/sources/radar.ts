import type { RadarFrame } from '../../../shared/types.ts'
import { fetchUpstreamText } from '../upstream.ts'
import { hostOf, type Built } from '../feed.ts'

// NOAA NCEP GeoServer WMS: MRMS base reflectivity mosaic for the continental US.
// The backend only reads the capabilities document to find the latest frame
// time; the browser then requests tiles for that exact frame from the fixed
// official host, so every overlay carries a real timestamp.

export const RADAR_LAYER = 'conus_bref_qcd'
const WMS = `https://opengeo.ncep.noaa.gov/geoserver/conus/${RADAR_LAYER}/ows`

export const CAPABILITIES_URL = `${WMS}?service=WMS&request=GetCapabilities&version=1.3.0`

export function tileTemplate(frameTime: string): string {
  return (
    `${WMS}?service=WMS&version=1.3.0&request=GetMap&layers=${RADAR_LAYER}&styles=&format=image/png&transparent=true` +
    `&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}&time=${encodeURIComponent(frameTime)}`
  )
}

/** Latest time from the WMS time dimension (comma list, or start/end/period interval). */
export function latestFrameTime(xml: string): string | null {
  const m = /<Dimension[^>]*name="time"[^>]*>([^<]*)<\/Dimension>/i.exec(xml)
  if (!m) return null
  const values = m[1].trim().split(',').map((v) => v.trim()).filter(Boolean)
  const last = values.at(-1)
  if (!last) return null
  const candidate = last.includes('/') ? last.split('/')[1] : last
  const t = Date.parse(candidate)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

export async function buildRadar(fetchImpl: typeof fetch): Promise<Built<RadarFrame>> {
  const r = await fetchUpstreamText(CAPABILITIES_URL, fetchImpl, { accept: 'application/xml', maxBytes: 500_000 })
  if (!r.ok) return { ...r, host: hostOf(CAPABILITIES_URL) }
  const frameTime = latestFrameTime(r.body)
  if (!frameTime) return { ok: false, kind: 'invalid' }
  return { ok: true, data: { layer: RADAR_LAYER, frameTime, tileTemplate: tileTemplate(frameTime) }, sourceTime: frameTime }
}
