// Data contracts shared by the local backend (server/) and the app (src/).
// Every feed result carries where it came from, what kind of product it is and
// separate timestamps, so the UI can always say what it is showing and how old
// it is.

export interface SourceInfo {
  id: string
  name: string
  /** Official landing or documentation page. */
  url: string
  attribution: string
}

/** What the upstream product is. Forecasts are never shown as observations. */
export type ProductKind = 'observation' | 'forecast' | 'advisory' | 'imagery'

/**
 * Where the data came from. Only 'upstream' is real-time public data;
 * 'historical' is a recorded real product, 'synthetic' is invented for
 * demonstration. The last two are used only in demonstration mode.
 */
export type DataOrigin = 'upstream' | 'historical' | 'synthetic'

/**
 * How the payload was served:
 * - network: fetched from the upstream for this request (or a short-lived cache entry within its TTL)
 * - stale-cache: the upstream failed, so the last good copy is returned with its original times
 * - fixture: demonstration fixture
 */
export type ServedFrom = 'network' | 'stale-cache' | 'fixture'

export interface FeedEnvelope<T> {
  source: SourceInfo
  kind: ProductKind
  origin: DataOrigin
  servedFrom: ServedFrom
  /** When TITAN last retrieved this payload from the upstream (ISO), or null for fixtures. */
  retrievedAt: string | null
  /** The product's own time: observation time, issue/update time (ISO), or null if unknown. */
  sourceTime: string | null
  data: T
  /** Set when the payload is a stale copy served because the upstream failed. */
  upstreamError?: string
  /** Free-form caveats to show with the data (e.g. "preliminary"). */
  notes?: string[]
  /**
   * Records in the upstream response that failed validation and were dropped.
   * A non-zero count means the payload is incomplete: it must never be read as
   * evidence that nothing is happening.
   */
  invalidRecords?: number
}

/** User-facing state of a feed's content, derived in the app from an envelope and the clock. */
export type DataState = 'live' | 'forecast' | 'cached' | 'stale' | 'unavailable' | 'historical' | 'synthetic'

// --- Domain payloads ---------------------------------------------------------

export interface WeatherObservation {
  stationId: string
  stationName: string
  /** ISO observation time. */
  observedAt: string
  description: string | null
  temperatureC: number | null
  dewpointC: number | null
  windDirectionDeg: number | null
  windSpeedKmh: number | null
  windGustKmh: number | null
  pressurePa: number | null
  visibilityM: number | null
  relativeHumidity: number | null
}

export interface ForecastPeriod {
  name: string
  startTime: string
  endTime: string
  isDaytime: boolean
  temperature: number | null
  temperatureUnit: 'F' | 'C'
  precipitationChance: number | null
  windSpeed: string | null
  windDirection: string | null
  shortForecast: string
}

export interface Forecast {
  office: string
  /** ISO time the forecaster last updated this forecast. */
  updatedAt: string | null
  periods: ForecastPeriod[]
}

export type AlertSeverity = 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown'

export interface WeatherAlert {
  id: string
  event: string
  severity: AlertSeverity
  urgency: string
  certainty: string
  headline: string
  areaDesc: string
  /** UGC codes of this alert that fall inside the region scope. */
  matchedUgc: string[]
  sent: string | null
  /** When the alert's conditions begin (NWS onset, else effective). Null if not given. */
  onset: string | null
  expires: string | null
  ends: string | null
  /** Link to the NWS record. */
  url: string | null
}

export interface AlertsPayload {
  regionId: string
  /** Alerts whose UGC codes intersect the region scope, most severe first. */
  alerts: WeatherAlert[]
  /** Active alerts in the whole state query, for context. */
  statewideCount: number
  /** Number of in-scope alerts dropped because a newer update superseded them. */
  supersededCount: number
  /** Actual alerts that could not be scoped or read (missing id or UGC codes). */
  invalidCount: number
}

export interface Storm {
  id: string
  name: string
  classification: string
  /** [lon, lat] */
  coord: [number, number]
  intensityKt: number | null
  pressureMb: number | null
  movementDirDeg: number | null
  movementSpeedMph: number | null
  lastUpdate: string | null
  advisoryNumber: string | null
}

/** Minimal GeoJSON shapes used for NHC forecast geometry. */
export type GeoGeometry =
  | { type: 'Point'; coordinates: number[] }
  | { type: 'LineString'; coordinates: number[][] }
  | { type: 'MultiLineString'; coordinates: number[][][] }
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] }

export interface GeoFeature {
  type: 'Feature'
  geometry: GeoGeometry
  properties: Record<string, unknown> | null
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection'
  features: GeoFeature[]
}

export interface StormGeometry {
  stormId: string
  advisoryNumber: string | null
  issuance: string | null
  track: GeoFeatureCollection | null
  cone: GeoFeatureCollection | null
  reason?: string
}

export type FlightCategory = 'VFR' | 'MVFR' | 'IFR' | 'LIFR'

export interface AirportObservation {
  icao: string
  name: string
  coord: [number, number]
  observedAt: string | null
  /** FAA flight category as published by aviationweather.gov, or null if not reported. */
  flightCategory: FlightCategory | null
  visibility: string | null
  windDirectionDeg: number | null
  windSpeedKt: number | null
  windGustKt: number | null
  ceilingFt: number | null
  rawMetar: string | null
  /** Raw TAF text when one is issued for this airport (a forecast). */
  rawTaf: string | null
  tafIssuedAt: string | null
}

export interface WaterLevelReading {
  stationId: string
  stationName: string
  coord: [number, number]
  /** ISO time of the latest 6-minute reading, or null if none. */
  observedAt: string | null
  /** Observed water level, feet above MLLW. */
  observedFt: number | null
  /** Astronomical tide prediction for the same time, feet above MLLW. */
  predictedFt: number | null
  /** observed minus predicted, feet (positive = higher than the tide alone). */
  anomalyFt: number | null
  /** CO-OPS quality flag: 'p' preliminary, 'v' verified. */
  quality: string | null
}

export interface RadarFrame {
  layer: string
  /** ISO time of the latest available radar mosaic. */
  frameTime: string | null
  /** WMS tile URL template with {bbox-epsg-3857}; fixed official host only. */
  tileTemplate: string
}
