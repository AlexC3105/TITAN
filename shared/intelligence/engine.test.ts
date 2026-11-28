import { describe, expect, it } from 'vitest'
import { compareLevels, evaluate, evaluateAviation, evaluateCoastal, evaluateWeather, levelChange, maxLevel } from './engine.ts'
import { ALERT_RULES, RULE_SET_VERSION } from './rules.ts'
import { coneIntersectsBox, polygonIntersectsBox } from './geometry.ts'
import { TAMPA_BAY } from '../regions.ts'
import { SOURCES } from '../sources/catalog.ts'
import { HOUR, MIN, NOW, airport, airports, alert, alerts, at, cone, envelope, quietInput, square, storm, water } from '../../test/intelInput.ts'
import type { Storm } from '../types.ts'

const ruleIds = (a: { triggeredRules: { ruleId: string }[] }) => [...new Set(a.triggeredRules.map((r) => r.ruleId))].sort()

describe('levels', () => {
  it('order Unknown < Low < Elevated < High', () => {
    expect(maxLevel(['low', 'high', 'elevated'])).toBe('high')
    expect(maxLevel(['unknown', 'low'])).toBe('low')
    expect(maxLevel([])).toBe('unknown')
    expect(compareLevels('elevated', 'low')).toBeGreaterThan(0)
  })

  it('treats Unknown as a state of knowledge, not a lower severity', () => {
    expect(levelChange('high', 'unknown')).toBe('became-unknown')
    expect(levelChange('low', 'unknown')).toBe('became-unknown')
    expect(levelChange('unknown', 'low')).toBe('became-known')
    expect(levelChange('high', 'elevated')).toBe('lowered')
    expect(levelChange('low', 'high')).toBe('raised')
    expect(levelChange('unknown', 'unknown')).toBe('unchanged')
  })
})

describe('baseline: complete and quiet', () => {
  it('assesses every domain Low, complete, current, with the rule-set version', () => {
    const set = evaluate(quietInput())
    for (const a of [set.weather, set.coastal, set.aviation]) {
      expect(a.level, a.domain).toBe('low')
      expect(a.mode).toBe('current')
      expect(a.completeness.status).toBe('complete')
      expect(a.ruleSetVersion).toBe(RULE_SET_VERSION)
      expect(a.evaluatedAt).toBe(new Date(NOW).toISOString())
    }
  })

  it('is repeatable: identical inputs give identical results', () => {
    const input = quietInput({ alerts: alerts([alert('Tornado Warning'), alert('Wind Advisory')]) })
    expect(evaluate(input)).toEqual(evaluate(structuredClone(input)))
    expect(JSON.stringify(evaluate(input))).toBe(JSON.stringify(evaluate(input)))
  })
})

