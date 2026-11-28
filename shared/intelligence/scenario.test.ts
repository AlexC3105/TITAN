import { describe, expect, it } from 'vitest'
import { applyAssumptions, runScenario, validateAssumptions } from './scenario.ts'
import { evaluate } from './engine.ts'
import { createReadApi, toSnapshot } from './readApi.ts'
import { TAMPA_BAY } from '../regions.ts'
import { alert, alerts, quietInput } from '../../test/intelInput.ts'

describe('scenario validation', () => {
  it('accepts structured, in-scope assumptions', () => {
    const r = validateAssumptions(
      [{ kind: 'alert', event: 'Tornado Warning', ugc: 'FLZ151' }, { kind: 'cone' }, { kind: 'airport-category', icao: 'KTPA', category: 'IFR' }, { kind: 'source-unavailable', source: 'alerts' }],
      TAMPA_BAY,
    )
    expect(r.ok).toBe(true)
  })

  it.each([
    [[{ kind: 'alert', event: 'Zombie Warning', ugc: 'FLZ151' }], /unknown or unassessed/],
    [[{ kind: 'alert', event: 'Tornado Warning', ugc: 'FLZ999' }], /not in the region scope/],
    [[{ kind: 'airport-category', icao: 'KMIA', category: 'IFR' }], /not configured/],
    [[{ kind: 'airport-category', icao: 'KTPA', category: 'CAVOK' }], /unknown flight category/],
    [[{ kind: 'source-unavailable', source: 'flights' }], /unknown source/],
    [[{ kind: 'freeform', text: 'make everything high' }], /unknown assumption type/],
    [[{ kind: 'cone', probability: 90 }], /unexpected fields probability/],
    [[], /at least one/],
    [Array(7).fill({ kind: 'cone' }), /At most 6/],
    ['raise everything', /must be a list/],
  ])('rejects %j', (list, error) => {
    const r = validateAssumptions(list, TAMPA_BAY)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.join(' ')).toMatch(error)
  })
})

describe('scenario evaluation', () => {
  it('a hypothetical warning raises weather to High, marked hypothetical, and shows the change', () => {
    const r = runScenario(quietInput(), [{ kind: 'alert', event: 'Severe Thunderstorm Warning', ugc: 'FLZ251' }])
    expect(r.baseline.weather.level).toBe('low')
    expect(r.hypothetical.weather).toMatchObject({ level: 'high', mode: 'hypothetical' })
    expect(r.hypothetical.weather.evidence[0]).toMatchObject({ kind: 'hypothetical', origin: 'hypothetical', retrievedAt: null })
    expect(r.changes.find((c) => c.domain === 'weather')).toMatchObject({ baseline: 'low', hypothetical: 'high', direction: 'raised', newRules: ['W-WARN'] })
    expect(r.changes.find((c) => c.domain === 'aviation')?.direction).toBe('unchanged')
  })

  it('a hypothetical coastal warning raises coastal only', () => {
    const r = runScenario(quietInput(), [{ kind: 'alert', event: 'Storm Surge Warning', ugc: 'FLZ151' }])
    expect(r.hypothetical.coastal.level).toBe('high')
    expect(r.hypothetical.weather.level).toBe('low')
  })

  it('a hypothetical cone gives Elevated forecast exposure through W-CONE', () => {
    const r = runScenario(quietInput(), [{ kind: 'cone' }])
    expect(r.hypothetical.weather.level).toBe('elevated')
    expect(r.hypothetical.weather.triggeredRules[0].ruleId).toBe('W-CONE')
    expect(r.hypothetical.weather.triggeredRules[0].basis).toBe('forecast')
  })

  it('a hypothetical IFR report affects only that airport and the region maximum', () => {
    const r = runScenario(quietInput(), [{ kind: 'airport-category', icao: 'KPIE', category: 'IFR' }])
    const kids = r.hypothetical.aviation.children!
    expect(kids.find((c) => c.scope.airportIcao === 'KPIE')?.level).toBe('high')
    expect(kids.filter((c) => c.scope.airportIcao !== 'KPIE').every((c) => c.level === 'low')).toBe(true)
    expect(r.hypothetical.aviation.level).toBe('high')
    expect(kids.find((c) => c.scope.airportIcao === 'KTPA')?.evidence[0].kind).toBe('official-observation')
  })

  it('a hypothetically unavailable source turns Low into Unknown, never Low', () => {
    const r = runScenario(quietInput(), [{ kind: 'source-unavailable', source: 'alerts' }])
    expect(r.hypothetical.weather.level).toBe('unknown')
    expect(r.hypothetical.coastal.level).toBe('unknown')
    expect(r.hypothetical.weather.completeness.missing[0].reason).toBe('hypothetically-unavailable')
    // Unknown is not an improvement.
    expect(r.changes.find((c) => c.domain === 'weather')?.direction).toBe('became-unknown')
  })

  it('a hypothetical alert on top of missing real data stays labelled incomplete', () => {
    const r = runScenario(quietInput({ alerts: null }), [{ kind: 'alert', event: 'Tornado Warning', ugc: 'FLZ151' }])
    expect(r.hypothetical.weather.level).toBe('high')
    expect(r.hypothetical.weather.completeness.status).toBe('partial')
  })

  it('combines several assumptions deterministically', () => {
    const a = [{ kind: 'alert', event: 'Flood Watch', ugc: 'FLC057' }, { kind: 'airport-category', icao: 'KTPA', category: 'MVFR' }] as const
    const r1 = runScenario(quietInput(), a)
    const r2 = runScenario(quietInput(), a)
    expect(r1).toEqual(r2)
    expect([r1.hypothetical.weather.level, r1.hypothetical.aviation.level]).toEqual(['elevated', 'elevated'])
  })
})

