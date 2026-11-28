import { describe, expect, it } from 'vitest'
import { buildContext } from './context.ts'
import { evaluate } from '../intelligence/engine.ts'
import { toSnapshot } from '../intelligence/readApi.ts'
import { RULE_LEVELS } from '../intelligence/rules.ts'
import { SOURCES } from '../sources/catalog.ts'
import type { Storm } from '../types.ts'
import { HOUR, MIN, NOW, airports, alert, alerts, at, cone, envelope, quietInput, square, storm, water } from '../../test/intelInput.ts'

// The snapshot consistency checks must never refuse a genuine engine snapshot.
// This enumerates combinations of alerts (active, pending, invalid timing),
// cones, flight categories, stale and missing feeds and demonstration data.

const ALERT_SETS = [
  [],
  [alert('Tornado Warning')],
  [alert('Flood Watch')],
  [alert('Coastal Flood Warning', ['FLZ251'])],
  [alert('Coastal Flood Advisory', ['FLZ251']), alert('Wind Advisory')],
  [alert('Hurricane Warning', ['FLZ151'], { onset: at(3 * HOUR) })],
  [alert('Tornado Warning', ['FLZ151'], { expires: 'not a time', ends: null })],
]
const CATS = [{}, { KTPA: 'MVFR' as const }, { KPIE: 'IFR' as const, KSPG: 'LIFR' as const }, { KTPF: null }]
const s = storm()
const CONES = [{ storms: envelope<Storm[]>([], {}, 'advisory', SOURCES.nhc), cones: {} }, { storms: envelope<Storm[]>([s], {}, 'advisory', SOURCES.nhc), cones: { [s.id]: cone(square(-82.5, 27.8, 2)) } }]
const FEEDS = [{}, { waterLevels: water(3 * HOUR) }, { waterLevels: null }, { airports: null }, { alerts: null }]
const DEMO = [false, true]

describe('consistency checks accept every genuine engine snapshot', () => {
  it(`accepts ${ALERT_SETS.length * CATS.length * CONES.length * FEEDS.length * DEMO.length} combinations`, () => {
    const refused: string[] = []
    const seen = new Map<string, string>()
    for (const al of ALERT_SETS)
      for (const cats of CATS)
        for (const c of CONES)
          for (const f of FEEDS)
            for (const demo of DEMO) {
              const origin = demo ? { origin: 'historical' as const } : {}
              const input = quietInput({ alerts: alerts(al, origin), airports: airports(cats, origin), ...c, ...(f as object) })
              if (demo) for (const k of ['waterLevels', 'storms'] as const) if (input[k]) (input as unknown as Record<string, unknown>)[k] = { ...input[k]!, ...origin }
              const set = evaluate(input)
              for (const d of ['weather', 'coastal', 'aviation'] as const) for (const r of set[d].triggeredRules) seen.set(r.ruleId, r.level)
              const ctx = buildContext(toSnapshot(set), { now: NOW + 5 * MIN })
              if (!ctx.ok && ctx.reason !== 'context-too-large') refused.push(`${ctx.reason}: ${al.map((a) => a.event).join('+')} ${JSON.stringify(cats)} cone=${Object.keys(c.cones).length} ${Object.keys(f).join()} demo=${demo}`)
            }
    expect(refused).toEqual([])
    // The rule table agrees with the engine for every rule the combinations exercised, and they exercised all of them.
    for (const [id, level] of seen) expect(RULE_LEVELS[id], id).toBe(level)
    expect([...seen.keys()].sort()).toEqual(Object.keys(RULE_LEVELS).sort())
  })
})
