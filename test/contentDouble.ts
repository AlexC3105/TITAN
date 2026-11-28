// Test-only Ollama double that returns exactly the content (or envelope) it is given for /api/chat.
// Used to feed crafted model outputs through the real validation and rendering path.
export function contentDouble(next: () => { content?: string; envelope?: unknown }): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/api/version')) return json({ version: '0.0.0-test' })
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen3:8b' }] })
    if (!url.endsWith('/api/chat')) return new Response('not found', { status: 404 })
    const n = next()
    return json(n.envelope ?? { message: { role: 'assistant', content: n.content } })
  }) as typeof fetch
}
