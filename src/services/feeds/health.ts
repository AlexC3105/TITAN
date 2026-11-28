// Feed health: how a feed is *operating* (are requests succeeding, is it
// paused, are we offline). Kept separate from the data state of what is on
// screen (live, forecast, stale, ...; see services/dataState.ts).

export type FeedId = 'observation' | 'forecast' | 'alerts' | 'storms' | 'airports' | 'waterLevels' | 'radar'

export type FeedHealthState = 'healthy' | 'refreshing' | 'degraded' | 'stale' | 'unavailable' | 'paused' | 'offline' | 'demo'

export interface FeedConfig {
  id: FeedId
  label: string
  /** Normal refresh interval after a successful result. */
  intervalMs: number
  /** First retry delay after a failure; doubles per consecutive failure. */
  retryBaseMs: number
  /** Upper bound for any retry delay. */
  maxBackoffMs: number
  /** Data whose source time is older than this is shown as stale. */
  freshForMs: number
}

/** A feed is operationally stale when its last success is older than this many intervals. */
export const STALE_AFTER_INTERVALS = 3

export interface FeedRecord {
  id: FeedId
  inFlight: boolean
  lastAttemptAt: number | null
  /** Last attempt that returned usable data. */
  lastSuccessAt: number | null
  latencyMs: number | null
  consecutiveFailures: number
  nextRefreshAt: number | null
  lastError: string | null
  /** Paused because the feed is disabled (e.g. its map layer is off). */
  disabled: boolean
}

export function emptyRecord(id: FeedId): FeedRecord {
  return {
    id,
    inFlight: false,
    lastAttemptAt: null,
    lastSuccessAt: null,
    latencyMs: null,
    consecutiveFailures: 0,
    nextRefreshAt: null,
    lastError: null,
    disabled: false,
  }
}

/**
 * Delay before retrying after `failures` consecutive failures:
 * retryBase x 2^(failures-1), capped at maxBackoff. Deterministic (no jitter);
 * simultaneous resumes are staggered by the scheduler instead.
 */
export function backoffDelay(failures: number, cfg: Pick<FeedConfig, 'retryBaseMs' | 'maxBackoffMs'>): number {
  if (failures <= 0) return 0
  return Math.min(cfg.maxBackoffMs, cfg.retryBaseMs * 2 ** Math.min(failures - 1, 30))
}

export function staleAfterMs(cfg: Pick<FeedConfig, 'intervalMs'>): number {
  return cfg.intervalMs * STALE_AFTER_INTERVALS
}

/**
 * - paused:      feed disabled (layer off)
 * - offline:     the browser reports no network; nothing is attempted
 * - refreshing:  a request is in flight, or the first attempt is pending
 * - unavailable: no attempt has ever succeeded
 * - stale:       the last success is older than STALE_AFTER_INTERVALS x interval
 * - degraded:    the last attempt failed but earlier data is still within that window
 * - healthy:     the last attempt succeeded
 */
export function healthState(r: FeedRecord, cfg: FeedConfig, now: number, online = true): FeedHealthState {
  if (r.disabled) return 'paused'
  if (!online) return 'offline'
  if (r.inFlight) return 'refreshing'
  if (r.lastAttemptAt === null) return 'refreshing'
  if (r.lastSuccessAt === null) return 'unavailable'
  if (now - r.lastSuccessAt > staleAfterMs(cfg)) return 'stale'
  return r.consecutiveFailures > 0 ? 'degraded' : 'healthy'
}

export const HEALTH_LABEL: Record<FeedHealthState, string> = {
  healthy: 'Responding',
  refreshing: 'Refreshing',
  degraded: 'Degraded',
  stale: 'Stale',
  unavailable: 'Unavailable',
  paused: 'Paused',
  offline: 'Offline',
  demo: 'Demo sample',
}

/** Compact relative time: "just now", "45 s ago", "12 min ago", "3 h ago", "2 d ago". */
export function ago(ts: number | null, now: number): string {
  if (ts === null || !Number.isFinite(ts)) return 'never'
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 5) return 'just now'
  if (s < 60) return `${s} s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}