describe('weather rules', () => {
  it.each(ALERT_RULES.weather.high)('W-WARN: %s gives High with the alert as evidence', (event) => {
    const a = evaluateWeather(quietInput({ alerts: alerts([alert(event)]) }))
    expect(a.level).toBe('high')
    expect(ruleIds(a)).toEqual(['W-WARN'])
    expect(a.evidence[0]).toMatchObject({ kind: 'official-advisory', sourceId: SOURCES.nwsAlerts.id, productTime: at(-30 * MIN) })
  })

  it.each(ALERT_RULES.weather.elevated)('W-WATCH: %s gives Elevated', (event) => {
    expect(evaluateWeather(quietInput({ alerts: alerts([alert(event)]) })).level).toBe('elevated')
  })

  it('does not treat every product named Warning as equivalent', () => {
    for (const event of ['Red Flag Warning', 'Small Craft Advisory', 'Special Weather Statement', 'Gale Warning']) {
      const a = evaluateWeather(quietInput({ alerts: alerts([alert(event)]) }))
      expect(a.level, event).toBe('low')
      expect(a.triggeredRules, event).toEqual([])
    }
  })

  it('reports simultaneous triggers and takes the highest level', () => {
    const a = evaluateWeather(quietInput({ alerts: alerts([alert('Wind Advisory'), alert('Tornado Warning'), alert('Flood Watch')]) }))
    expect(a.level).toBe('high')
    expect(ruleIds(a)).toEqual(['W-WARN', 'W-WATCH'])
    expect(a.evidence).toHaveLength(3)
  })

  it('ignores expired alerts, even in a cached list (G-ACTIVE)', () => {
    const expired = alert('Tornado Warning', ['FLZ151'], { ends: at(-1 * MIN), expires: at(-1 * MIN) })
    expect(evaluateWeather(quietInput({ alerts: alerts([expired]) })).level).toBe('low')
  })

  it('an alert without valid timing never establishes exposure, and blocks Low', () => {
    for (const over of [{ ends: null, expires: null }, { ends: 'garbage', expires: null }]) {
      const a = evaluateWeather(quietInput({ alerts: alerts([alert('Tornado Warning', ['FLZ151'], over)]) }))
      expect(a.level).toBe('unknown')
      expect(a.triggeredRules).toEqual([])
      expect(a.completeness.missing).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'invalid' })]))
    }
  })

  it('an alert taking effect later is forecast exposure, not current conditions', () => {
    const later = alert('Hurricane Warning', ['FLZ151'], { onset: at(6 * HOUR), ends: at(30 * HOUR) })
    const a = evaluateWeather(quietInput({ alerts: alerts([later]) }))
    expect(a.level).toBe('high')
    expect(a.mode).toBe('forecast')
    expect(a.triggeredRules[0]).toMatchObject({ ruleId: 'W-WARN', basis: 'forecast' })
    expect(a.triggeredRules[0].summary).toMatch(/taking effect later/)
    const now = evaluateWeather(quietInput({ alerts: alerts([later, alert('Hurricane Warning')]) }))
    expect(now.mode).toBe('current')
  })

  it('the cone rule names the box approximation, not exact county intersection', () => {
    const s = storm()
    const a = evaluateWeather(quietInput({ storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-82.5, 27.8, 2)) } }))
    expect(a.triggeredRules[0].summary).toMatch(/region boundary box, an approximation of the four counties/)
    expect(a.evidence[0].label).toMatch(/boundary box/)
    expect(a.evidence[0].detail).toMatch(/not exact county outlines/)
  })

  it('ignores geographically irrelevant alerts (G-SCOPE)', () => {
    const elsewhere = alert('Tornado Warning', ['FLC069', 'FLZ999'])
    expect(evaluateWeather(quietInput({ alerts: alerts([elsewhere]) })).level).toBe('low')
  })

  it('W-CONE: a cone intersecting the region gives Elevated in forecast mode', () => {
    const s = storm()
    const a = evaluateWeather(quietInput({ storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-82.5, 27.8, 2)) } }))
    expect(a.level).toBe('elevated')
    expect(a.mode).toBe('forecast')
    expect(ruleIds(a)).toEqual(['W-CONE'])
    expect(a.evidence[0]).toMatchObject({ kind: 'official-forecast', ref: s.id })
    expect(a.evidence[0].detail).toMatch(/probable track of the center/)
  })

  it('W-CONE: a cone that does not intersect leaves Low', () => {
    const s = storm()
    const a = evaluateWeather(quietInput({ storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-60, 20, 3)) } }))
    expect(a.level).toBe('low')
  })

  it('a current warning decides the mode even when a cone also fires', () => {
    const s = storm()
    const a = evaluateWeather(quietInput({ alerts: alerts([alert('Hurricane Warning')]), storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-82.5, 27.8, 2)) } }))
    expect(a.level).toBe('high')
    expect(a.mode).toBe('current')
  })

  it('a cone from a stale advisory is not used and blocks Low', () => {
    const s = storm('al092026', { lastUpdate: at(-9 * HOUR) })
    const a = evaluateWeather(quietInput({ storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-82.5, 27.8, 2)) } }))
    expect(a.level).toBe('unknown')
    expect(a.completeness.missing.map((m) => m.reason)).toContain('stale')
  })

  it('an active storm whose cone could not be retrieved blocks Low; no published product does not', () => {
    const s = storm()
    const storms = envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc)
    expect(evaluateWeather(quietInput({ storms, cones: { [s.id]: cone(null, 'unavailable') } })).level).toBe('unknown')
    expect(evaluateWeather(quietInput({ storms, cones: {} })).level).toBe('unknown')
    expect(evaluateWeather(quietInput({ storms, cones: { [s.id]: cone(null, 'no-product') } })).level).toBe('low')
  })
})

