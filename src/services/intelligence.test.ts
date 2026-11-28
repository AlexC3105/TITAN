// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFeeds, FEED_CONFIGS } from './feeds/runtime'
import type { SchedulerEnv } from './feeds/scheduler'
import { currentInput, intelligenceReadApi } from './intelligence'
import { appHealth } from './dataState'
import { useAppStore } from '@/stores/useAppStore'
import { useFeedStore } from '@/stores/useFeedStore'
import { useStormStore } from '@/stores/useStormStore'
import { useConeStore } from '@/stores/useConeStore'
import { useScenarioStore } from '@/stores/useScenarioStore'
import { evaluate } from '@shared/intelligence/engine.ts'
import { recordedUpstreams, stubLocalApi } from '../../test/localApi'

const env: SchedulerEnv = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  isVisible: () => true,
  isOnline: () => true,
  onVisibilityChange: () => () => {},
  onOnlineChange: () => () => {},
}

let stop: (() => void) | undefined

async function boot(at: string, fail: string[] = []) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(at))
  stubLocalApi(recordedUpstreams(fail))
  stop = startFeeds(env)
  await vi.advanceTimersByTimeAsync(3_000)
  await vi.dynamicImportSettled()
}

beforeEach(() => {
  localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useFeedStore.setState(useFeedStore.getInitialState(), true)
  useStormStore.setState(useStormStore.getInitialState(), true)
  useConeStore.setState(useConeStore.getInitialState(), true)
  useScenarioStore.setState(useScenarioStore.getInitialState(), true)
})
afterEach(() => {
  stop?.()
  vi.useRealTimers()
})

describe('intelligence inputs from the live stores', () => {
  it('fetches the forecast cone of every active storm and reports a cone it could not get', async () => {
    // Recorded NHC list (2026-09-30): Hanna has a recorded archive, the other storm's archive is not recorded.
    await boot('2026-09-30T10:00:00Z')
    const cones = useConeStore.getState().cones
    expect(cones.al082026?.status).toBe('ok')
    expect(cones.ep172026?.status).toBe('unavailable')
    const weather = evaluate(currentInput(Date.now())).weather
    expect(weather.triggeredRules.map((r) => r.ruleId)).not.toContain('W-CONE') // Hanna's cone is far from Tampa
    expect(weather.completeness.missing.map((m) => m.input)).toContain('NHC forecast cone for Polo')
    expect(weather.level).toBe('unknown')
  })

  it('assesses recorded current data: quiet alerts, VFR airports, residuals as context', async () => {
    await boot('2026-11-28T03:00:00Z')
    const set = evaluate(currentInput(Date.now()))
    expect(set.mode).toBe('current')
    expect(set.coastal.level).toBe('low')
    expect(set.coastal.context.length).toBeGreaterThan(0)
    expect(set.aviation.children?.map((c) => c.level)).toEqual(['low', 'low', 'low', 'low'])
    expect(set.aviation.level).toBe('low')
  })

  it('a failing alerts source makes weather and coastal Unknown, never Low', async () => {
    await boot('2026-11-28T03:00:00Z', ['alerts'])
    const set = evaluate(currentInput(Date.now()))
    expect(set.weather.level).toBe('unknown')
    expect(set.coastal.level).toBe('unknown')
    expect(set.aviation.level).toBe('low')
  })

  it('demonstration mode gives Demonstration assessments, never Current', async () => {
    await boot('2026-11-28T03:00:00Z')
    useAppStore.getState().setDemoMode(true)
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(3_000)
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(3_000)
    const set = evaluate(currentInput(Date.now()))
    expect(set.mode).toBe('demonstration')
    for (const d of ['weather', 'coastal', 'aviation'] as const) expect(['demonstration']).toContain(set[d].mode)
  })
})

describe('scenario isolation in the app', () => {
  it('running and clearing a scenario leaves the feed store, header health and assessments unchanged', async () => {
    await boot('2026-11-28T03:00:00Z')
    const feedsBefore = JSON.stringify(useFeedStore.getState().results)
    const conesBefore = JSON.stringify(useConeStore.getState().cones)
    const { records, online } = useFeedStore.getState()
    const healthBefore = appHealth(records, FEED_CONFIGS, Date.now(), online, false)
    const assessedBefore = evaluate(currentInput(Date.now()))

    const s = useScenarioStore.getState()
    s.add({ kind: 'alert', event: 'Hurricane Warning', ugc: 'FLZ151' })
    s.add({ kind: 'source-unavailable', source: 'airports' })
    s.run(currentInput(Date.now()))
    const result = useScenarioStore.getState().result!
    expect(result.hypothetical.weather.level).toBe('high')
    expect(result.hypothetical.weather.mode).toBe('hypothetical')

    expect(JSON.stringify(useFeedStore.getState().results)).toBe(feedsBefore)
    expect(JSON.stringify(useConeStore.getState().cones)).toBe(conesBefore)
    expect(appHealth(useFeedStore.getState().records, FEED_CONFIGS, Date.now(), online, false)).toEqual(healthBefore)
    expect(evaluate(currentInput(Date.now()))).toEqual(assessedBefore)
    expect(intelligenceReadApi().getAssessment('weather').level).toBe(assessedBefore.weather.level)

    useScenarioStore.getState().reset()
    expect(useScenarioStore.getState()).toMatchObject({ assumptions: [], result: null })
  })

  it('invalid assumptions are refused with errors and no result', async () => {
    await boot('2026-11-28T03:00:00Z')
    useScenarioStore.setState({ assumptions: [{ kind: 'alert', event: 'Zombie Warning', ugc: 'FLZ151' }] })
    useScenarioStore.getState().run(currentInput(Date.now()))
    expect(useScenarioStore.getState().result).toBeNull()
    expect(useScenarioStore.getState().errors.join(' ')).toMatch(/unknown or unassessed/)
  })
})
