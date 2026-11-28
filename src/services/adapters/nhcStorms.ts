import type { FeedEnvelope, GeoFeatureCollection, Storm, StormGeometry } from '@shared/types.ts'
import { fetchEnvelope, fetchJson, isArray } from '@/services/http'

// Active tropical systems from NOAA / National Hurricane Center via TITAN's
// backend, which also unpacks the official forecast shapefiles. An empty list
// means no active storms. A failure rejects: there is no substitute storm.

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

const isStorms = (d: unknown): d is Storm[] =>
  isArray(d) && d.every((s) => typeof (s as Storm)?.id === 'string' && Array.isArray((s as Storm).coord))

export const nhcStormsAdapter = {
  id: 'storms',
  fetch: (): Promise<FeedEnvelope<Storm[]>> => fetchEnvelope('/api/v1/storms', isStorms),
}

function featureCollection(v: unknown): GeoFeatureCollection | null {
  const o = v as { type?: unknown; features?: unknown } | null
  return o?.type === 'FeatureCollection' && Array.isArray(o.features) ? (o as GeoFeatureCollection) : null
}

/** Official NHC forecast track and cone for one active storm; null if unavailable. */
export async function fetchStormGeometry(stormId: string): Promise<StormGeometry | null> {
  try {
    const data = (await fetchJson(`/api/v1/storms/${encodeURIComponent(stormId)}/geometry`, {
      timeoutMs: 15_000,
    })) as Record<string, unknown> | null
    if (data?.stormId !== stormId) return null
    return {
      stormId,
      advisoryNumber: str(data.advisoryNumber),
      issuance: str(data.issuance),
      track: featureCollection(data.track),
      cone: featureCollection(data.cone),
      ...(typeof data.reason === 'string' ? { reason: data.reason } : {}),
    }
  } catch {
    return null
  }
}
