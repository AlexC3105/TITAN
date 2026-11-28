import { describe, expect, it } from 'vitest'
import { createAssistantDeps, createBriefing } from '../src/assistant/service.ts'
import { evaluate } from '../../shared/intelligence/engine.ts'
import { toSnapshot } from '../../shared/intelligence/readApi.ts'
import { ollamaDouble } from '../../test/ollamaDouble.ts'
import { alert, alerts, quietInput } from '../../test/intelInput.ts'

// Trust-boundary probes. The backend receives the assessment snapshot
// from the browser. It cannot verify that the facts came from NOAA (it does not
// re-fetch or re-evaluate them), but it can refuse snapshots that are
// internally inconsistent: levels that contradict their own evidence, unknown
// rules, contradictory provenance and impossible or stale timestamps.

const NOW = Date.parse('2026-11-28T15:00:00Z')
type Snap = Record<string, any>
const clone = (s: unknown): Snap => JSON.parse(JSON.stringify(s))
const quiet = () => clone(toSnapshot(evaluate(quietInput({ now: NOW }))))
const warned = () => clone(toSnapshot(evaluate(quietInput({ now: NOW, alerts: alerts([alert('Tornado Warning')]) }))))
const deps = () => createAssistantDeps({ fetch: ollamaDouble('valid'), now: () => NOW })
const brief = (snapshot: Snap) => createBriefing({ request: { type: 'summarize-region' }, snapshot }, deps())

describe('baseline: genuine engine snapshots are accepted', () => {
  it('quiet and warned snapshots produce a validated briefing', async () => {
    for (const s of [quiet(), warned()]) expect((await brief(s)).status).toBe(200)
  })
})

describe('fabricated or inconsistent snapshots are refused', () => {
  it('fabricated level: High with no supporting evidence', async () => {
    const s = quiet()
    s.domains.weather.level = 'high'
    expect((await brief(s)).status).toBe(422)
  })

  it('fabricated level: Low while its own evidence carries a warning', async () => {
    const s = warned()
    s.domains.weather.level = 'low'
    expect((await brief(s)).status).toBe(422)
  })

  it('modified evidence values are rendered only if consistent, and the level must still match the rules', async () => {
    const s = warned()
    s.domains.weather.evidence[0].rule.level = 'elevated'
    expect((await brief(s)).status).toBe(422)
  })

  it('unsupported rule identifiers', async () => {
    const s = warned()
    s.domains.weather.triggeredRuleIds = ['W-FAKE']
    s.domains.weather.evidence[0].rule.ruleId = 'W-FAKE'
    expect((await brief(s)).status).toBe(422)
  })

  it('contradictory provenance: snapshot says live, evidence says demonstration', async () => {
    const s = warned()
    s.domains.weather.evidence[0].origin = 'historical'
    expect((await brief(s)).status).toBe(409)
  })

  it('contradictory provenance: snapshot says demonstration, evidence is live', async () => {
    const s = warned()
    s.provenance = 'demonstration'
    expect((await brief(s)).status).toBe(409)
  })

  it('mixed live and demonstration information', async () => {
    const s = warned()
    s.provenance = 'mixed'
    expect((await brief(s)).status).toBe(409)
  })

  it('inconsistent source timestamps: product time after the evaluation time', async () => {
    const s = warned()
    s.domains.weather.evidence[0].productTime = new Date(NOW + 6 * 3600_000).toISOString()
    expect((await brief(s)).status).toBe(422)
  })

  it('evaluation time in the future', async () => {
    const s = quiet()
    s.evaluatedAt = new Date(NOW + 3600_000).toISOString()
    expect((await brief(s)).status).toBe(422)
  })

  it('stale snapshot: evaluated more than 30 minutes ago', async () => {
    const s = clone(toSnapshot(evaluate(quietInput({ now: NOW - 2 * 3600_000 }))))
    expect((await brief(s)).status).toBe(409)
  })
})

describe('what the backend cannot detect (documented limitation)', () => {
  it('a self-consistent fabrication is accepted: the backend does not re-check facts against NOAA', async () => {
    // Change the alert's event name and zones consistently. Nothing in the snapshot contradicts itself.
    const s = warned()
    const e = s.domains.weather.evidence[0]
    e.fact.event = 'Hurricane Warning'
    const r = await brief(s)
    expect(r.status).toBe(200)
    expect(JSON.stringify(r.view)).toContain('Hurricane Warning')
  })
})

describe('snapshot replacement during inference', () => {
  it('the briefing names the snapshot it was built from, so the browser can discard a mismatch', async () => {
    const a = warned()
    const r = await brief(a)
    const { snapshotIdOf } = await import('../../shared/assistant/context.ts')
    expect(r.view!.snapshotId).toBe(snapshotIdOf(a))
    expect(r.view!.snapshotId).not.toBe(snapshotIdOf(quiet()))
  })
})
