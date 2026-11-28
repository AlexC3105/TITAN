import type { RegionConfig } from '../../../shared/regions.ts'
import type { AirportObservation, FlightCategory } from '../../../shared/types.ts'
import { fetchUpstreamJson } from '../upstream.ts'
import { hostOf, type Built } from '../feed.ts'

// aviationweather.gov Data API: METAR (observation) and TAF (forecast) for the
// region's airports. No CORS for browsers, so it is fetched here. The flight
// category is taken as published by AWC, not computed by TITAN.

const AWC = 'https://aviationweather.gov/api/data'
const CATEGORIES: readonly FlightCategory[] = ['VFR', 'MVFR', 'IFR', 'LIFR']

export function metarUrl(region: RegionConfig): string {
  return `${AWC}/metar?ids=${region.airports.map((a) => a.icao).join(',')}&format=json`
}

export function tafUrl(region: RegionConfig): string {
  return `${AWC}/taf?ids=${region.airports.map((a) => a.icao).join(',')}&format=json`
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function iso(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v * 1000).toISOString()
  if (typeof v === 'string' && Number.isFinite(Date.parse(v))) return new Date(v).toISOString()
  return null
}

/** Lowest broken, overcast or obscured layer, in feet; null when there is no ceiling. */
export function ceilingFt(clouds: unknown): number | null {
  if (!Array.isArray(clouds)) return null
  const bases = clouds
    .filter((c): c is Record<string, unknown> => isObj(c) && ['BKN', 'OVC', 'OVX'].includes(String(c.cover)))
    .map((c) => num(c.base))
    .filter((b): b is number => b !== null)
  return bases.length ? Math.min(...bases) : null
}

interface Taf {
  raw: string
  issuedAt: string | null
}

export function normalizeTafs(body: unknown): Map<string, Taf> {
  const out = new Map<string, Taf>()
  if (!Array.isArray(body)) return out
  for (const t of body) {
    if (isObj(t) && typeof t.icaoId === 'string' && typeof t.rawTAF === 'string') {
      out.set(t.icaoId, { raw: t.rawTAF, issuedAt: iso(t.issueTime) })
    }
  }
  return out
}

/** One row per configured airport, in configuration order; airports without a METAR have null fields. */
export function normalizeMetars(body: unknown, region: RegionConfig, tafs: Map<string, Taf>): AirportObservation[] | null {
  if (!Array.isArray(body)) return null
  const byId = new Map<string, Record<string, unknown>>()
  for (const m of body) if (isObj(m) && typeof m.icaoId === 'string') byId.set(m.icaoId, m)
  return region.airports.map((a) => {
    const m = byId.get(a.icao)
    const taf = tafs.get(a.icao)
    const cat = m?.fltCat
    const visib = m?.visib
    return {
      icao: a.icao,
      name: a.name,
      coord: [a.coord[0], a.coord[1]],
      observedAt: iso(m?.obsTime) ?? iso(m?.reportTime),
      flightCategory: typeof cat === 'string' && (CATEGORIES as readonly string[]).includes(cat) ? (cat as FlightCategory) : null,
      visibility: typeof visib === 'number' || typeof visib === 'string' ? `${visib} SM` : null,
      windDirectionDeg: num(m?.wdir),
      windSpeedKt: num(m?.wspd),
      windGustKt: num(m?.wgst),
      ceilingFt: ceilingFt(m?.clouds),
      rawMetar: typeof m?.rawOb === 'string' ? m.rawOb : null,
      rawTaf: taf?.raw ?? null,
      tafIssuedAt: taf?.issuedAt ?? null,
    }
  })
}

export async function buildAirports(region: RegionConfig, fetchImpl: typeof fetch): Promise<Built<AirportObservation[]>> {
  const url = metarUrl(region)
  const [metar, taf] = await Promise.all([fetchUpstreamJson(url, fetchImpl), fetchUpstreamJson(tafUrl(region), fetchImpl)])
  if (!metar.ok) return { ...metar, host: hostOf(url) }
  const tafs = taf.ok ? normalizeTafs(taf.body) : new Map<string, Taf>()
  const data = normalizeMetars(metar.body, region, tafs)
  if (!data) return { ok: false, kind: 'invalid' }
  if (data.every((a) => a.observedAt === null)) return { ok: false, kind: 'invalid' }
  const newest = data.map((a) => a.observedAt).filter((t): t is string => t !== null).sort().at(-1) ?? null
  const notes = taf.ok ? undefined : ['Terminal forecasts (TAF) could not be retrieved. METAR observations are shown.']
  return { ok: true, data, sourceTime: newest, ...(notes ? { notes } : {}) }
}
