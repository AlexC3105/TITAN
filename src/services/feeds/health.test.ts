import { describe, expect, it } from 'vitest'
import { ago, backoffDelay, emptyRecord, healthState, staleAfterMs, type FeedConfig, type FeedRecord } from './health'

const cfg: FeedConfig = { id: 'alerts', label: 'NWS alerts', intervalMs: 180_000, retryBaseMs: 60_000, maxBackoffMs: 1_800_000, freshForMs: 900_000 }
const NOW = 10_000_000
const rec = (over: Partial<FeedRecord>): FeedRecord => ({ ...emptyRecord('alerts'), lastAttemptAt: NOW - 1000, ...over })

describe('backoffDelay', () => {
  it('doubles from the retry base and caps at the maximum', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 99].map((f) => backoffDelay(f, cfg))).toEqual([
      0, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000,
    ])
  })
})

describe('healthState', () => {
  it('is healthy when the last attempt succeeded', () => {
    expect(healthState(rec({ lastSuccessAt: NOW - 1000 }), cfg, NOW)).toBe('healthy')
  })

  it('is unavailable, never healthy, when no attempt has ever succeeded', () => {
    expect(healthState(rec({ consecutiveFailures: 1, lastError: 'HTTP 503' }), cfg, NOW)).toBe('unavailable')
  })

  it('is degraded when the last attempt failed but the previous success is recent', () => {
    expect(healthState(rec({ lastSuccessAt: NOW - 60_000, consecutiveFailures: 1 }), cfg, NOW)).toBe('degraded')
  })

  it(`is stale once the last success is older than 3 intervals (${staleAfterMs(cfg) / 60_000} min here)`, () => {
    expect(healthState(rec({ lastSuccessAt: NOW - staleAfterMs(cfg), consecutiveFailures: 3 }), cfg, NOW)).toBe('degraded')
    expect(healthState(rec({ lastSuccessAt: NOW - staleAfterMs(cfg) - 1, consecutiveFailures: 3 }), cfg, NOW)).toBe('stale')
  })

  it('is refreshing before the first result or while a request is in flight, and paused when disabled', () => {
    expect(healthState(emptyRecord('alerts'), cfg, NOW)).toBe('refreshing')
    expect(healthState(rec({ inFlight: true, lastSuccessAt: NOW }), cfg, NOW)).toBe('refreshing')
    expect(healthState({ ...emptyRecord('alerts'), disabled: true }, cfg, NOW)).toBe('paused')
  })

  it('is offline, not refreshing, when the browser is offline before any attempt', () => {
    expect(healthState(emptyRecord('alerts'), cfg, NOW, false)).toBe('offline')
    expect(healthState(rec({ lastSuccessAt: NOW - 1000 }), cfg, NOW, false)).toBe('offline')
  })
})

describe('ago', () => {
  it('formats relative times and says never for a missing time', () => {
    expect(ago(null, NOW)).toBe('never')
    expect(ago(NOW - 2_000, NOW)).toBe('just now')
    expect(ago(NOW - 45_000, NOW)).toBe('45 s ago')
    expect(ago(NOW - 12 * 60_000, NOW)).toBe('12 min ago')
    expect(ago(NOW - 3 * 3_600_000, NOW)).toBe('3 h ago')
    expect(ago(NOW - 72 * 3_600_000, NOW)).toBe('3 d ago')
  })
})
