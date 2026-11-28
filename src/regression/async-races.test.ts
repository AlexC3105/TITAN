// @vitest-environment jsdom
//
// Asynchronous completion races across live and
// demonstration mode changes, advisory updates and store resets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConeStore } from '@/stores/useConeStore'
import { useStormStore } from '@/stores/useStormStore'
import { useFeedStore } from '@/stores/useFeedStore'
import { useAppStore } from '@/stores/useAppStore'
import { startFeeds } from '@/services/feeds/runtime'
import type { SchedulerEnv } from '@/services/feeds/scheduler'
import type { Storm, StormGeometry } from '@/types'
import { stubLocalApi, recordedUpstreams } from '../../test/localApi'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const storm = (id: string, advisoryNumber = '1'): Storm => ({ id, name: id, classification: 'TS', coord: [-80, 25], intensityKt: 40, pressureMb: 1000, movementDirDeg: 0, movementSpeedMph: 5, lastUpdate: new Date().toISOString(), advisoryNumber })
const geo = (id: string, adv: string): StormGeometry => ({ stormId: id, advisoryNumber: adv, issuance: null, track: null, cone: { type: 'FeatureCollection', features: [] } })

beforeEach(() => {
  useConeStore.setState(useConeStore.getInitialState(), true)
  useStormStore.setState(useStormStore.getInitialState(), true)
  useFeedStore.setState(useFeedStore.getInitialState(), true)
  useAppStore.setState(useAppStore.getInitialState(), true)
})
afterEach(() => vi.useRealTimers())

describe('cone store races', () => {
  it('a cone sync that finishes after a reset (mode change) does not write stale cones back', async () => {
    const d = deferred<StormGeometry | null>()
    const sync = useConeStore.getState().sync([storm('al012026')], () => d.promise)
    useConeStore.getState().clear() // e.g. switching to demonstration mode
    d.resolve(geo('al012026', '1'))
    await sync
    expect(useConeStore.getState().cones).toEqual({})
  })

  it('an older sync finishing after a newer one does not overwrite newer advisory cones', async () => {
    const old = deferred<StormGeometry | null>()
    const first = useConeStore.getState().sync([storm('al012026', '1')], () => old.promise)
    await useConeStore.getState().sync([storm('al012026', '2')], async () => geo('al012026', '2'))
    old.resolve(geo('al012026', '1'))
    await first
    expect(useConeStore.getState().cones.al012026?.advisoryNumber).toBe('2')
  })
})

describe('storm selection races', () => {
  it('geometry from the previous loader (live) is not applied after switching to demonstration', async () => {
    const live = deferred<StormGeometry | null>()
    useStormStore.getState().setLoader(() => live.promise)
    const p = useStormStore.getState().select('al012026')
    useStormStore.getState().setLoader(async () => geo('al012026', 'demo'))
    const q = useStormStore.getState().select('al012026')
    await q
    live.resolve(geo('al012026', 'live'))
    await p
    expect(useStormStore.getState().geometry?.advisoryNumber).toBe('demo')
  })
})

describe('feed results across a mode change', () => {
  it('a live response that arrives after switching to demonstration mode is not stored', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-28T03:00:00Z'))
    const gate = deferred<void>()
    const base = recordedUpstreams()
    stubLocalApi(async (url) => {
      if (url.includes('/observations/latest')) await gate.promise
      return base(url)
    })
    const env: SchedulerEnv = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), isVisible: () => true, isOnline: () => true, onVisibilityChange: () => () => {}, onOnlineChange: () => () => {} }
    const stop = startFeeds(env)
    await vi.advanceTimersByTimeAsync(1_000) // observation request is now in flight
    let mixedSeen = false
    const unsub = useFeedStore.subscribe((st) => {
      const o = new Set(Object.values(st.results).filter(Boolean).map((r) => r!.origin))
      if (o.has('upstream') && o.has('historical')) mixedSeen = true
    })
    useAppStore.getState().setDemoMode(true)
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.dynamicImportSettled()
    gate.resolve() // the old live response completes after the switch
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(2_000)
    const origins = Object.values(useFeedStore.getState().results).filter(Boolean).map((r) => r!.origin)
    unsub()
    stop()
    expect(mixedSeen).toBe(false)
    expect(origins.length).toBeGreaterThan(0)
    expect(origins.every((o) => o === 'historical')).toBe(true)
  })
})
