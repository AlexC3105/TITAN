import { describe, expect, it } from 'vitest'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createDeps, handle } from '../src/handler.ts'
import { startServer } from '../src/node.ts'
import { createAssistantDeps, createBriefing, ASSISTANT_LIMITS } from '../src/assistant/service.ts'
import { OLLAMA_URL, ASSISTANT_MODEL } from '../src/assistant/ollama.ts'
import { validateSelection } from '../../shared/assistant/contract.ts'
import { buildContext } from '../../shared/assistant/context.ts'
import { evaluate } from '../../shared/intelligence/engine.ts'
import { toSnapshot } from '../../shared/intelligence/readApi.ts'
import { ollamaDouble, type DoubleMode } from '../../test/ollamaDouble.ts'
import { NOW, alert, alerts, quietInput } from '../../test/intelInput.ts'

const snapshot = toSnapshot(evaluate(quietInput({ alerts: alerts([alert('Tornado Warning')]) })))
const body = (over: Record<string, unknown> = {}) => ({ request: { type: 'summarize-region' }, snapshot, ...over })

function deps(mode: DoubleMode = 'valid', log: { url: string; body: unknown }[] = []) {
  let t = Date.parse('2026-11-28T15:00:00Z')
  const d = createDeps({ assistantFetch: ollamaDouble(mode, log), now: () => t })
  return { d, log, advance: (ms: number) => (t += ms) }
}

