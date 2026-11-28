// Supported regions. Everything TITAN fetches is derived from this server-owned
// configuration: clients only ever send a region id, never coordinates, station
// ids or URLs. Adding a region means adding one entry here (and its fixtures);
// nationwide coverage is intentionally out of scope.

/** [west, south, east, north] in degrees. */
export type BBox = readonly [number, number, number, number]

export interface AirportConfig {
  icao: string
  name: string
  /** [lon, lat] */
  coord: readonly [number, number]
}

export interface WaterStationConfig {
  id: string
  name: string
  /** [lon, lat] */
  coord: readonly [number, number]
}

export interface RegionConfig {
  id: string
  name: string
  /** Counties that define the alert scope (plain-language description). */
  counties: readonly string[]
  /** [lon, lat] used for the map view and the NWS gridpoint lookup. */
  center: readonly [number, number]
  bounds: BBox
  /**
   * NWS UGC codes that define the alert scope: county codes (FLCxxx) and
   * public forecast zones (FLZxxx) covering the counties above. Alerts are
   * kept only when one of their UGC codes is in this list.
   */
  alertUgc: readonly string[]
  /** NWS observation station for current conditions. */
  observationStation: string
  /** NWS gridpoint (office/x,y) for the public forecast. */
  forecastGrid: { office: string; x: number; y: number }
  airports: readonly AirportConfig[]
  waterStations: readonly WaterStationConfig[]
}

export const TAMPA_BAY: RegionConfig = {
  id: 'tampa-bay',
  name: 'Tampa Bay, FL',
  counties: ['Hillsborough', 'Pinellas', 'Pasco', 'Manatee'],
  center: [-82.55, 27.85],
  bounds: [-82.9, 27.2, -82.05, 28.48],
  alertUgc: [
    'FLC057', 'FLC081', 'FLC101', 'FLC103',
    'FLZ050', 'FLZ149', 'FLZ151', 'FLZ155', 'FLZ249', 'FLZ251', 'FLZ255',
  ],
  observationStation: 'KTPA',
  forecastGrid: { office: 'TBW', x: 71, y: 98 },
  airports: [
    { icao: 'KTPA', name: 'Tampa International', coord: [-82.5332, 27.9755] },
    { icao: 'KPIE', name: 'St. Pete-Clearwater International', coord: [-82.6874, 27.9102] },
    { icao: 'KSPG', name: 'Albert Whitted (St. Petersburg)', coord: [-82.6274, 27.7651] },
    { icao: 'KTPF', name: 'Peter O. Knight (Tampa)', coord: [-82.4487, 27.9155] },
  ],
  waterStations: [
    { id: '8726520', name: 'St. Petersburg', coord: [-82.6269, 27.7606] },
    { id: '8726724', name: 'Clearwater Beach', coord: [-82.8317, 27.9783] },
    { id: '8726607', name: 'Old Port Tampa', coord: [-82.5528, 27.8578] },
    { id: '8726384', name: 'Port Manatee', coord: [-82.5621, 27.6387] },
  ],
}

export const REGIONS: readonly RegionConfig[] = [TAMPA_BAY]

export const DEFAULT_REGION_ID = TAMPA_BAY.id

/** Exact lookup; undefined for unknown ids (callers decide how to fail). */
export function findRegion(id: string): RegionConfig | undefined {
  return REGIONS.find((r) => r.id === id)
}

/** Lookup that falls back to the default region (UI only). */
export function getRegion(id: string): RegionConfig {
  return findRegion(id) ?? TAMPA_BAY
}
