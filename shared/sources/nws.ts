import type { RegionConfig } from '../regions.ts'
import type {
  AlertSeverity,
  AlertsPayload,
  Forecast,
  ForecastPeriod,
  WeatherAlert,
  WeatherObservation,
} from '../types.ts'

// Pure normalisers for api.weather.gov responses. They validate the shape they
// rely on and return null for anything malformed, so a bad payload is reported
// as unavailable instead of being half-rendered.

export const NWS_BASE = 'https://api.weather.gov'

export function observationUrl(region: RegionConfig): string {
  return `${NWS_BASE}/stations/${region.observationStation}/observations/latest`
}

export function forecastUrl(region: RegionConfig): string {
  const g = region.forecastGrid
  return `${NWS_BASE}/gridpoints/${g.office}/${g.x},${g.y}/forecast`
}

/** Statewide query; scope filtering happens in normalizeAlerts. */
export function alertsUrl(region: RegionConfig): string {
  const state = region.alertUgc[0]?.slice(0, 2) ?? 'FL'
  return `${NWS_BASE}/alerts/active?area=${state}`
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

function isoOrNull(v: unknown): string | null {
  const s = str(v)
  return s !== null && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null
}

/** NWS quantitative value: accept only the expected unit code; anything else is null. */
function quantity(v: unknown, unit: string): number | null {
  if (!isObj(v) || v.unitCode !== unit) return null
  return typeof v.value === 'number' && Number.isFinite(v.value) ? v.value : null
}

export function normalizeObservation(body: unknown): WeatherObservation | null {
  if (!isObj(body) || !isObj(body.properties)) return null
  const p = body.properties
  const observedAt = isoOrNull(p.timestamp)
  const stationId = str(p.stationId) ?? (str(p.station)?.split('/').pop() ?? null)
  if (!observedAt || !stationId) return null
  return {
    stationId,
    stationName: str(p.stationName) ?? stationId,
    observedAt,
    description: str(p.textDescription),
    temperatureC: quantity(p.temperature, 'wmoUnit:degC'),
    dewpointC: quantity(p.dewpoint, 'wmoUnit:degC'),
    windDirectionDeg: quantity(p.windDirection, 'wmoUnit:degree_(angle)'),
    windSpeedKmh: quantity(p.windSpeed, 'wmoUnit:km_h-1'),
    windGustKmh: quantity(p.windGust, 'wmoUnit:km_h-1'),
    pressurePa: quantity(p.barometricPressure, 'wmoUnit:Pa'),
    visibilityM: quantity(p.visibility, 'wmoUnit:m'),
    relativeHumidity: quantity(p.relativeHumidity, 'wmoUnit:percent'),
  }
}

export function normalizeForecast(body: unknown, office: string): Forecast | null {
  if (!isObj(body) || !isObj(body.properties) || !Array.isArray(body.properties.periods)) return null
  const periods: ForecastPeriod[] = []
  for (const raw of body.properties.periods) {
    if (!isObj(raw)) continue
    const name = str(raw.name)
    const startTime = isoOrNull(raw.startTime)
    const endTime = isoOrNull(raw.endTime)
    const shortForecast = str(raw.shortForecast)
    if (!name || !startTime || !endTime || !shortForecast) continue
    const pop = isObj(raw.probabilityOfPrecipitation) ? raw.probabilityOfPrecipitation.value : null
    periods.push({
      name,
      startTime,
      endTime,
      isDaytime: raw.isDaytime === true,
      temperature: typeof raw.temperature === 'number' ? raw.temperature : null,
      temperatureUnit: raw.temperatureUnit === 'C' ? 'C' : 'F',
      precipitationChance: typeof pop === 'number' ? pop : null,
      windSpeed: str(raw.windSpeed),
      windDirection: str(raw.windDirection),
      shortForecast,
    })
  }
  if (periods.length === 0) return null
  return { office, updatedAt: isoOrNull(body.properties.updateTime), periods }
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 }

function severity(v: unknown): AlertSeverity {
  return typeof v === 'string' && v in SEVERITY_RANK ? (v as AlertSeverity) : 'Unknown'
}

/**
 * Keep only actual alerts whose UGC codes intersect the region's scope, drop
 * alerts that a newer message in the same response supersedes, drop alerts that
 * have already ended at `now`, and sort most severe first. Returns null when the
 * payload is not a FeatureCollection.
 */
export function normalizeAlerts(body: unknown, region: RegionConfig, now: number): AlertsPayload | null {
  if (!isObj(body) || !Array.isArray(body.features)) return null
  const scope = new Set(region.alertUgc)
  let invalidCount = 0
  const actual: { properties: Record<string, unknown> }[] = []
  for (const f of body.features) {
    if (!isObj(f) || !isObj(f.properties)) {
      invalidCount++
      continue
    }
    const p = f.properties
    if (p.status !== 'Actual') continue
    const ugc = isObj(p.geocode) ? p.geocode.UGC : undefined
    // An actual alert we cannot identify or scope is reported, never silently dropped as irrelevant.
    if (str(p.id) === null || !Array.isArray(ugc) || ugc.length === 0) {
      invalidCount++
      continue
    }
    actual.push(f as { properties: Record<string, unknown> })
  }

  const superseded = new Set<string>()
  for (const f of actual) {
    const refs = f.properties.references
    if (!Array.isArray(refs)) continue
    for (const r of refs) {
      if (!isObj(r)) continue
      for (const key of ['identifier', '@id']) {
        const id = str(r[key])
        if (id) superseded.add(id.split('/').pop() ?? id)
      }
    }
  }

  let supersededCount = 0
  const alerts: WeatherAlert[] = []
  for (const f of actual) {
    const p = f.properties
    const geocode = isObj(p.geocode) ? p.geocode : {}
    const ugc = Array.isArray(geocode.UGC) ? geocode.UGC.filter((u): u is string => typeof u === 'string') : []
    const matchedUgc = ugc.filter((u) => scope.has(u))
    if (matchedUgc.length === 0) continue
    const id = (str(p.id) as string).split('/').pop() as string
    if (superseded.has(id)) {
      supersededCount++
      continue
    }
    const ends = isoOrNull(p.ends)
    const expires = isoOrNull(p.expires)
    const endTime = ends ?? expires
    if (endTime !== null && Date.parse(endTime) <= now) continue
    if (p.messageType === 'Cancel') continue
    alerts.push({
      id,
      event: str(p.event) ?? 'Alert',
      severity: severity(p.severity),
      urgency: str(p.urgency) ?? 'Unknown',
      certainty: str(p.certainty) ?? 'Unknown',
      headline: str(p.headline) ?? str(p.event) ?? '',
      areaDesc: str(p.areaDesc) ?? '',
      matchedUgc,
      sent: isoOrNull(p.sent),
      onset: isoOrNull(p.onset) ?? isoOrNull(p.effective),
      expires,
      ends,
      url: id.startsWith('urn:oid:') ? `${NWS_BASE}/alerts/${id}` : null,
    })
  }
  alerts.sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || Date.parse(b.sent ?? '0') - Date.parse(a.sent ?? '0'),
  )
  return { regionId: region.id, alerts, statewideCount: actual.length, supersededCount, invalidCount }
}
