import type { FeedEnvelope, StormGeometry } from '@/types'
import type { FeedPayloads } from '@/stores/useFeedStore'
import type { FeedId } from '@/services/feeds/health'
import { SOURCES } from '@shared/sources/catalog.ts'
import { normalizeAlerts, normalizeForecast, normalizeObservation } from '@shared/sources/nws.ts'
import { getRegion } from '@shared/regions.ts'
import storms from './fixtures/nhc-storms-2026-09-30.json'
import geometry from './fixtures/nhc-geometry-al082026-adv008.json'
import observation from './fixtures/nws-observation-ktpa.json'
import forecast from './fixtures/nws-forecast-tbw.json'
import alerts from './fixtures/nws-alerts-fl-statewide.json'
import airports from './fixtures/awc-airports.json'
import waterLevels from './fixtures/coops-water-levels.json'

// Demonstration mode: recorded real products, labelled 'historical', keep their
// original timestamps. Nothing here is ever given the current time, and nothing
// is shown outside demonstration mode (this module is loaded on demand).

const NOTE = 'Recorded sample shown in demonstration mode. Not current conditions.'

function historical<T>(source: FeedEnvelope<T>['source'], kind: FeedEnvelope<T>['kind'], sourceTime: string | null, data: T): FeedEnvelope<T> {
  return { source, kind, origin: 'historical', servedFrom: 'fixture', retrievedAt: null, sourceTime, data, notes: [NOTE] }
}

export function demoResult<K extends FeedId>(id: K, regionId: string): FeedEnvelope<FeedPayloads[K]> {
  const region = getRegion(regionId)
  switch (id) {
    case 'observation': {
      const data = normalizeObservation(observation)!
      return historical(SOURCES.nwsObservation, 'observation', data.observedAt, data) as FeedEnvelope<FeedPayloads[K]>
    }
    case 'forecast': {
      const data = normalizeForecast(forecast, region.forecastGrid.office)!
      return historical(SOURCES.nwsForecast, 'forecast', data.updatedAt, data) as FeedEnvelope<FeedPayloads[K]>
    }
    case 'alerts': {
      // Evaluated at the recording time so the recorded list is shown as it was.
      const recordedAt = '2026-11-28T02:50:00Z'
      const data = normalizeAlerts(alerts, region, Date.parse(recordedAt))!
      return historical(SOURCES.nwsAlerts, 'advisory', recordedAt, data) as FeedEnvelope<FeedPayloads[K]>
    }
    case 'storms':
      return historical(SOURCES.nhc, 'advisory', '2026-09-30T09:00:00.000Z', storms as FeedPayloads['storms']) as FeedEnvelope<FeedPayloads[K]>
    case 'airports':
      return historical(SOURCES.awc, 'observation', airports.sourceTime, airports.data as FeedPayloads['airports']) as FeedEnvelope<FeedPayloads[K]>
    case 'waterLevels':
      return historical(SOURCES.coops, 'observation', waterLevels.sourceTime, waterLevels.data as FeedPayloads['waterLevels']) as FeedEnvelope<FeedPayloads[K]>
    default:
      // Radar imagery cannot be shown as a recorded sample, so it is unavailable in demonstration mode.
      throw new Error('Not available in demonstration mode')
  }
}

export async function demoGeometry(stormId: string): Promise<StormGeometry | null> {
  return stormId === geometry.stormId ? (geometry as unknown as StormGeometry) : null
}
