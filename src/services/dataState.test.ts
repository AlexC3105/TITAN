import { describe, expect, it } from 'vitest'
import { appHealth, dataState } from './dataState'
import { emptyRecord, type FeedConfig, type FeedId, type FeedRecord } from './feeds/health'
import type { FeedEnvelope } from '@/types'
import { SOURCES } from '@shared/sources/catalog.ts'

const NOW = Date.parse('2026-11-28T03:00:00Z')
const HOUR = 3_600_000

function env(over: Partial<FeedEnvelope<number>> = {}): FeedEnvelope<number> {
  return {
    source: SOURCES.nwsObservation,
    kind: 'observation',
    origin: 'upstream',
    servedFrom: 'network',
    retrievedAt: new Date(NOW - 60_000).toISOString(),
    sourceTime: new Date(NOW - 10 * 60_000).toISOString(),
    data: 1,
    ...over,
  }
}

describe('dataState', () => {
  it('is unavailable without an envelope (nothing is substituted)', () => {
    expect(dataState(null, 2 * HOUR, NOW)).toBe('unavailable')
  })

  it('distinguishes a current observation from a current forecast', () => {
    expect(dataState(env(), 2 * HOUR, NOW)).toBe('live')
    expect(dataState(env({ kind: 'forecast' }), 12 * HOUR, NOW)).toBe('forecast')
  })

  it('judges freshness by the product time, not the retrieval time', () => {
    const old = env({ sourceTime: new Date(NOW - 3 * HOUR).toISOString(), retrievedAt: new Date(NOW).toISOString() })
    expect(dataState(old, 2 * HOUR, NOW)).toBe('stale')
  })

  it('marks a kept copy as cached while fresh and stale once old', () => {
    expect(dataState(env({ servedFrom: 'stale-cache' }), 2 * HOUR, NOW)).toBe('cached')
    expect(dataState(env({ servedFrom: 'stale-cache', sourceTime: new Date(NOW - 5 * HOUR).toISOString() }), 2 * HOUR, NOW)).toBe('stale')
  })

  it('never treats demonstration data as current, whatever its timestamps', () => {
    expect(dataState(env({ origin: 'historical', servedFrom: 'fixture', sourceTime: new Date(NOW).toISOString() }), 2 * HOUR, NOW)).toBe('historical')
    expect(dataState(env({ origin: 'synthetic', servedFrom: 'fixture', sourceTime: null, retrievedAt: null }), 2 * HOUR, NOW)).toBe('synthetic')
  })

  it('treats data without any usable time as stale', () => {
    expect(dataState(env({ sourceTime: null, retrievedAt: null }), 2 * HOUR, NOW)).toBe('stale')
  })
})

describe('appHealth (replaces the hard-coded "Systems nominal")', () => {
  const ids: FeedId[] = ['observation', 'forecast', 'alerts', 'storms']
  const configs = Object.fromEntries(
    ids.map((id) => [id, { id, label: id, intervalMs: 60_000, retryBaseMs: 1_000, maxBackoffMs: 60_000, freshForMs: HOUR } satisfies FeedConfig]),
  ) as Record<FeedId, FeedConfig>
  const ok = (id: FeedId): FeedRecord => ({ ...emptyRecord(id), lastAttemptAt: NOW - 1_000, lastSuccessAt: NOW - 1_000 })
  const failing = (id: FeedId): FeedRecord => ({ ...emptyRecord(id), lastAttemptAt: NOW - 1_000, consecutiveFailures: 2, lastError: 'HTTP 503' })
  const all = (f: (id: FeedId) => FeedRecord) => Object.fromEntries(ids.map((id) => [id, f(id)])) as Record<FeedId, FeedRecord>

  it('is ok only when every enabled feed succeeded', () => {
    expect(appHealth(all(ok), configs, NOW, true, false)).toMatchObject({ level: 'ok', label: 'All feeds responding' })
  })

  it('reports degraded with a count when some feeds fail', () => {
    const records = { ...all(ok), alerts: failing('alerts') }
    expect(appHealth(records, configs, NOW, true, false)).toMatchObject({ level: 'degraded', label: '1 of 4 feeds degraded' })
  })

  it('reports down when every feed fails', () => {
    expect(appHealth(all(failing), configs, NOW, true, false).level).toBe('down')
  })

  it('reports offline and demonstration mode explicitly', () => {
    expect(appHealth(all(ok), configs, NOW, false, false).level).toBe('offline')
    expect(appHealth(all(ok), configs, NOW, true, true).level).toBe('demo')
  })

  it('ignores paused feeds and does not flicker during a routine refresh', () => {
    const records = { ...all(ok), storms: { ...emptyRecord('storms'), disabled: true }, alerts: { ...ok('alerts'), inFlight: true } }
    expect(appHealth(records, configs, NOW, true, false)).toMatchObject({ level: 'ok', label: 'All feeds responding' })
  })

  it('shows checking while first attempts are still running', () => {
    const records = all((id) => ({ ...emptyRecord(id), inFlight: true, lastAttemptAt: NOW }))
    expect(appHealth(records, configs, NOW, true, false).level).toBe('checking')
  })
})
