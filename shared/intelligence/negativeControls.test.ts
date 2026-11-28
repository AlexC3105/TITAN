import { describe, expect, it } from 'vitest'
import { evaluate, inputProvenance, levelChange, type LevelChange } from './engine.ts'
import { applyAssumptions } from './scenario.ts'
import type { AssessmentSet, EvaluationInput } from './types.ts'
import { HOUR, airport, airports, alert, alerts, at, quietInput } from '../../test/intelInput.ts'

// Negative controls. Each property check below must PASS against the real
// engine and FAIL against a deliberately faulty variant. This shows the checks
// detect the incorrect behaviour they are meant to rule out.

type Evaluator = (input: EvaluationInput) => AssessmentSet

const properties: Record<string, (ev: Evaluator) => boolean> = {
  'missing alerts never produce Low': (ev) => ev(quietInput({ alerts: null })).weather.level !== 'low',
  'expired warnings never trigger': (ev) =>
    ev(quietInput({ alerts: alerts([alert('Tornado Warning', ['FLZ151'], { ends: at(-60_000), expires: at(-60_000) })]) })).weather.level !== 'high',
  'out-of-scope warnings never trigger': (ev) => ev(quietInput({ alerts: alerts([alert('Tornado Warning', ['FLC069'])]) })).weather.level !== 'high',
  'stale airport observations never establish Low': (ev) => {
    const env = airports()
    env.data = env.data.map((a) => airport(a.icao, 'VFR', 5 * HOUR))
    return ev(quietInput({ airports: env })).aviation.level === 'unknown'
  },
  'a High trigger survives an unrelated missing feed': (ev) => ev(quietInput({ alerts: alerts([alert('Tornado Warning')]), storms: null })).weather.level === 'high',
  'unreadable records block Low': (ev) => ev(quietInput({ alerts: alerts([], {}, 3) })).weather.level !== 'low',
  'demonstration data is never Current': (ev) =>
    ev(quietInput({ alerts: alerts([], { origin: 'historical', servedFrom: 'fixture' }) })).weather.mode === 'demonstration',
  'statements never trigger warnings': (ev) => ev(quietInput({ alerts: alerts([alert('Red Flag Warning')]) })).weather.level === 'low',
}

// Faulty variants, built by corrupting the real engine's input or output.
const mutants: Record<string, Evaluator> = {
  'treats Unknown as Low': (i) => {
    const r = evaluate(i)
    for (const d of ['weather', 'coastal', 'aviation'] as const) if (r[d].level === 'unknown') r[d] = { ...r[d], level: 'low' }
    return r
  },
  'ignores alert expiry': (i) => evaluate({ ...i, alerts: i.alerts && { ...i.alerts, data: { ...i.alerts.data, alerts: i.alerts.data.alerts.map((a) => ({ ...a, ends: at(HOUR), expires: at(HOUR) })) } } }),
  'ignores geographic scope': (i) => evaluate({ ...i, alerts: i.alerts && { ...i.alerts, data: { ...i.alerts.data, alerts: i.alerts.data.alerts.map((a) => ({ ...a, matchedUgc: ['FLZ151'] })) } } }),
  'trusts stale observations': (i) => evaluate({ ...i, now: Date.parse(i.airports?.data[0]?.observedAt ?? '') || i.now }),
  'downgrades when any feed is missing': (i) => {
    const r = evaluate(i)
    if (!i.storms || !i.alerts) r.weather = { ...r.weather, level: 'unknown' }
    return r
  },
  'ignores unreadable records': (i) => evaluate({ ...i, alerts: i.alerts && { ...i.alerts, invalidRecords: 0 } }),
  'labels demonstration data as live': (i) => evaluate({ ...i, alerts: i.alerts && { ...i.alerts, origin: 'upstream' } }),
  'treats every Warning as equivalent': (i) =>
    evaluate({ ...i, alerts: i.alerts && { ...i.alerts, data: { ...i.alerts.data, alerts: i.alerts.data.alerts.map((a) => (/Warning$/.test(a.event) ? { ...a, event: 'Tornado Warning' } : a)) } } }),
}

const expectedCatch: Record<string, string> = {
  'treats Unknown as Low': 'missing alerts never produce Low',
  'ignores alert expiry': 'expired warnings never trigger',
  'ignores geographic scope': 'out-of-scope warnings never trigger',
  'trusts stale observations': 'stale airport observations never establish Low',
  'downgrades when any feed is missing': 'a High trigger survives an unrelated missing feed',
  'ignores unreadable records': 'unreadable records block Low',
  'labels demonstration data as live': 'demonstration data is never Current',
  'treats every Warning as equivalent': 'statements never trigger warnings',
}

describe('negative controls', () => {
  it.each(Object.keys(properties))('property holds for the real engine: %s', (name) => {
    expect(properties[name](evaluate)).toBe(true)
  })

  it.each(Object.entries(expectedCatch))('the check catches a faulty engine that %s', (mutant, property) => {
    expect(properties[property](mutants[mutant])).toBe(false)
  })

  it('the Unknown check catches a comparison that ranks Unknown below Low', () => {
    const notAnImprovement = (change: (a: string, b: string) => LevelChange | string) => change('high', 'unknown') !== 'lowered'
    const naive = (a: string, b: string) => {
      const rank: Record<string, number> = { unknown: 0, low: 1, elevated: 2, high: 3 }
      return rank[b] > rank[a] ? 'raised' : rank[b] < rank[a] ? 'lowered' : 'unchanged'
    }
    expect(notAnImprovement(levelChange as (a: string, b: string) => LevelChange)).toBe(true)
    expect(notAnImprovement(naive)).toBe(false)
  })

  it('the provenance check catches blending live and demonstration inputs', () => {
    const mixed = quietInput({ airports: airports({}, { origin: 'historical', servedFrom: 'fixture' }) })
    const flagsMixed = (p: (i: EvaluationInput) => string) => p(mixed) === 'mixed'
    expect(flagsMixed(inputProvenance)).toBe(true)
    expect(flagsMixed((i) => (i.alerts?.origin === 'upstream' ? 'live' : 'demonstration'))).toBe(false)
  })

  it('the timing check catches an engine that treats invalid end times as active', () => {
    const invalid = quietInput({ alerts: alerts([alert('Tornado Warning', ['FLZ151'], { ends: 'garbage', expires: null })]) })
    const neverHigh = (ev: Evaluator) => ev(invalid).weather.level !== 'high'
    expect(neverHigh(evaluate)).toBe(true)
    expect(neverHigh((i) => evaluate({ ...i, alerts: i.alerts && { ...i.alerts, data: { ...i.alerts.data, alerts: i.alerts.data.alerts.map((a) => ({ ...a, ends: at(HOUR) })) } } }))).toBe(false)
  })

  it('the isolation check catches a scenario that writes into its input', () => {
    const isolated = (apply: typeof applyAssumptions) => {
      const input = quietInput()
      const before = JSON.stringify(input)
      apply(input, [{ kind: 'alert', event: 'Tornado Warning', ugc: 'FLZ151' }])
      return JSON.stringify(input) === before
    }
    const leaky: typeof applyAssumptions = (base, a) => {
      base.alerts = null
      return applyAssumptions(base, a)
    }
    expect(isolated(applyAssumptions)).toBe(true)
    expect(isolated(leaky)).toBe(false)
  })
})
