import type { DataState, FeedEnvelope } from '@shared/types.ts'
import { healthState, type FeedConfig, type FeedHealthState, type FeedId, type FeedRecord } from '@/services/feeds/health'

// Data state: what the user is looking at, derived from a feed envelope and the
// clock. One function decides it so every panel, badge and map label agrees.

/**
 * The time freshness is judged by. Observations, forecasts and imagery must
 * carry their own product time: a recent retrieval never makes an old product
 * look current. Only advisory lists (alerts, active storms), which are "as of"
 * the moment they are retrieved, fall back to the retrieval time.
 */
export function referenceTime(env: Pick<FeedEnvelope<unknown>, 'sourceTime' | 'retrievedAt' | 'kind'>): number | null {
  const raw = env.kind === 'advisory' ? (env.sourceTime ?? env.retrievedAt) : env.sourceTime
  const t = Date.parse(raw ?? '')
  return Number.isFinite(t) ? t : null
}

/**
 * - unavailable: no envelope (feed failed and nothing was held)
 * - synthetic / historical: demonstration data, never time-judged as current
 * - stale: older than the feed's freshness window (or no usable time at all)
 * - cached: an earlier copy kept because the latest attempt failed
 * - forecast: a current forecast product
 * - live: a current observation or advisory list
 */
export function dataState(env: FeedEnvelope<unknown> | null, freshForMs: number, now: number): DataState {
  if (!env) return 'unavailable'
  if (env.origin === 'synthetic') return 'synthetic'
  if (env.origin === 'historical') return 'historical'
  const t = referenceTime(env)
  if (t === null || now - t > freshForMs) return 'stale'
  if (env.servedFrom === 'stale-cache') return 'cached'
  return env.kind === 'forecast' ? 'forecast' : 'live'
}

export const DATA_STATE_LABEL: Record<DataState, string> = {
  live: 'Live',
  forecast: 'Forecast',
  cached: 'Cached',
  stale: 'Stale',
  unavailable: 'Unavailable',
  historical: 'Historical sample',
  synthetic: 'Synthetic demo',
}

export const DATA_STATE_DESCRIPTION: Record<DataState, string> = {
  live: 'Current data from the official source.',
  forecast: 'Current forecast from the official source. Not an observation.',
  cached: 'The latest update failed. Showing the last good copy with its original time.',
  stale: 'Older than this feed is expected to be. Treat with caution.',
  unavailable: 'No data could be retrieved. Nothing is substituted.',
  historical: 'A recorded past product shown for demonstration. Not current.',
  synthetic: 'Invented sample data for demonstration. Not real.',
}

// --- Application health -------------------------------------------------------

/**
 * Health ignoring a routine in-flight refresh: a feed that already has an
 * outcome keeps that outcome while it refreshes, so the header does not flicker.
 * A feed whose first attempt is still running counts as refreshing.
 */
function settledState(r: FeedRecord, cfg: FeedConfig, now: number): FeedHealthState {
  if (r.inFlight && r.lastSuccessAt === null && r.consecutiveFailures === 0) return 'refreshing'
  return healthState({ ...r, inFlight: false }, cfg, now, true)
}

export type AppHealthLevel = 'ok' | 'checking' | 'degraded' | 'down' | 'offline' | 'demo'

export interface AppHealth {
  level: AppHealthLevel
  label: string
  detail: string
}

/**
 * Summarise every scheduled feed into one header indicator. Never reports "ok"
 * unless every enabled feed's last attempt succeeded.
 */
export function appHealth(
  records: Record<FeedId, FeedRecord>,
  configs: Record<FeedId, FeedConfig>,
  now: number,
  online: boolean,
  demo: boolean,
): AppHealth {
  if (demo) return { level: 'demo', label: 'Demonstration mode', detail: 'Showing recorded past samples, not current conditions.' }
  if (!online) return { level: 'offline', label: 'Offline', detail: 'The browser reports no network connection. Feeds are paused.' }
  const states = (Object.keys(configs) as FeedId[])
    .map((id) => settledState(records[id], configs[id], now))
    .filter((s): s is Exclude<FeedHealthState, 'paused'> => s !== 'paused')
  const total = states.length
  if (total === 0) return { level: 'ok', label: 'No active feeds', detail: 'All feeds are paused.' }
  const problems = states.filter((s) => s === 'degraded' || s === 'stale' || s === 'unavailable').length
  const pending = states.filter((s) => s === 'refreshing').length
  if (problems === total) return { level: 'down', label: 'Feeds unavailable', detail: `${total} of ${total} feeds are failing or stale.` }
  if (problems > 0) return { level: 'degraded', label: `${problems} of ${total} feeds degraded`, detail: 'Some feeds are failing or stale. See Feed health.' }
  if (pending > 0) return { level: 'checking', label: 'Checking feeds', detail: `${pending} of ${total} feeds are refreshing.` }
  return { level: 'ok', label: 'All feeds responding', detail: `${total} of ${total} feeds updated successfully.` }
}