describe('missing, stale, invalid and cached inputs', () => {
  it('missing alerts never produce Low', () => {
    const a = evaluateWeather(quietInput({ alerts: null }))
    expect(a.level).toBe('unknown')
    expect(a.completeness.status).toBe('partial')
    expect(a.rationale).toMatch(/never treated as Low/)
    expect(evaluateCoastal(quietInput({ alerts: null })).level).toBe('unknown')
  })

  it('a stale alert list cannot establish Low, but its active warning still counts (labelled incomplete)', () => {
    const old = { retrievedAt: at(-40 * MIN), sourceTime: at(-40 * MIN) }
    expect(evaluateWeather(quietInput({ alerts: alerts([], old) })).level).toBe('unknown')
    const a = evaluateWeather(quietInput({ alerts: alerts([alert('Tornado Warning')], old) }))
    expect(a.level).toBe('high')
    expect(a.completeness.status).toBe('partial')
    expect(a.rationale).toMatch(/incomplete/)
  })

  it('a valid cached list (failed refresh, still fresh) is used with its original times', () => {
    const cached = alerts([alert('Flood Watch')], { servedFrom: 'stale-cache', retrievedAt: at(-5 * MIN), sourceTime: at(-5 * MIN) })
    const a = evaluateWeather(quietInput({ alerts: cached }))
    expect(a.level).toBe('elevated')
    expect(a.evidence[0]).toMatchObject({ servedFrom: 'stale-cache', retrievedAt: at(-5 * MIN) })
    expect(evaluateWeather(quietInput({ alerts: alerts([], { servedFrom: 'stale-cache' }) })).level).toBe('low')
  })

  it('a list with unreadable records cannot establish Low (malformed is not "no hazards")', () => {
    const a = evaluateWeather(quietInput({ alerts: alerts([], {}, 2) }))
    expect(a.level).toBe('unknown')
    expect(a.completeness.missing).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'invalid' })]))
    expect(evaluateWeather(quietInput({ alerts: alerts([alert('Tornado Warning')], {}, 2) })).level).toBe('high')
    expect(evaluateWeather(quietInput({ storms: envelope<Storm[]>([], { invalidRecords: 1 }, 'advisory', SOURCES.nhc) })).level).toBe('unknown')
  })

  it('a High trigger is not downgraded because an unrelated feed is missing', () => {
    const a = evaluateWeather(quietInput({ alerts: alerts([alert('Tornado Warning')]), storms: null }))
    expect(a.level).toBe('high')
    expect(a.completeness.status).toBe('partial')
  })

  it('demonstration inputs give Demonstration mode, never Current', () => {
    const set = evaluate(quietInput({ alerts: alerts([alert('Tornado Warning')], { origin: 'historical', servedFrom: 'fixture', retrievedAt: null }) }))
    expect(set.weather.mode).toBe('demonstration')
    expect(set.mode).toBe('demonstration')
  })
})