describe('scenario isolation', () => {
  it('never modifies the input it was given', () => {
    const input = quietInput({ alerts: alerts([alert('Wind Advisory')]) })
    const before = structuredClone(input)
    runScenario(input, [{ kind: 'alert', event: 'Tornado Warning', ugc: 'FLZ151' }, { kind: 'source-unavailable', source: 'airports' }, { kind: 'cone' }])
    applyAssumptions(input, [{ kind: 'airport-category', icao: 'KTPA', category: 'LIFR' }])
    expect(input).toEqual(before)
  })

  it('identifies the saved baseline by time and content', () => {
    const input = quietInput()
    const r = runScenario(input, [{ kind: 'cone' }])
    expect(r.evaluatedAt).toBe(new Date(input.now).toISOString())
    expect(r.baselineSnapshotId).toMatch(/^[0-9a-f]{16}$/)
    expect(runScenario(input, [{ kind: 'cone' }]).baselineSnapshotId).toBe(r.baselineSnapshotId)
    expect(runScenario({ ...input, airports: null }, [{ kind: 'cone' }]).baselineSnapshotId).not.toBe(r.baselineSnapshotId)
    // The data identifier ignores the clock, so it only changes when the data does.
    expect(runScenario({ ...input, now: input.now + 60_000 }, [{ kind: 'cone' }]).inputDataId).toBe(r.inputDataId)
    expect(runScenario({ ...input, airports: null }, [{ kind: 'cone' }]).inputDataId).not.toBe(r.inputDataId)
  })

  it('the baseline in a scenario result equals a plain evaluation of the current input', () => {
    const input = quietInput()
    expect(runScenario(input, [{ kind: 'cone' }]).baseline).toEqual(evaluate(input))
  })

  it('hypothetical results are refused by the read-only AI interface', () => {
    const r = runScenario(quietInput(), [{ kind: 'cone' }])
    expect(() => toSnapshot(r.hypothetical)).toThrow(/Hypothetical/)
  })
})

describe('read-only AI interface', () => {
  it('exposes frozen copies that cannot change the engine result', () => {
    const set = evaluate(quietInput({ alerts: alerts([alert('Tornado Warning')]) }))
    const api = createReadApi(() => set)
    const brief = api.getAssessment('weather')
    expect(brief).toMatchObject({ level: 'high', triggeredRuleIds: ['W-WARN'], completeness: 'complete' })
    expect(Object.isFrozen(brief)).toBe(true)
    expect(() => {
      ;(brief as { level: string }).level = 'low'
    }).toThrow()
    expect(() => (api.getEvidence('weather') as unknown[]).push({})).toThrow()
    expect(set.weather.level).toBe('high')
    expect(api.getSnapshot().domains.aviation.airports).toHaveLength(4)
  })

  it('offers only read operations', () => {
    const api = createReadApi(() => evaluate(quietInput()))
    expect(Object.keys(api).sort()).toEqual(['getAssessment', 'getEvidence', 'getMissingInputs', 'getSnapshot'])
  })
})
