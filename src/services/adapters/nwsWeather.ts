import type { FeedEnvelope, Forecast, WeatherObservation } from '@/types'
import { fetchEnvelope, isArray, isObject } from '@/services/http'

// NWS station observation (current conditions) and public forecast, served by
// TITAN's local API as two separate products so a forecast is never presented
// as an observation. Any failure rejects: there is no substitute data.

const isObservation = (d: unknown): d is WeatherObservation => isObject(d) && typeof d.observedAt === 'string'
const isForecast = (d: unknown): d is Forecast => isObject(d) && isArray(d.periods)

export const nwsObservationAdapter = {
  id: 'observation',
  fetch: (regionId: string): Promise<FeedEnvelope<WeatherObservation>> =>
    fetchEnvelope(`/api/v1/regions/${encodeURIComponent(regionId)}/observation`, isObservation),
}

export const nwsForecastAdapter = {
  id: 'forecast',
  fetch: (regionId: string): Promise<FeedEnvelope<Forecast>> =>
    fetchEnvelope(`/api/v1/regions/${encodeURIComponent(regionId)}/forecast`, isForecast),
}
