import { describe, expect, it } from 'vitest'
import { createDeps, handle } from '../src/handler.ts'
import { createAssistantDeps, createBriefing } from '../src/assistant/service.ts'
import { buildContext } from '../../shared/assistant/context.ts'
import { evaluate } from '../../shared/intelligence/engine.ts'
import { toSnapshot } from '../../shared/intelligence/readApi.ts'
import { contentDouble } from '../../test/contentDouble.ts'
import { NOW, alert, alerts, quietInput } from '../../test/intelInput.ts'

// Malformed or unauthorized model output never causes an uncaught error. Every case must give the
// labelled deterministic fallback, and no raw model text may appear in the response.

const snapshot = toSnapshot(evaluate(quietInput({ alerts: alerts([alert('Tornado Warning')]) })))
const ctx = buildContext(snapshot, { now: NOW })
if (!ctx.ok) throw new Error('context')
const c = ctx.context
const good = {
  requestType: 'summarize-region',
  snapshotId: c.snapshotId,
  domains: ['weather', 'coastal', 'aviation'],
  evidenceIds: [c.evidence[0].id],
  considerationIds: [],
  limitationIds: c.limitations.filter((l) => l.mandatory).map((l) => l.id),
  explanations: ['warning-in-effect'],
}
const MARK = 'INJECTED-MODEL-TEXT'
const body = { request: { type: 'summarize-region' }, snapshot }

const CASES: [string, unknown][] = [
  ['unknown domain identifier', { ...good, domains: ['weather', 'High'] }],
  ['domain value only unknown', { ...good, domains: [MARK] }],
  ['null domain value', { ...good, domains: ['weather', null] }],
  ['domains null', { ...good, domains: null }],
  ['domains missing', (({ domains: _d, ...rest }) => rest)(good)],
  ['domains as a string', { ...good, domains: 'weather' }],
  ['domains as an object', { ...good, domains: { weather: true } }],
  ['number in evidence ids', { ...good, evidenceIds: [1] }],
  ['nested array in explanations', { ...good, explanations: [['warning-in-effect']] }],
  ['nested object in limitations', { ...good, limitationIds: [{ id: 'L1', text: MARK }] }],
  ['whole selection nested', { selection: good }],
  ['snapshot id as object', { ...good, snapshotId: { id: c.snapshotId } }],
  ['request type as array', { ...good, requestType: ['summarize-region'] }],
  ['empty object', {}],
  ['null', null],
  ['number', 42],
  ['string', MARK],
]

describe('malformed model output gives the labelled fallback, never an error', () => {
  it.each(CASES)('%s', async (_name, output) => {
    const deps = createAssistantDeps({ fetch: contentDouble(() => ({ content: JSON.stringify(output) })), now: () => NOW })
    const r = await createBriefing(body, deps)
    expect(r.status).toBe(200)
    expect(r.view).toMatchObject({ source: 'fallback' })
    expect(r.view!.fallbackReason).toMatch(/failed validation|not valid JSON/)
    expect(JSON.stringify(r.view)).not.toContain(MARK)
    expect(deps.inFlight).toBe(false)
  })

  it.each([
    ['prose', `${MARK} Here is the briefing`],
    ['truncated JSON', JSON.stringify(good).slice(0, 40)],
    ['empty string', ''],
  ])('malformed response text: %s', async (_name, content) => {
    const r = await createBriefing(body, createAssistantDeps({ fetch: contentDouble(() => ({ content })), now: () => NOW }))
    expect(r).toMatchObject({ status: 200, view: { source: 'fallback', fallbackReason: 'The model output was not valid JSON.' } })
    expect(JSON.stringify(r.view)).not.toContain(MARK)
  })

  it('malformed envelopes (content not a string, tool calls)', async () => {
    for (const envelope of [{ message: { content: { text: MARK } } }, { message: { role: 'assistant', tool_calls: [{ function: { name: MARK } }] } }]) {
      const r = await createBriefing(body, createAssistantDeps({ fetch: contentDouble(() => ({ envelope })), now: () => NOW }))
      expect(r.view?.source).toBe('fallback')
      expect(JSON.stringify(r.view)).not.toContain(MARK)
    }
  })

  it('recovers after rejected responses: the next valid response is model-assisted', async () => {
    const outputs = [{ ...good, domains: ['weather', 'High'] }, { ...good, evidenceIds: ['E99'] }, good]
    let t = NOW
    const deps = createAssistantDeps({ fetch: contentDouble(() => ({ content: JSON.stringify(outputs.shift()) })), now: () => (t += 3_000) })
    const sources = []
    for (let i = 0; i < 3; i++) sources.push((await createBriefing(body, deps)).view?.source)
    expect(sources).toEqual(['fallback', 'fallback', 'model'])
  })

  it('over HTTP: an unknown domain from the model returns 200 with the fallback, never a 500', async () => {
    const d = createDeps({ assistantFetch: contentDouble(() => ({ content: JSON.stringify({ ...good, domains: ['weather', 'High'] }) })), now: () => NOW })
    const host = '127.0.0.1:4173'
    const r = await handle(new Request(`http://${host}/api/v1/assistant/briefing`, { method: 'POST', headers: { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), d)
    expect(r.status).toBe(200)
    const text = await r.text()
    expect(JSON.parse(text).briefing).toMatchObject({ source: 'fallback', fallbackReason: 'The model output failed validation and was discarded.' })
    expect(text).not.toMatch(/TypeError|stack|internal_error/)
  })
})
