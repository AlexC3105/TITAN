// Test-only builders for intelligence engine inputs. Values are realistic but
// constructed: each test states exactly which facts it depends on.
import { TAMPA_BAY } from '../shared/regions.ts'
import { SOURCES } from '../shared/sources/catalog.ts'
import type { AirportObservation, AlertsPayload, FeedEnvelope, SourceInfo, FlightCategory, GeoFeatureCollection, Storm, WaterLevelReading, WeatherAlert } from '../shared/types.ts'
import type { ConeInput, EvaluationInput } from '../shared/intelligence/types.ts'

export const NOW = Date.parse('2026-11-28T15:00:00Z')
export const MIN = 60_000
export const HOUR = 60 * MIN
export const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

export function envelope<T>(data: T, over: Partial<FeedEnvelope<T>> = {}, kind: FeedEnvelope<T>['kind'] = 'advisory', source: SourceInfo = SOURCES.nwsAlerts): FeedEnvelope<T> {
  return { source, kind, origin: 'upstream', servedFrom: 'network', retrievedAt: at(-1 * MIN), sourceTime: at(-1 * MIN), data, ...over }
}

let seq = 0
export function alert(event: string, ugc: string[] = ['FLZ151'], over: Partial<WeatherAlert> = {}): WeatherAlert {
  seq++
  return {
    id: `urn:oid:test.${seq}`,
    event,
    severity: 'Severe',
    urgency: 'Immediate',
    certainty: 'Observed',
    headline: `${event} test`,
    areaDesc: 'Test area',
    matchedUgc: ugc,
    sent: at(-30 * MIN),
    onset: at(-30 * MIN),
    expires: at(2 * HOUR),
    ends: at(2 * HOUR),
    url: null,
    ...over,
  }
}

export function alerts(list: WeatherAlert[], over: Partial<FeedEnvelope<AlertsPayload>> = {}, invalidCount = 0): FeedEnvelope<AlertsPayload> {
  return envelope<AlertsPayload>({ regionId: 'tampa-bay', alerts: list, statewideCount: list.length, supersededCount: 0, invalidCount }, { ...(invalidCount ? { invalidRecords: invalidCount } : {}), ...over })
}

export function airport(icao: string, category: FlightCategory | null, observedAgoMs = 20 * MIN): AirportObservation {
  const cfg = TAMPA_BAY.airports.find((a) => a.icao === icao)!
  return {
    icao,
    name: cfg.name,
    coord: [cfg.coord[0], cfg.coord[1]],
    observedAt: at(-observedAgoMs),
    flightCategory: category,
    visibility: '10+ SM',
    windDirectionDeg: 90,
    windSpeedKt: 5,
    windGustKt: null,
    ceilingFt: null,
    rawMetar: `METAR ${icao} test`,
    rawTaf: null,
    tafIssuedAt: null,
  }
}

export function airports(cats: Partial<Record<string, FlightCategory | null>> = {}, over: Partial<FeedEnvelope<AirportObservation[]>> = {}): FeedEnvelope<AirportObservation[]> {
  const data = TAMPA_BAY.airports.map((a) => airport(a.icao, a.icao in cats ? (cats[a.icao] ?? null) : 'VFR'))
  return envelope(data, { kind: 'observation', source: SOURCES.awc, sourceTime: at(-20 * MIN), ...over })
}

export function water(observedAgoMs = 6 * MIN, anomaly = 0.4): FeedEnvelope<WaterLevelReading[]> {
  const data = TAMPA_BAY.waterStations.map((s) => ({
    stationId: s.id,
    stationName: s.name,
    coord: [s.coord[0], s.coord[1]] as [number, number],
    observedAt: at(-observedAgoMs),
    observedFt: 2 + anomaly,
    predictedFt: 2,
    anomalyFt: anomaly,
    quality: 'p',
  }))
  return envelope(data, { kind: 'observation', source: SOURCES.coops, sourceTime: at(-observedAgoMs) })
}

export function storm(id = 'al092026', over: Partial<Storm> = {}): Storm {
  return {
    id,
    name: 'Testcane',
    classification: 'HU',
    coord: [-85, 24],
    intensityKt: 80,
    pressureMb: 975,
    movementDirDeg: 30,
    movementSpeedMph: 10,
    lastUpdate: at(-2 * HOUR),
    advisoryNumber: '12',
    ...over,
  }
}

/** A square polygon around [lon, lat] with half-size d degrees. */
export function square(lon: number, lat: number, d: number): GeoFeatureCollection {
  const ring = [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]
  return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { kind: 'cone' } }] }
}

export function cone(geometry: GeoFeatureCollection | null, status: ConeInput['status'] = 'ok', advisory = '12'): ConeInput {
  return { status, geometry: geometry ? { stormId: 'x', advisoryNumber: advisory, issuance: null, track: null, cone: geometry } : null }
}

/** A complete, current, quiet input: every domain should be Low. */
export function quietInput(over: Partial<EvaluationInput> = {}): EvaluationInput {
  return {
    region: TAMPA_BAY,
    now: NOW,
    alerts: alerts([]),
    storms: envelope<Storm[]>([], {}, 'advisory', SOURCES.nhc),
    cones: {},
    airports: airports(),
    waterLevels: water(),
    ...over,
  }
}