describe('coastal rules', () => {
  it.each(ALERT_RULES.coastal.high)('C-WARN: %s gives High', (event) => {
    expect(evaluateCoastal(quietInput({ alerts: alerts([alert(event)]) })).level).toBe('high')
  })

  it.each(ALERT_RULES.coastal.elevated)('C-WATCH: %s gives Elevated', (event) => {
    expect(evaluateCoastal(quietInput({ alerts: alerts([alert(event)]) })).level).toBe('elevated')
  })

  it('statements are shown but never trigger', () => {
    for (const event of ALERT_RULES.coastal.informational) expect(evaluateCoastal(quietInput({ alerts: alerts([alert(event)]) })).level).toBe('low')
  })

  it('weather and coastal lists are separate domains', () => {
    expect(evaluateCoastal(quietInput({ alerts: alerts([alert('Tornado Warning')]) })).level).toBe('low')
    expect(evaluateWeather(quietInput({ alerts: alerts([alert('Storm Surge Warning')]) })).level).toBe('low')
  })

  it('C-RESIDUAL: a large positive residual is context only and never raises the level', () => {
    const a = evaluateCoastal(quietInput({ waterLevels: water(6 * MIN, 3.5) }))
    expect(a.level).toBe('low')
    expect(a.triggeredRules).toEqual([])
    expect(a.context).toHaveLength(4)
    expect(a.context[0]).toMatchObject({ kind: 'derived' })
    expect(a.context[0].detail).toMatch(/not a flood criterion/)
  })

  it('invalid tide comparisons are excluded and reported', () => {
    const wl = water()
    wl.data[0] = { ...wl.data[0], predictedFt: null, anomalyFt: null }
    wl.data[1] = { ...wl.data[1], observedAt: at(-45 * MIN) }
    const a = evaluateCoastal(quietInput({ waterLevels: wl }))
    expect(a.context.map((c) => c.ref)).toEqual([wl.data[2].stationId, wl.data[3].stationId])
    expect(a.completeness.missing.map((m) => m.reason).sort()).toEqual(['stale', 'unavailable'])
    expect(a.level).toBe('low')
    expect(a.completeness.status).toBe('partial')
  })
})

describe('aviation rules', () => {
  it.each([
    ['LIFR', 'high', 'A-LIFR'],
    ['IFR', 'high', 'A-IFR'],
    ['MVFR', 'elevated', 'A-MVFR'],
    ['VFR', 'low', 'A-VFR'],
  ] as const)('%s at an airport gives %s (%s)', (cat, level, rule) => {
    const a = evaluateAviation(quietInput({ airports: airports({ KTPA: cat }) }))
    const ktpa = a.children!.find((c) => c.scope.airportIcao === 'KTPA')!
    expect(ktpa.level).toBe(level)
    expect(ruleIds(ktpa)).toEqual([rule])
    expect(ktpa.scope.kind).toBe('airport')
  })

  it('mixed categories: the region takes the highest, each airport keeps its own', () => {
    const a = evaluateAviation(quietInput({ airports: airports({ KTPA: 'MVFR', KPIE: 'IFR', KSPG: 'VFR', KTPF: 'VFR' }) }))
    expect(a.level).toBe('high')
    expect(a.children!.map((c) => c.level)).toEqual(['elevated', 'high', 'low', 'low'])
    expect(a.scope.kind).toBe('region')
  })

  it('a stale, missing or uncategorised observation is Unknown for that airport', () => {
    const env = airports()
    env.data[0] = airport('KTPA', 'VFR', 3 * HOUR)
    env.data[1] = { ...airport('KPIE', null), flightCategory: null }
    env.data = env.data.filter((x) => x.icao !== 'KSPG')
    const a = evaluateAviation(quietInput({ airports: env }))
    expect(a.children!.map((c) => [c.scope.airportIcao, c.level])).toEqual([['KTPA', 'unknown'], ['KPIE', 'unknown'], ['KSPG', 'unknown'], ['KTPF', 'low']])
  })

  it('the region is Low only when every airport is a valid VFR report', () => {
    const env = airports()
    env.data[3] = airport('KTPF', 'VFR', 3 * HOUR)
    const a = evaluateAviation(quietInput({ airports: env }))
    expect(a.level).toBe('unknown')
    expect(a.completeness.status).toBe('partial')
  })

  it('an IFR airport keeps the region High when another airport is missing', () => {
    const env = airports({ KTPA: 'IFR' })
    env.data = env.data.filter((x) => x.icao !== 'KTPF')
    expect(evaluateAviation(quietInput({ airports: env })).level).toBe('high')
  })

  it('no airport data at all is Unknown everywhere', () => {
    const a = evaluateAviation(quietInput({ airports: null }))
    expect(a.level).toBe('unknown')
    expect(a.children!.every((c) => c.level === 'unknown')).toBe(true)
    expect(a.completeness.status).toBe('insufficient')
  })

  it('never claims delays or closures', () => {
    const a = evaluateAviation(quietInput({ airports: airports({ KTPA: 'LIFR' }) }))
    const text = [a.rationale, ...a.considerations, ...a.limitations].join(' ')
    expect(text).not.toMatch(/\b(will|expect) (be )?(delay|cancel|close)/i)
    expect(a.considerations.join(' ')).toMatch(/does not report delays/)
  })
})

