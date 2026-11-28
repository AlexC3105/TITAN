import { fetchUpstreamJson, type UpstreamFailure } from '../upstream.ts'

// National Hurricane Center list of currently active tropical systems. Fixed
// official URL; an empty list is a valid response (no active storms).
export const NHC_CURRENT_STORMS_URL = 'https://www.nhc.noaa.gov/CurrentStorms.json'

export interface StormDTO {
  id: string
  name: string
  /** NHC classification code, e.g. TD, TS, HU, PTC. */
  classification: string
  lat: number
  lon: number
  /** Values as published by NHC; null when missing or non-numeric. */
  intensity: number | null
  pressure: number | null
  movementDir: number | null
  movementSpeed: number | null
  /** ISO time of the latest NHC update for this system. */
  lastUpdate: string | null
  advisoryNumber: string | null
}

/** Server-side only: where each storm's current forecast GIS archive lives. */
export interface StormProduct {
  advisoryNumber: string | null
  /** Shapefile ZIP URL exactly as published in CurrentStorms.json, or null. */
  archiveUrl: string | null
}

export type StormsResult =
  | { ok: true; storms: StormDTO[]; products: Record<string, StormProduct>; invalid: number }
  | { ok: false; kind: UpstreamFailure }

/** Prefer the cone product's archive, then the track's (NHC publishes one ZIP for both). */
export function productsFrom(list: unknown): Record<string, StormProduct> {
  const out: Record<string, StormProduct> = {}
  if (!Array.isArray(list)) return out
  for (const s of list) {
    if (!s || typeof s.id !== 'string') continue
    const src = s.trackCone ?? s.forecastTrack
    out[s.id] = {
      advisoryNumber: typeof src?.advNum === 'string' ? src.advNum : null,
      archiveUrl: typeof src?.zipFile === 'string' ? src.zipFile : null,
    }
  }
  return out
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

export function normalizeStorms(list: unknown): StormDTO[] {
  if (!Array.isArray(list)) return []
  const storms: StormDTO[] = []
  for (const s of list) {
    if (!s || typeof s.id !== 'string') continue
    const lat = num(s.latitudeNumeric)
    const lon = num(s.longitudeNumeric)
    if (lat === null || lon === null) continue
    storms.push({
      id: s.id,
      name: typeof s.name === 'string' ? s.name : s.id,
      classification: typeof s.classification === 'string' ? s.classification : '',
      lat,
      lon,
      intensity: num(s.intensity),
      pressure: num(s.pressure),
      movementDir: num(s.movementDir),
      movementSpeed: num(s.movementSpeed),
      lastUpdate: typeof s.lastUpdate === 'string' ? s.lastUpdate : null,
      advisoryNumber: typeof s.publicAdvisory?.advNum === 'string' ? s.publicAdvisory.advNum : null,
    })
  }
  return storms
}

export async function fetchStorms(fetchImpl: typeof fetch): Promise<StormsResult> {
  const res = await fetchUpstreamJson(NHC_CURRENT_STORMS_URL, fetchImpl)
  if (!res.ok) return res
  const body = res.body as { activeStorms?: unknown } | null
  if (!body || typeof body !== 'object' || !Array.isArray(body.activeStorms)) return { ok: false, kind: 'invalid' }
  const storms = normalizeStorms(body.activeStorms)
  // Entries without an id or a numeric position are counted, so an unreadable storm is never mistaken for no storm.
  return { ok: true, storms, products: productsFrom(body.activeStorms), invalid: body.activeStorms.length - storms.length }
}
