// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFeeds, FEED_CONFIGS } from './runtime'
import type { SchedulerEnv } from './scheduler'
import { healthState } from './health'
import { useAppStore } from '@/stores/useAppStore'
import { useFeedStore } from '@/stores/useFeedStore'
import { useStormStore } from '@/stores/useStormStore'
import { dataState } from '@/services/dataState'
import { recordedUpstreams, stubLocalApi } from '../../../test/localApi'

function makeEnv(online = true): SchedulerEnv {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    isVisible: () => true,
    isOnline: () => online,
    onVisibilityChange: () => () => {},
    onOnlineChange: () => () => {},
  }
}

function routes(fail: string[] = []) {
  return stubLocalApi(recordedUpstreams(fail)).upstreamFetch
}
const calls = (fetch: ReturnType<typeof routes>, part: string) => fetch.mock.calls.filter((c) => String(c[0]).includes(part)).length

let stop: (() => void) | undefined

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-28T03:00:00Z'))
  localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useFeedStore.setState(useFeedStore.getInitialState(), true)
  useStormStore.setState(useStormStore.getInitialState(), true)
})
afterEach(() => {
  stop?.()
  vi.useRealTimers()
})

describe('feed runtime', () => {
  it('fetches every feed at start and stores envelopes with their product kind', async () => {
    routes()
    stop = startFeeds(makeEnv())
    await vi.advanceTimersByTimeAsync(2_000)
    const { records, results } = useFeedStore.getState()
    for (const id of ['observation', 'forecast', 'alerts', 'storms', 'airports', 'waterLevels'] as const) {
      expect(records[id]).toMatchObject({ consecutiveFailures: 0, lastError: null })
      expect(records[id].lastSuccessAt).not.toBeNull()
    }
    expect(results.observation?.kind).toBe('observation')
    expect(results.forecast?.kind).toBe('forecast')
    expect(results.storms?.data).toHaveLength(2)
    expect(results.airports?.kind).toBe('observation')
    expect(records.radar.disabled).toBe(true) // radar layer is off by default
  })

  it('refreshes alerts on their own cadence', async () => {
    const fetch = routes()
    stop = startFeeds(makeEnv())
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.advanceTimersByTimeAsync(FEED_CONFIGS.alerts.intervalMs)
    expect(calls(fetch, '/alerts/active')).toBe(2)
    expect(calls(fetch, '/observations/latest')).toBe(1)
  })

  it('a failing source leaves that feed with no data and an unavailable state, while others stay live', async () => {
    routes(['alerts'])
    stop = startFeeds(makeEnv())
    await vi.advanceTimersByTimeAsync(2_000)
    const { records, results } = useFeedStore.getState()
    expect(results.alerts).toBeNull()
    expect(healthState(records.alerts, FEED_CONFIGS.alerts, Date.now())).toBe('unavailable')
    expect(records.alerts.lastError).toBe('The source returned an error')
    expect(dataState(results.observation, FEED_CONFIGS.observation.freshForMs, Date.now())).toBe('live')
  })

  it('does nothing while offline and reports offline instead of refreshing forever', async () => {
    const fetch = routes()
    stop = startFeeds(makeEnv(false))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch).not.toHaveBeenCalled()
    const { records, online } = useFeedStore.getState()
    expect(online).toBe(false)
    expect(healthState(records.alerts, FEED_CONFIGS.alerts, Date.now(), online)).toBe('offline')
  })

  it('stops polling storms when the layer is switched off', async () => {
    const fetch = routes()
    stop = startFeeds(makeEnv())
    await vi.advanceTimersByTimeAsync(2_000)
    useAppStore.getState().setLayer('storms', false)
    await vi.advanceTimersByTimeAsync(FEED_CONFIGS.storms.intervalMs * 3)
    expect(calls(fetch, 'CurrentStorms.json')).toBe(1)
    expect(useFeedStore.getState().records.storms.disabled).toBe(true)
  })

  it('demonstration mode replaces every feed with labelled historical samples and makes no network requests', async () => {
    const fetch = routes()
    stop = startFeeds(makeEnv())
    await vi.advanceTimersByTimeAsync(2_000)
    const before = fetch.mock.calls.length
    useAppStore.getState().setDemoMode(true)
    // The demonstration module is loaded on demand.
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(2_000)
    const { results } = useFeedStore.getState()
    for (const id of ['observation', 'forecast', 'alerts', 'storms', 'airports', 'waterLevels'] as const) {
      expect(results[id]).toMatchObject({ origin: 'historical', servedFrom: 'fixture', retrievedAt: null })
      expect(dataState(results[id], FEED_CONFIGS[id].freshForMs, Date.now())).toBe('historical')
    }
    // No demonstration item carries the current time.
    expect(results.observation?.sourceTime).toBe('2026-11-28T02:15:00.000Z')
    expect(fetch.mock.calls.length).toBe(before)

    useAppStore.getState().setDemoMode(false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(useFeedStore.getState().results.observation?.origin).toBe('upstream')
  })
})
