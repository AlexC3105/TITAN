import { nwsForecastAdapter, nwsObservationAdapter } from '@/services/adapters/nwsWeather'
import { nwsAlertsAdapter } from '@/services/adapters/nwsAlerts'
import { nhcStormsAdapter, fetchStormGeometry } from '@/services/adapters/nhcStorms'
import { airportsAdapter, radarAdapter, waterLevelsAdapter } from '@/services/adapters/publicFeeds'
import { useAppStore } from '@/stores/useAppStore'
import { FEED_IDS, useFeedStore, type FeedPayloads } from '@/stores/useFeedStore'
import { useStormStore } from '@/stores/useStormStore'
import { useConeStore } from '@/stores/useConeStore'
import type { FeedEnvelope } from '@/types'
import type { FeedConfig, FeedId } from './health'
import { FeedScheduler, browserEnv, type FeedDefinition, type FeedRunResult, type SchedulerEnv } from './scheduler'

const MIN = 60_000
const HOUR = 60 * MIN

/**
 * Per-feed cadence and freshness. Intervals respect each source's own update
 * rate; nothing is polled faster than it changes.
 */
export const FEED_CONFIGS: Record<FeedId, FeedConfig> = {
  // Station observations are hourly METARs plus specials.
  observation: { id: 'observation', label: 'NWS observation', intervalMs: 10 * MIN, retryBaseMs: 1 * MIN, maxBackoffMs: 30 * MIN, freshForMs: 2 * HOUR },
  // Forecasters update the public forecast a few times a day.
  forecast: { id: 'forecast', label: 'NWS forecast', intervalMs: 30 * MIN, retryBaseMs: 2 * MIN, maxBackoffMs: 60 * MIN, freshForMs: 12 * HOUR },
  // Alerts can be issued at any time; NWS asks clients not to poll aggressively.
  alerts: { id: 'alerts', label: 'NWS alerts', intervalMs: 3 * MIN, retryBaseMs: 1 * MIN, maxBackoffMs: 30 * MIN, freshForMs: 15 * MIN },
  // NHC advisories change every 3 to 6 hours per system.
  storms: { id: 'storms', label: 'NHC tropical systems', intervalMs: 5 * MIN, retryBaseMs: 1 * MIN, maxBackoffMs: 30 * MIN, freshForMs: 30 * MIN },
  // METARs are issued hourly, with specials when conditions change.
  airports: { id: 'airports', label: 'Airport weather (AWC)', intervalMs: 10 * MIN, retryBaseMs: 1 * MIN, maxBackoffMs: 30 * MIN, freshForMs: 2 * HOUR },
  // CO-OPS publishes 6-minute water levels.
  waterLevels: { id: 'waterLevels', label: 'Water levels (CO-OPS)', intervalMs: 6 * MIN, retryBaseMs: 1 * MIN, maxBackoffMs: 30 * MIN, freshForMs: 30 * MIN },
  // The MRMS mosaic updates every few minutes; only while the radar layer is on.
  radar: { id: 'radar', label: 'Radar (MRMS)', intervalMs: 5 * MIN, retryBaseMs: 1 * MIN, maxBackoffMs: 30 * MIN, freshForMs: 30 * MIN },
}

type Fetcher<K extends FeedId> = (regionId: string) => Promise<FeedEnvelope<FeedPayloads[K]>>

const LIVE: { [K in FeedId]: Fetcher<K> } = {
  observation: (r) => nwsObservationAdapter.fetch(r),
  forecast: (r) => nwsForecastAdapter.fetch(r),
  alerts: (r) => nwsAlertsAdapter.fetch(r),
  storms: () => nhcStormsAdapter.fetch(),
  airports: (r) => airportsAdapter.fetch(r),
  waterLevels: (r) => waterLevelsAdapter.fetch(r),
  radar: () => radarAdapter.fetch(),
}

/** Feeds that only run while their map layer is visible. */
const LAYER_FOR_FEED: Partial<Record<FeedId, string>> = { storms: 'storms', radar: 'radar' }

function layerOn(id: string): boolean {
  return useAppStore.getState().layerVisibility[id] ?? true
}

async function fetchFeed<K extends FeedId>(id: K, regionId: string): Promise<FeedEnvelope<FeedPayloads[K]>> {
  if (useAppStore.getState().demoMode) {
    const { demoResult } = await import('@/demo/demoFeeds')
    return demoResult(id, regionId)
  }
  return LIVE[id](regionId)
}

function runFeed<K extends FeedId>(id: K): () => Promise<FeedRunResult> {
  return async () => {
    const { regionId, demoMode } = useAppStore.getState()
    const feeds = useFeedStore.getState()
    // A result is stored only if the mode and region it was requested for are still current.
    const superseded = () => useAppStore.getState().demoMode !== demoMode || useAppStore.getState().regionId !== regionId
    try {
      const env = await fetchFeed(id, regionId)
      if (superseded()) return { ok: false, error: 'Superseded by a mode or region change' }
      feeds.applySuccess(id, regionId, env)
      if (id === 'storms') {
        const storms = env.data as FeedPayloads['storms']
        await useStormStore.getState().syncWithStorms(storms)
        // Cones for every active storm feed the cone rule; at most a handful of storms are ever active.
        await useConeStore.getState().sync(storms.slice(0, 12), useStormStore.getState().loader)
      }
      return { ok: true }
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Feed unavailable'
      if (superseded()) return { ok: false, error: 'Superseded by a mode or region change' }
      feeds.applyFailure(id, regionId, error)
      return { ok: false, error }
    }
  }
}

export function feedDefinitions(): FeedDefinition[] {
  return FEED_IDS.map((id) => {
    const layer = LAYER_FOR_FEED[id]
    return { config: FEED_CONFIGS[id], run: runFeed(id), ...(layer ? { enabled: () => layerOn(layer) } : {}) }
  })
}

let active: FeedScheduler | null = null

async function applyMode(demo: boolean) {
  if (demo) {
    const { demoGeometry } = await import('@/demo/demoFeeds')
    useStormStore.getState().setLoader(demoGeometry)
  } else {
    useStormStore.getState().setLoader(fetchStormGeometry)
  }
}

/** Start the app's feed scheduler; returns a stop function. */
export function startFeeds(env: SchedulerEnv = browserEnv()): () => void {
  const scheduler = new FeedScheduler(feedDefinitions(), env, (records, online) =>
    useFeedStore.getState().setHealth(records, online),
  )
  active = scheduler
  const resetAll = () => {
    useConeStore.getState().clear()
    FEED_IDS.forEach((id) => {
      useFeedStore.getState().clear(id)
      void scheduler.reset(id)
    })
  }
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.demoMode !== prev.demoMode) {
      void applyMode(s.demoMode).then(resetAll)
      return
    }
    if (s.regionId !== prev.regionId) resetAll()
    if (s.layerVisibility !== prev.layerVisibility) scheduler.sync()
  })
  void applyMode(useAppStore.getState().demoMode)
  scheduler.start()
  return () => {
    unsubscribe()
    scheduler.stop()
    if (active === scheduler) active = null
  }
}

/** Manual refresh from the UI. */
export function refreshFeed(id: FeedId): Promise<void> {
  return active ? active.refreshNow(id) : Promise.resolve()
}
