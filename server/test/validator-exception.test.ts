import { describe, expect, it, vi } from 'vitest'

// Even if the validator itself throws unexpectedly, the user gets the labelled fallback. The
// validator is replaced for this file only.
vi.mock('../../shared/assistant/contract.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../shared/assistant/contract.ts')>()
  return { ...real, validateSelection: () => { throw new TypeError('simulated validator bug') } }
})

const { createAssistantDeps, createBriefing } = await import('../src/assistant/service.ts')
const { evaluate } = await import('../../shared/intelligence/engine.ts')
const { toSnapshot } = await import('../../shared/intelligence/readApi.ts')
const { ollamaDouble } = await import('../../test/ollamaDouble.ts')
const { NOW, quietInput } = await import('../../test/intelInput.ts')

describe('unexpected validator exception', () => {
  it('gives the labelled fallback with no internal details, and releases the slot', async () => {
    const deps = createAssistantDeps({ fetch: ollamaDouble('valid'), now: () => NOW })
    const r = await createBriefing({ request: { type: 'summarize-region' }, snapshot: toSnapshot(evaluate(quietInput())) }, deps)
    expect(r).toMatchObject({ status: 200, view: { source: 'fallback', fallbackReason: 'The model output failed validation and was discarded.' } })
    expect(JSON.stringify(r.view)).not.toMatch(/simulated|TypeError/)
    expect(r.diagnostics?.rejectReasons).toEqual(['validation-error'])
    expect(deps.inFlight).toBe(false)
  })
})
