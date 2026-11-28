import type { AirportObservation, FeedEnvelope, RadarFrame, WaterLevelReading } from '@/types'
import { fetchEnvelope, isArray, isObject } from '@/services/http'

// Airport weather (AWC METAR/TAF), coastal water levels (NOAA CO-OPS) and the
// latest radar frame (NOAA MRMS), all via TITAN's local API.

const isAirports = (d: unknown): d is AirportObservation[] => isArray(d) && d.every((a) => isObject(a) && typeof a.icao === 'string')
const isWaterLevels = (d: unknown): d is WaterLevelReading[] => isArray(d) && d.every((w) => isObject(w) && typeof w.stationId === 'string')
const RADAR_HOST = 'https://opengeo.ncep.noaa.gov/'
const isRadar = (d: unknown): d is RadarFrame => isObject(d) && typeof d.tileTemplate === 'string' && d.tileTemplate.startsWith(RADAR_HOST)

export const airportsAdapter = {
  id: 'airports',
  fetch: (regionId: string): Promise<FeedEnvelope<AirportObservation[]>> =>
    fetchEnvelope(`/api/v1/regions/${encodeURIComponent(regionId)}/airports`, isAirports),
}

export const waterLevelsAdapter = {
  id: 'water-levels',
  fetch: (regionId: string): Promise<FeedEnvelope<WaterLevelReading[]>> =>
    fetchEnvelope(`/api/v1/regions/${encodeURIComponent(regionId)}/water-levels`, isWaterLevels),
}

export const radarAdapter = {
  id: 'radar',
  fetch: (): Promise<FeedEnvelope<RadarFrame>> => fetchEnvelope('/api/v1/radar', isRadar),
}
