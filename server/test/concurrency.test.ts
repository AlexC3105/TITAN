import { describe, expect, it } from 'vitest'
import { createDeps, handle } from '../src/handler.ts'
import { evaluate } from '../../shared/intelligence/engine.ts'
import { toSnapshot } from '../../shared/intelligence/readApi.ts'
import { snapshotIdOf } from '../../shared/assistant/context.ts'
import { ollamaDouble } from '../../test/ollamaDouble.ts'
import { NOW, alert, alerts, quietInput } from '../../test/intelInput.ts'

// One briefing at a time is intentional protection of local hardware. A second request gets an
// understandable 429 and cannot change the first request's result.

const host = '127.0.0.1:4173'
const req = (snapshot: unknown) =>
  new Request(`http://${host}/api/v1/assistant/briefing`, { method: 'POST', headers: { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ request: { type: 'summarize-region' }, snapshot }) })

describe('one briefing at a time', () => {
  it('the concurrent request is refused with a clear message and the first result is unaffected', async () => {
    let t = NOW
    const d = createDeps({ assistantFetch: ollamaDouble('valid'), now: () => t })
    const a = toSnapshot(evaluate(quietInput({ alerts: alerts([alert('Tornado Warning')]) })))
    const b = toSnapshot(evaluate(quietInput()))
    const [ra, rb] = await Promise.all([handle(req(a), d), handle(req(b), d)])
    expect(ra.status).toBe(200)
    const briefA = (await ra.json()).briefing
    expect(briefA.snapshotId).toBe(snapshotIdOf(a))
    expect(briefA.domains.find((x: { domain: string }) => x.domain === 'weather').level).toBe('High')
    expect(rb.status).toBe(429)
    expect(await rb.json()).toEqual({ error: 'busy', message: 'A briefing is already being generated' })
    t += 3_000
    const rc = await handle(req(b), d)
    expect(rc.status).toBe(200)
    expect((await rc.json()).briefing.snapshotId).toBe(snapshotIdOf(b))
  })
})
