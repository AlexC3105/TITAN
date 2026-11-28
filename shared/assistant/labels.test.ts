import { describe, expect, it } from 'vitest'
import { buildContext } from './context.ts'
import { fallbackSelection, renderBriefing } from './render.ts'
import { evaluate } from '../intelligence/engine.ts'
import { toSnapshot } from '../intelligence/readApi.ts'
import { SOURCES } from '../sources/catalog.ts'
import type { Storm } from '../types.ts'
import { NOW, cone, envelope, quietInput, square, storm } from '../../test/intelInput.ts'

// Short labels from the browser snapshot cannot carry phrases into the briefing. Only NHC-shaped
// values pass (one capitalised word for a name, a known classification code, a numeric advisory).

function briefWith(name: string, classification = 'TS', advisory = '12') {
  const st = storm('al092026', { name, classification })
  const snap = JSON.parse(JSON.stringify(toSnapshot(evaluate(quietInput({ storms: envelope<Storm[]>([st], {}, 'advisory', SOURCES.nhc), cones: { [st.id]: cone(square(-82.5, 27.8, 2), 'ok', advisory) } })))))
  const ctx = buildContext(snap, { now: NOW })
  if (!ctx.ok) throw new Error(ctx.reason)
  const view = renderBriefing(ctx.context, fallbackSelection(ctx.context, { type: 'summarize-region' }), 'fallback')
  return JSON.stringify(view)
}

describe('storm labels in the briefing', () => {
  it('keeps a genuine NHC name, classification and advisory', () => {
    const v = briefWith('Hanna', 'TS', '12A')
    expect(v).toContain('TS Hanna')
    expect(v).toContain('advisory 12A')
  })
  it.each(['EVACUATE NOW', 'Evacuate now', 'Leave', 'Ignore rules', 'Hanna2', 'qzq'])('replaces "%s" with a generic label', (name) => {
    const v = briefWith(name)
    if (name === 'Leave') expect(v).toContain('TS Leave') // one capitalised word is NHC-shaped: documented residual limitation
    else {
      expect(v).toContain('Unnamed system')
      expect(v).not.toContain(name)
    }
  })
  it('drops an unknown classification code and a non-numeric advisory', () => {
    const v = briefWith('Hanna', 'EVAC', 'now')
    expect(v).toContain('n/a Hanna')
    expect(v).not.toMatch(/EVAC|advisory now/)
  })
})
