import { useFeedStore, type HeldResult } from '@/stores/useFeedStore'
import { useAppStore } from '@/stores/useAppStore'
import { FEED_CONFIGS } from '@/services/feeds/runtime'
import { healthState, type FeedHealthState, type FeedId, type FeedRecord } from '@/services/feeds/health'
import { dataState } from '@/services/dataState'
import { useNow } from '@/hooks/useNow'
import type { DataState } from '@/types'

export interface FeedView<K extends FeedId> {
  /** Held result for the active region, or null. */
  result: HeldResult<K> | null
  state: DataState
  health: FeedHealthState
  record: FeedRecord
  /** True only before the first attempt has finished (and we are online). */
  pending: boolean
  online: boolean
  now: number
}

/** Everything a panel needs to render one feed honestly. */
export function useFeed<K extends FeedId>(id: K): FeedView<K> {
  const now = useNow()
  const regionId = useAppStore((s) => s.regionId)
  const held = useFeedStore((s) => s.results[id]) as HeldResult<K> | null
  const record = useFeedStore((s) => s.records[id])
  const online = useFeedStore((s) => s.online)
  const cfg = FEED_CONFIGS[id]
  const result = held && held.regionId === regionId ? held : null
  // Demonstration data never gets an operational health status such as Responding.
  const health: FeedHealthState = result && result.origin !== 'upstream' ? 'demo' : healthState(record, cfg, now, online)
  const pending = result === null && online && !record.disabled && record.consecutiveFailures === 0 && record.lastSuccessAt === null
  return { result, state: dataState(result, cfg.freshForMs, now), health, record, pending, online, now }
}