describe('cone geometry', () => {
  const box = TAMPA_BAY.bounds
  it('detects overlap, containment both ways, edge crossing, and separation', () => {
    expect(coneIntersectsBox(square(-82.5, 27.8, 0.1), box)).toBe(true) // inside the box
    expect(coneIntersectsBox(square(-82.5, 27.8, 5), box)).toBe(true) // box inside the polygon
    expect(coneIntersectsBox(square(-83.0, 27.8, 0.2), box)).toBe(true) // straddles the west edge
    expect(coneIntersectsBox(square(-70, 25, 1), box)).toBe(false)
    expect(coneIntersectsBox(null, box)).toBe(false)
  })

  it('handles a thin polygon crossing the box with no vertex inside', () => {
    const ring = [[-84, 27.79], [-81, 27.79], [-81, 27.81], [-84, 27.81], [-84, 27.79]]
    expect(polygonIntersectsBox([ring], box)).toBe(true)
  })

  it('treats a box inside a polygon hole as not intersecting', () => {
    const outer = [[-90, 20], [-75, 20], [-75, 35], [-90, 35], [-90, 20]]
    const hole = [[-84, 26], [-81, 26], [-81, 29], [-84, 29], [-84, 26]]
    expect(polygonIntersectsBox([outer, hole], box)).toBe(false)
  })

  it('uses the recorded NHC cone (Hanna, far from Tampa) as a real non-intersection case', async () => {
    const g = (await import('../../src/demo/fixtures/nhc-geometry-al082026-adv008.json')).default as { cone: Parameters<typeof coneIntersectsBox>[0] }
    expect(coneIntersectsBox(g.cone, box)).toBe(false)
  })
})

describe('forecast versus observation classification', () => {
  it('labels evidence by its official meaning', () => {
    const s = storm()
    const set = evaluate(quietInput({
      alerts: alerts([alert('Flood Watch')]),
      storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc),
      cones: { [s.id]: cone(square(-82.5, 27.8, 2)) },
      airports: airports({ KTPA: 'MVFR' }),
    }))
    expect(set.weather.evidence.map((e) => e.kind).sort()).toEqual(['official-advisory', 'official-forecast'])
    expect(set.aviation.evidence.every((e) => e.kind === 'official-observation')).toBe(true)
    expect(set.coastal.context.every((e) => e.kind === 'derived')).toBe(true)
  })
})

describe('no unsupported numbers', () => {
  it('results contain no percentages or probabilities', () => {
    const s = storm()
    const text = JSON.stringify(evaluate(quietInput({ alerts: alerts([alert('Hurricane Warning'), alert('Storm Surge Warning')]), storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-82.5, 27.8, 2)) } })))
    // NHC's own wording "probable track of the center" is allowed; computed probabilities are not.
    expect(text).not.toMatch(/\d\s?%|probability|likelihood|confidence|chance of/i)
  })
})
