import type { WeatherAlert } from './types.ts'

// Per-item freshness, used by the panels and the intelligence engine. A feed
// can be fresh overall while one airport or tide station in it is old; each
// item is judged by its own time.

const MIN = 60_000
const HOUR = 60 * MIN

/** Maximum age of each kind of item before it is treated as stale. */
export const ITEM_MAX_AGE_MS = {
  /** METARs are hourly; two missed reports means stale. */
  airportObservation: 2 * HOUR,
  /** CO-OPS publishes every 6 minutes. */
  waterLevel: 30 * MIN,
  /** NHC issues advisories every 6 hours (3 hours with intermediate advisories). */
  stormAdvisory: 8 * HOUR,
  /** NWS public forecasts are updated a few times a day. */
  forecast: 12 * HOUR,
  /** Station observations are hourly. */
  stationObservation: 2 * HOUR,
} as const

export type ItemFreshness = 'fresh' | 'stale' | 'missing'

/** Judge one item by its own ISO time. A missing or unparseable time is 'missing', never fresh. */
export function itemFreshness(iso: string | null | undefined, maxAgeMs: number, now: number): ItemFreshness {
  const t = Date.parse(iso ?? '')
  if (!Number.isFinite(t)) return 'missing'
  // A time in the future beyond a small clock skew is not trusted either.
  if (t - now > 10 * MIN) return 'missing'
  return now - t > maxAgeMs ? 'stale' : 'fresh'
}

export type AlertTiming = 'active' | 'pending' | 'expired' | 'invalid-timing'

/**
 * Timing of an alert at `now`, re-checked at display and evaluation time:
 * - invalid-timing: neither a valid end nor a valid expiry time. Never treated as active.
 * - expired: the end (or, without one, the expiry) time has passed.
 * - pending: issued, but its onset is still in the future.
 * - active: in effect now.
 */
export function alertTiming(alert: Pick<WeatherAlert, 'ends' | 'expires'> & { onset?: string | null }, now: number): AlertTiming {
  const end = Date.parse(alert.ends ?? alert.expires ?? '')
  if (!Number.isFinite(end)) return 'invalid-timing'
  if (end <= now) return 'expired'
  const onset = Date.parse(alert.onset ?? '')
  return Number.isFinite(onset) && onset > now ? 'pending' : 'active'
}

/** True only for an alert in effect now. Invalid or missing timing is never active. */
export function alertActive(alert: Pick<WeatherAlert, 'ends' | 'expires'> & { onset?: string | null }, now: number): boolean {
  return alertTiming(alert, now) === 'active'
}
