import { describe, expect, it } from 'vitest'
import { buildContext } from './context.ts'
import { evaluate } from '../intelligence/engine.ts'
import { toSnapshot } from '../intelligence/readApi.ts'
import { SOURCES } from '../sources/catalog.ts'
import type { Storm } from '../types.ts'
import { HOUR, NOW, airports, alert, alerts, at, cone, envelope, quietInput, square, storm } from '../../test/intelInput.ts'

// Five contradiction types are refused, each next to an accepted
// genuine control. These checks test consistency with TITAN's rule table, not the truth of the facts.

type S = Record<string, any>
const snap = (over: Parameters<typeof quietInput>[0] = {}): S => JSON.parse(JSON.stringify(toSnapshot(evaluate(quietInput(over)))))
const check = (s: S) => buildContext(s, { now: NOW })
const ok = (s: S) => expect(check(s).ok).toBe(true)
const refused = (s: S) => expect(check(s)).toEqual({ ok: false, reason: 'inconsistent-snapshot' })
const warned = () => snap({ alerts: alerts([alert('Tornado Warning')]) })

describe('alert to rule', () => {
  it('control: a warning under W-WARN is accepted', () => ok(warned()))
  it('a watch cannot support the warning rule', () => {
    const s = warned()
    s.domains.weather.evidence[0].fact.event = 'Tornado Watch'
    refused(s)
  })
  it('a coastal warning cannot support the weather warning rule', () => {
    const s = warned()
    s.domains.weather.evidence[0].fact.event = 'Storm Surge Warning'
    refused(s)
  })
  it('an informational product cannot support any rule', () => {
    const s = warned()
    s.domains.weather.evidence[0].fact.event = 'Special Weather Statement'
    refused(s)
  })
})

describe('domain to rule', () => {
  it('a weather rule cannot establish a coastal result', () => {
    const s = warned()
    s.domains.coastal.evidence = s.domains.weather.evidence
    s.domains.coastal.triggeredRuleIds = ['W-WARN']
    s.domains.coastal.level = 'high'
    refused(s)
  })
  it('an aviation rule cannot establish a weather result', () => {
    const s = snap({ airports: airports({ KTPA: 'IFR' }) })
    const ifr = s.domains.aviation.evidence.filter((e: S) => e.rule.ruleId === 'A-IFR')
    s.domains.weather.evidence = ifr
    s.domains.weather.triggeredRuleIds = ['A-IFR']
    s.domains.weather.level = 'high'
    refused(s)
  })
})

describe('airport category', () => {
  const ifr = () => snap({ airports: airports({ KTPA: 'IFR' }) })
  it('control: IFR under A-IFR is accepted', () => ok(ifr()))
  it('VFR evidence cannot establish High aviation exposure', () => {
    const s = ifr()
    s.domains.aviation.evidence.find((e: S) => e.fact.icao === 'KTPA').fact.category = 'VFR'
    refused(s)
  })
  it('MVFR evidence cannot support the IFR rule', () => {
    const s = ifr()
    s.domains.aviation.evidence.find((e: S) => e.fact.icao === 'KTPA').fact.category = 'MVFR'
    refused(s)
  })
})

describe('tide arithmetic and station', () => {
  const tide = (s: S) => s.domains.coastal.context[0].fact
  it('control: genuine readings are accepted', () => ok(snap()))
  it('a difference that is not observed minus predicted is refused', () => {
    const s = snap()
    Object.assign(tide(s), { observedFt: 2, predictedFt: 1, residualFt: 5 })
    refused(s)
  })
  it('an error just above the 3-decimal rounding tolerance is refused, one within it is accepted', () => {
    const a = snap()
    Object.assign(tide(a), { observedFt: 2.4, predictedFt: 2, residualFt: 0.402 })
    refused(a)
    const b = snap()
    Object.assign(tide(b), { observedFt: 2.4004, predictedFt: 2, residualFt: 0.401 })
    ok(b)
  })
  it('a station that is not configured for the region is refused', () => {
    const s = snap()
    tide(s).stationId = '9999999'
    refused(s)
  })
})

describe('alert timing', () => {
  it('an expired alert cannot establish current exposure', () => {
    const s = warned()
    s.domains.weather.evidence[0].fact.until = at(-3 * HOUR)
    refused(s)
  })
  it('a future alert cannot be presented as currently in effect', () => {
    const s = warned()
    s.domains.weather.evidence[0].fact.onset = at(2 * HOUR)
    refused(s)
  })
  it('control: an alert taking effect later is accepted as forecast exposure', () => {
    const s = snap({ alerts: alerts([alert('Tornado Warning', ['FLZ151'], { onset: at(1 * HOUR) })]) })
    expect(s.domains.weather.evidence[0].rule.basis).toBe('forecast')
    ok(s)
  })
  it('an alert already in effect cannot be relabelled as forecast exposure', () => {
    const s = warned()
    s.domains.weather.evidence[0].rule.basis = 'forecast'
    refused(s)
  })
  it('a forecast cone cannot be presented as current conditions', () => {
    const st = storm()
    const s = snap({ storms: envelope<Storm[]>([st], {}, 'advisory', SOURCES.nhc), cones: { [st.id]: cone(square(-82.5, 27.8, 2)) } })
    ok(s)
    s.domains.weather.evidence[0].rule.basis = 'current'
    refused(s)
  })
})
