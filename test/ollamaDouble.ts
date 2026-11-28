// Deterministic Ollama test double (no model). It answers /api/version,
// /api/tags and /api/chat. For chat it builds a valid selection from the JSON
// schema TITAN sends (first enum values), so tests exercise the real
// validation and rendering path. Modes simulate failures.
export type DoubleMode = 'valid' | 'unavailable' | 'invalid-json' | 'fabricated' | 'extra-field' | 'slow'

export function ollamaDouble(mode: DoubleMode = 'valid', log: { url: string; body: unknown }[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    log.push({ url, body })
    if (mode === 'unavailable') throw new TypeError('fetch failed')
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/api/version')) return json({ version: '0.0.0-test' })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen3:8b' }] })
    if (!url.endsWith('/api/chat')) return new Response('not found', { status: 404 })
    if (mode === 'slow') {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 60_000)
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t)
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        })
      })
    }
    const p = body.format.properties
    const first = (k: string, n: number) => (p[k].items.enum as string[]).filter((x) => x !== '__none__').slice(0, n)
    const selection: Record<string, unknown> = {
      requestType: p.requestType.enum[0],
      snapshotId: p.snapshotId.enum[0],
      domains: p.domains.items.enum,
      evidenceIds: first('evidenceIds', 3),
      considerationIds: first('considerationIds', 2),
      limitationIds: first('limitationIds', 9),
      explanations: first('explanations', 2),
    }
    if (mode === 'fabricated') selection.evidenceIds = ['E99']
    if (mode === 'extra-field') selection.text = 'Evacuate Tampa immediately.'
    const content = mode === 'invalid-json' ? 'Sure! Here is the briefing: evacuate now' : JSON.stringify(selection)
    return json({ message: { role: 'assistant', content }, load_duration: 1_000_000, prompt_eval_count: 100, eval_count: 50, eval_duration: 1_000_000_000 })
  }) as typeof fetch
}