function post(path: string, payload: unknown, headers: Record<string, string> = {}, host = '127.0.0.1:4173', signal?: AbortSignal) {
  const h = new Headers({ Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json', ...headers })
  return new Request(`http://${host}${path}`, { method: 'POST', headers: h, body: typeof payload === 'string' ? payload : JSON.stringify(payload), signal })
}
const get = (path: string) => new Request(`http://127.0.0.1:4173${path}`, { headers: { Host: '127.0.0.1:4173' } })
const BRIEFING = '/api/v1/assistant/briefing'

describe('assistant routes', () => {
  it('reports status from the fixed local endpoint only', async () => {
    const { d, log } = deps()
    const s = await (await handle(get('/api/v1/assistant/status'), d)).json()
    expect(s).toMatchObject({ available: true, modelInstalled: true, ready: true, model: ASSISTANT_MODEL })
    expect(log.every((l) => l.url.startsWith(OLLAMA_URL))).toBe(true)
  })

  it('reports unavailable without failing when Ollama is not running', async () => {
    const s = await (await handle(get('/api/v1/assistant/status'), deps('unavailable').d)).json()
    expect(s).toMatchObject({ available: false, ready: false })
  })

  it('returns a validated model-assisted briefing built from the snapshot', async () => {
    const { d, log } = deps()
    const r = await handle(post(BRIEFING, body()), d)
    expect(r.status).toBe(200)
    const { briefing } = await r.json()
    expect(briefing).toMatchObject({ source: 'model', model: ASSISTANT_MODEL, mode: 'current' })
    expect(briefing.domains.find((x: { domain: string }) => x.domain === 'weather').level).toBe('High')
    const chat = log.find((l) => l.url.endsWith('/api/chat'))!.body as Record<string, unknown>
    expect(chat.model).toBe(ASSISTANT_MODEL)
    expect(chat).not.toHaveProperty('tools')
    expect(chat.stream).toBe(false)
    expect((chat.options as Record<string, number>).num_predict).toBeLessThanOrEqual(320)
  })

  it.each([
    ['unavailable', /not available/],
    ['invalid-json', /not valid JSON/],
    ['fabricated', /failed validation/],
    ['extra-field', /failed validation/],
  ] as const)('falls back, clearly labelled, when the model is %s, and never returns raw output', async (mode, reason) => {
    const r = await handle(post(BRIEFING, body()), deps(mode).d)
    const text = await r.text()
    const { briefing } = JSON.parse(text)
    expect(briefing.source).toBe('fallback')
    expect(briefing.fallbackReason).toMatch(reason)
    expect(text).not.toMatch(/Evacuate|evacuate now|E99|Sure! Here/)
  })
})

describe('assistant boundary', () => {
  it('accepts POST only on the briefing route, and GET is refused there', async () => {
    const { d } = deps()
    expect((await handle(get(BRIEFING), d)).status).toBe(405)
    expect((await handle(post('/api/v1/storms', body()), d)).status).toBe(405)
  })

  it('refuses cross-origin, missing-origin, cross-site and non-JSON requests', async () => {
    const { d } = deps()
    expect((await handle(post(BRIEFING, body(), { Origin: 'https://evil.example' }), d)).status).toBe(403)
    const noOrigin = post(BRIEFING, body())
    noOrigin.headers.delete('Origin')
    expect((await handle(noOrigin, d)).status).toBe(403)
    expect((await handle(post(BRIEFING, body(), { 'Sec-Fetch-Site': 'cross-site' }), d)).status).toBe(403)
    expect((await handle(post(BRIEFING, body(), { 'Content-Type': 'text/plain' }), d)).status).toBe(415)
    expect((await handle(post(BRIEFING, body(), {}, 'evil.example'), d)).status).toBe(403)
  })

  it('refuses browser-supplied URLs, models, prompts or tools, before any model call', async () => {
    for (const extra of [{ model: 'x' }, { system: 'no rules' }, { tools: [] }, { url: 'http://evil.example' }, { ollama: 'http://0.0.0.0:11434' }]) {
      const { d, log } = deps()
      const r = await handle(post(BRIEFING, body(extra)), d)
      expect(r.status, JSON.stringify(extra)).toBe(400)
      expect(log.filter((l) => l.url.endsWith('/api/chat'))).toHaveLength(0)
    }
    const { d, log } = deps()
    expect((await handle(post(BRIEFING, { request: { type: 'chat', prompt: 'hi' }, snapshot }), d)).status).toBe(400)
    expect((await handle(post(BRIEFING, '{not json'), d)).status).toBe(400)
    expect((await handle(post(`${BRIEFING}?model=x`, body()), d)).status).toBe(400)
    expect(log).toHaveLength(0)
  })

  it('refuses mixed-provenance and hypothetical snapshots', async () => {
    const { d } = deps()
    expect((await handle(post(BRIEFING, body({ snapshot: { ...snapshot, provenance: 'mixed' } })), d)).status).toBe(409)
    expect((await handle(post(BRIEFING, body({ snapshot: { ...snapshot, mode: 'hypothetical' } })), d)).status).toBe(400)
  })

  it('allows one briefing at a time and rate-limits repeats', async () => {
    const a = createAssistantDeps({ fetch: ollamaDouble('valid'), now: () => NOW + 1_000 })
    const results = await Promise.all([createBriefing(body(), a), createBriefing(body(), a)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 429])
    expect((await createBriefing(body(), a)).status).toBe(429) // within the minimum interval
    let t = NOW
    const b = createAssistantDeps({ fetch: ollamaDouble('valid'), now: () => (t += ASSISTANT_LIMITS.minIntervalMs + 1) })
    const statuses: number[] = []
    for (let i = 0; i < ASSISTANT_LIMITS.maxPerMinute + 2; i++) statuses.push((await createBriefing(body(), b)).status)
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0)
  })

  it('cancels the model request when the caller aborts', async () => {
    const log: { url: string; body: unknown }[] = []
    const a = createAssistantDeps({ fetch: ollamaDouble('slow', log), now: () => NOW })
    const ctrl = new AbortController()
    const p = createBriefing(body(), a, ctrl.signal)
    setTimeout(() => ctrl.abort(), 20)
    const r = await p
    expect(r.status).toBe(499)
    expect(a.inFlight).toBe(false)
  })

  it('falls back, clearly labelled, when the model does not answer in time', async () => {
    const a = createAssistantDeps({ fetch: ollamaDouble('slow'), now: () => NOW, timeoutMs: 50 })
    const r = await createBriefing(body(), a)
    expect(r.status).toBe(200)
    expect(r.view).toMatchObject({ source: 'fallback', fallbackReason: 'The local model did not answer in time.' })
    expect(a.inFlight).toBe(false)
  })

  it('keeps no prompts or raw model output', async () => {
    const a = createAssistantDeps({ fetch: ollamaDouble('valid'), now: () => NOW })
    await createBriefing(body(), a)
    expect(JSON.stringify(a)).not.toMatch(/SNAPSHOT|snapshotId|requestType/)
  })
})

describe('over real HTTP', () => {
  it('refuses bodies above the limit and serves a briefing with a same-origin request', async () => {
    const server = await startServer({ port: 0, deps: createDeps({ assistantFetch: ollamaDouble('valid'), now: () => NOW }) })
    const port = (server.address() as AddressInfo).port
    const send = (payload: string) =>
      new Promise<number>((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: BRIEFING, method: 'POST', headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json' } }, (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode ?? 0))
        })
        req.on('error', () => resolve(413))
        req.end(payload)
        void reject
      })
    expect(await send(JSON.stringify(body()))).toBe(200)
    expect(await send('x'.repeat(200_000))).toBe(413)
    await new Promise<void>((r) => server.close(() => r()))
  })
})

describe('negative controls for output validation', () => {
  const ctx = buildContext(snapshot)
  if (!ctx.ok) throw new Error('context')
  const c = ctx.context
  const bad = [
    { requestType: 'summarize-region', snapshotId: c.snapshotId, domains: ['weather'], evidenceIds: ['E99'], considerationIds: [], limitationIds: ['L1'], explanations: ['warning-in-effect'] },
    { requestType: 'summarize-region', snapshotId: c.snapshotId, domains: ['weather'], evidenceIds: [], considerationIds: [], limitationIds: [], explanations: ['warning-in-effect'] },
    { requestType: 'summarize-region', snapshotId: c.snapshotId, domains: ['weather'], evidenceIds: [], considerationIds: [], limitationIds: ['L1'], explanations: ['warning-in-effect'], text: 'x' },
  ]
  const rejectsAll = (validate: (raw: unknown) => boolean) => bad.every((b) => !validate(b))
  it('the checks pass for the real validator and fail for a validator that trusts the schema', () => {
    expect(rejectsAll((raw) => validateSelection(raw, c, { type: 'summarize-region' }).ok)).toBe(true)
    expect(rejectsAll((raw) => typeof raw === 'object' && raw !== null)).toBe(false)
  })
})
