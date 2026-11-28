import type { RegionConfig, WaterStationConfig } from '../../../shared/regions.ts'
import type { WaterLevelReading } from '../../../shared/types.ts'
import { fetchUpstreamJson, type Upstream } from '../upstream.ts'
import { hostOf, type Built } from '../feed.ts'
import type { FeedCache } from '../cache.ts'

// NOAA CO-OPS (Tides and Currents): latest 6-minute water level and the
// astronomical tide prediction for the same time. The difference is a factual
// indicator of water above or below the tide alone; TITAN does not forecast it.

const DATAGETTER = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter'
const COMMON = 'time_zone=gmt&units=english&datum=MLLW&format=json&application=titan_ops_monitor'
const PREDICTIONS_TTL_MS = 6 * 3_600_000

export function latestUrl(stationId: string): string {
  return `${DATAGETTER}?${COMMON}&date=latest&product=water_level&station=${stationId}`
}

function ymd(t: number): string {
  return new Date(t).toISOString().slice(0, 10).replaceAll('-', '')
}

/** Predictions for yesterday and today (UTC), so a reading just after midnight still has a match. */
export function predictionsUrl(stationId: string, now: number): string {
  return `${DATAGETTER}?${COMMON}&product=predictions&interval=6&station=${stationId}&begin_date=${ymd(now - 86_400_000)}&end_date=${ymd(now)}`
}

/** CO-OPS GMT time "2026-11-28 02:36" to ISO. */
export function coopsTime(t: unknown): string | null {
  if (typeof t !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t)) return null
  return new Date(`${t.replace(' ', 'T')}:00Z`).toISOString()
}

function value(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

export function parseLatest(body: unknown): { t: string; iso: string; ft: number; quality: string | null } | null {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data) || data.length === 0) return null
  const row = data[data.length - 1] as Record<string, unknown>
  const iso = coopsTime(row?.t)
  const ft = value(row?.v)
  if (!iso || ft === null) return null
  return { t: row.t as string, iso, ft, quality: typeof row.q === 'string' ? row.q : null }
}

export function predictionAt(body: unknown, t: string): number | null {
  const list = (body as { predictions?: unknown } | null)?.predictions
  if (!Array.isArray(list)) return null
  const hit = list.find((p) => (p as Record<string, unknown>)?.t === t) as Record<string, unknown> | undefined
  return hit ? value(hit.v) : null
}

async function cachedPredictions(station: string, fetchImpl: typeof fetch, cache: FeedCache, now: number): Promise<Upstream<unknown>> {
  const key = `coops-predictions:${station}:${ymd(now)}`
  const hit = cache.fresh(key)
  if (hit) return { ok: true, body: JSON.parse(hit.body) }
  const r = await fetchUpstreamJson(predictionsUrl(station, now), fetchImpl)
  if (r.ok && Array.isArray((r.body as { predictions?: unknown } | null)?.predictions)) cache.put(key, JSON.stringify(r.body), PREDICTIONS_TTL_MS)
  return r
}

async function reading(s: WaterStationConfig, fetchImpl: typeof fetch, cache: FeedCache, now: number): Promise<{ reading: WaterLevelReading; failed: boolean; upstream?: Upstream<unknown> }> {
  const empty: WaterLevelReading = { stationId: s.id, stationName: s.name, coord: [s.coord[0], s.coord[1]], observedAt: null, observedFt: null, predictedFt: null, anomalyFt: null, quality: null }
  const latest = await fetchUpstreamJson(latestUrl(s.id), fetchImpl)
  if (!latest.ok) return { reading: empty, failed: true, upstream: latest }
  const obs = parseLatest(latest.body)
  if (!obs) return { reading: empty, failed: true }
  const pred = await cachedPredictions(s.id, fetchImpl, cache, now)
  const predictedFt = pred.ok ? predictionAt(pred.body, obs.t) : null
  return {
    failed: false,
    reading: {
      ...empty,
      observedAt: obs.iso,
      observedFt: obs.ft,
      predictedFt,
      // CO-OPS publishes three decimals: keep that precision so displayed values always add up.
      anomalyFt: predictedFt === null ? null : Math.round((obs.ft - predictedFt) * 1000) / 1000,
      quality: obs.quality,
    },
  }
}

export async function buildWaterLevels(region: RegionConfig, fetchImpl: typeof fetch, cache: FeedCache, now: number): Promise<Built<WaterLevelReading[]>> {
  const results = await Promise.all(region.waterStations.map((s) => reading(s, fetchImpl, cache, now)))
  if (results.every((r) => r.failed)) {
    const first = results.find((r) => r.upstream && !r.upstream.ok)?.upstream
    if (first && !first.ok) return { ...first, host: hostOf(DATAGETTER) }
    return { ok: false, kind: 'invalid' }
  }
  const data = results.map((r) => r.reading)
  const failed = results.filter((r) => r.failed).map((r) => r.reading.stationName)
  const notes = ['Water levels are preliminary 6-minute data unless marked verified. Heights are feet above MLLW.']
  if (failed.length) notes.push(`No current reading from ${failed.join(', ')}.`)
  const newest = data.map((d) => d.observedAt).filter((t): t is string => t !== null).sort().at(-1) ?? null
  return { ok: true, data, sourceTime: newest, notes }
}
