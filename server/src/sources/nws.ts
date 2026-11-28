import type { RegionConfig } from '../../../shared/regions.ts'
import type { AlertsPayload, Forecast, WeatherObservation } from '../../../shared/types.ts'
import { alertsUrl, forecastUrl, normalizeAlerts, normalizeForecast, normalizeObservation, observationUrl } from '../../../shared/sources/nws.ts'
import { fetchUpstreamJson } from '../upstream.ts'
import { hostOf, type Built } from '../feed.ts'

// api.weather.gov: station observation, gridpoint forecast and alerts. The
// normalisers are shared with the app's demonstration mode.

const GEOJSON = 'application/geo+json'

export async function buildObservation(region: RegionConfig, fetchImpl: typeof fetch): Promise<Built<WeatherObservation>> {
  const url = observationUrl(region)
  const r = await fetchUpstreamJson(url, fetchImpl, { accept: GEOJSON })
  if (!r.ok) return { ...r, host: hostOf(url) }
  const data = normalizeObservation(r.body)
  return data ? { ok: true, data, sourceTime: data.observedAt } : { ok: false, kind: 'invalid' }
}

export async function buildForecast(region: RegionConfig, fetchImpl: typeof fetch): Promise<Built<Forecast>> {
  const url = forecastUrl(region)
  const r = await fetchUpstreamJson(url, fetchImpl, { accept: GEOJSON })
  if (!r.ok) return { ...r, host: hostOf(url) }
  const data = normalizeForecast(r.body, region.forecastGrid.office)
  return data ? { ok: true, data, sourceTime: data.updatedAt } : { ok: false, kind: 'invalid' }
}

export async function buildAlerts(region: RegionConfig, fetchImpl: typeof fetch, now: number): Promise<Built<AlertsPayload>> {
  const url = alertsUrl(region)
  const r = await fetchUpstreamJson(url, fetchImpl, { accept: GEOJSON })
  if (!r.ok) return { ...r, host: hostOf(url) }
  const data = normalizeAlerts(r.body, region, now)
  // An alert list is "as of" the moment it was retrieved.
  return data
    ? { ok: true, data, sourceTime: new Date(now).toISOString(), ...(data.invalidCount ? { invalidRecords: data.invalidCount } : {}) }
    : { ok: false, kind: 'invalid' }
}
