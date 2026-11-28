import { describe, expect, it } from 'vitest'
import { request as httpRequest } from 'node:http'
import { BLOCKED_CODE, blockedAttempts } from '../../test/networkGuard.ts'
import { OLLAMA_URL } from '../src/assistant/ollama.ts'
import { assistantStatus, createAssistantDeps, createBriefing } from '../src/assistant/service.ts'
import { evaluate } from '../../shared/intelligence/engine.ts'
import { toSnapshot } from '../../shared/intelligence/readApi.ts'
import { NOW, quietInput } from '../../test/intelInput.ts'

// Evidence that the automated suite cannot depend on local inference. The
// guard is installed for every test file by test/setup-dom.ts. These tests use
// the real fetch (no double): if Ollama were reachable they would get a
// version answer, and on a machine where Ollama is running they show it is not.

const causeCode = (e: unknown) => (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code

describe('test network guard', () => {
  it('refuses a real fetch to the Ollama endpoint before it connects', async () => {
    const before = blockedAttempts().length
    const err = await fetch(`${OLLAMA_URL}/api/version`).then(() => null, (e: unknown) => e)
    expect(causeCode(err)).toBe(BLOCKED_CODE)
    expect(blockedAttempts().slice(before)).toEqual([expect.objectContaining({ host: '127.0.0.1', port: 11434 })])
  })

  it('refuses Ollama through node:http and on any loopback alias', async () => {
    for (const host of ['127.0.0.1', 'localhost']) {
      const code = await new Promise<string | undefined>((resolve) => {
        const req = httpRequest({ host, port: 11434, path: '/api/tags' }, () => resolve('connected'))
        req.on('error', (e) => resolve((e as { code?: string }).code))
        req.end()
      })
      expect(code, host).toBe(BLOCKED_CODE)
    }
  })

  it('refuses non-loopback hosts without a DNS lookup', async () => {
    const err = await fetch('https://example.invalid/').then(() => null, (e: unknown) => e)
    expect(causeCode(err)).toBe(BLOCKED_CODE)
  })

  it('with the real fetch, the assistant reports Ollama unavailable and briefs deterministically', async () => {
    const deps = createAssistantDeps({ now: () => NOW })
    expect(await assistantStatus(deps)).toMatchObject({ available: false, ready: false })
    const r = await createBriefing({ request: { type: 'summarize-region' }, snapshot: toSnapshot(evaluate(quietInput())) }, deps)
    expect(r.status).toBe(200)
    expect(r.view).toMatchObject({ source: 'fallback' })
  })
})
