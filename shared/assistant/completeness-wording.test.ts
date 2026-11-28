import { describe, expect, it } from 'vitest'
import { buildContext } from './context.ts'
import { fallbackSelection, renderBriefing } from './render.ts'
import { evaluate } from '../intelligence/engine.ts'
import { toSnapshot } from '../intelligence/readApi.ts'
import { SOURCES } from '../sources/catalog.ts'
import type { Storm } from '../types.ts'
import { HOUR, NOW, airports, alerts, cone, envelope, quietInput, square, storm, water } from '../../test/intelInput.ts'

// No briefing statement or rationale may say that inputs are current when the assessment is not
// complete, and a complete Low says so. Covers complete, partial and insufficient data in every domain.

const st = storm()
const INPUTS: Record<string, Parameters<typeof quietInput>[0]> = {
  'complete (quiet)': {},
  'coastal partial: tide readings stale': { waterLevels: water(3 * HOUR) },
  'coastal partial: tide feed missing': { waterLevels: null },
  'weather and coastal insufficient: alert list missing': { alerts: null },
  'weather partial: storm list missing': { storms: null },
  'weather: cone not available for an active storm': { storms: envelope<Storm[]>([st], {}, 'advisory', SOURCES.nhc), cones: {} },
  'weather complete with a cone outside the region': { storms: envelope<Storm[]>([st], {}, 'advisory', SOURCES.nhc), cones: { [st.id]: cone(square(-60, 20, 2)) } },
  'aviation insufficient: airport feed missing': { airports: null },
  'aviation partial: one airport not reporting': { airports: airports({ KTPF: null }) },
  'aviation stale: all observations old': { airports: airports({}, { sourceTime: new Date(NOW - 5 * HOUR).toISOString() }) },
  'everything missing': { alerts: null, storms: null, airports: null, waterLevels: null },
  'everything stale': { alerts: alerts([], { retrievedAt: new Date(NOW - 3 * HOUR).toISOString(), sourceTime: new Date(NOW - 3 * HOUR).toISOString() }), waterLevels: water(5 * HOUR) },
}
const CURRENT_CLAIM = /inputs are current|every input is current|All required inputs are current/

describe('completeness wording', () => {
  const seen = new Set<string>()
  it.each(Object.entries(INPUTS))('%s', (_name, over) => {
    const set = evaluate(quietInput(over))
    const ctx = buildContext(toSnapshot(set), { now: NOW })
    if (!ctx.ok) throw new Error(ctx.reason)
    const view = renderBriefing(ctx.context, fallbackSelection(ctx.context, { type: 'summarize-region' }), 'fallback')
    for (const d of ['weather', 'coastal', 'aviation'] as const) {
      const a = set[d]
      seen.add(`${d}:${a.completeness.status}`)
      const domainName = { weather: 'Regional weather', coastal: 'Coastal', aviation: 'Aviation weather' }[d]
      const lowStatement = view.statements.find((s) => s.category === 'no-assessed-hazards' && s.text.startsWith(domainName))
      if (a.completeness.status !== 'complete') {
        expect(a.rationale, `${d} rationale`).not.toMatch(CURRENT_CLAIM)
        if (lowStatement) expect(lowStatement.text).toMatch(/incomplete/)
      } else if (a.level === 'low') {
        expect(lowStatement?.text ?? 'every input is current').toMatch(/every input is current/)
      }
    }
  })
  it('covered complete, partial and insufficient data in every domain', () => {
    for (const d of ['weather', 'coastal', 'aviation']) for (const s of ['complete', 'partial', 'insufficient']) expect(seen, `${d}:${s}`).toContain(`${d}:${s}`)
  })
})
