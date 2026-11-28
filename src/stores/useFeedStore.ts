import { create } from 'zustand'
import type { AirportObservation, AlertsPayload, FeedEnvelope, Forecast, RadarFrame, Storm, WaterLevelReading, WeatherObservation } from '@/types'
import { emptyRecord, type FeedId, type FeedRecord } from '@/services/feeds/health'

// Latest result and operational health for every scheduled feed.
//
// Retention rule: a failed refresh never invents data. If a good result for the
// same region is already held it stays visible, marked as a cached copy with
// its original timestamps (so it ages into "stale"); otherwise the feed has no
// data and the UI says it is unavailable.

export interface FeedPayloads {
  observation: WeatherObservation
  forecast: Forecast
  alerts: AlertsPayload
  storms: Storm[]
  airports: AirportObservation[]
  waterLevels: WaterLevelReading[]
  radar: RadarFrame
}

export type HeldResult<K extends FeedId> = FeedEnvelope<FeedPayloads[K]> & { regionId: string }

type Results = { [K in FeedId]: HeldResult<K> | null }

interface FeedState {
  records: Record<FeedId, FeedRecord>
  online: boolean
  results: Results
  setHealth: (records: FeedRecord[], online: boolean) => void
  applySuccess: <K extends FeedId>(id: K, regionId: string, env: FeedEnvelope<FeedPayloads[K]>) => void
  applyFailure: (id: FeedId, regionId: string, error: string) => void
  clear: (id: FeedId) => void
}

export const FEED_IDS: FeedId[] = ['observation', 'forecast', 'alerts', 'storms', 'airports', 'waterLevels', 'radar']

const emptyResults = (): Results => ({ observation: null, forecast: null, alerts: null, storms: null, airports: null, waterLevels: null, radar: null })

export const useFeedStore = create<FeedState>()((set, get) => ({
  records: Object.fromEntries(FEED_IDS.map((id) => [id, emptyRecord(id)])) as Record<FeedId, FeedRecord>,
  online: true,
  results: emptyResults(),

  setHealth: (records, online) =>
    set({ records: { ...get().records, ...Object.fromEntries(records.map((r) => [r.id, r])) }, online }),

  applySuccess: (id, regionId, env) => set({ results: { ...get().results, [id]: { ...env, regionId } } }),

  applyFailure: (id, regionId, error) => {
    const held = get().results[id]
    const keep = held !== null && held.regionId === regionId && held.origin === 'upstream'
    set({
      results: {
        ...get().results,
        [id]: keep ? { ...held, servedFrom: 'stale-cache', upstreamError: error } : null,
      },
    })
  },

  clear: (id) => set({ results: { ...get().results, [id]: null } }),
}))
