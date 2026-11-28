// Client for the local Ollama service. The endpoint and model are fixed by the
// application: browsers cannot supply a URL, model, system prompt or tools.
// Only /api/version, /api/tags and /api/chat are ever called (no pull, delete,
// create or push).

export const OLLAMA_URL = 'http://127.0.0.1:11434'
export const ASSISTANT_MODEL = 'qwen3:8b'

export const OLLAMA_LIMITS = {
  timeoutMs: 45_000,
  statusTimeoutMs: 2_000,
  numCtx: 6_144,
  numPredict: 320,
  maxResponseBytes: 64_000,
} as const

export interface ChatStats {
  totalMs: number
  loadMs: number
  promptTokens: number | null
  outputTokens: number | null
  tokensPerSecond: number | null
}

export type ChatResult = { ok: true; content: string; stats: ChatStats } | { ok: false; reason: 'unavailable' | 'timeout' | 'cancelled' | 'http-error' | 'too-large' | 'invalid-envelope' }

async function readText(res: Response, max: number): Promise<string | null> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

export async function ollamaStatus(fetchImpl: typeof fetch, model = ASSISTANT_MODEL): Promise<{ available: boolean; version: string | null; modelInstalled: boolean }> {
  try {
    const signal = AbortSignal.timeout(OLLAMA_LIMITS.statusTimeoutMs)
    const v = await fetchImpl(`${OLLAMA_URL}/api/version`, { signal, redirect: 'error' })
    if (!v.ok) return { available: false, version: null, modelInstalled: false }
    const version = ((await v.json()) as { version?: unknown }).version
    const t = await fetchImpl(`${OLLAMA_URL}/api/tags`, { signal, redirect: 'error' })
    const models = t.ok ? (((await t.json()) as { models?: { name?: unknown }[] }).models ?? []) : []
    return { available: true, version: typeof version === 'string' ? version : null, modelInstalled: models.some((m) => m.name === model) }
  } catch {
    return { available: false, version: null, modelInstalled: false }
  }
}

export interface ChatOptions {
  signal?: AbortSignal
  model?: string
  seed?: number
  temperature?: number
  /** Server-side override of the chat timeout (tests only). Never taken from a browser request. */
  timeoutMs?: number
}

export async function ollamaChat(fetchImpl: typeof fetch, messages: { role: string; content: string }[], schema: Record<string, unknown>, opts: ChatOptions = {}): Promise<ChatResult> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? OLLAMA_LIMITS.timeoutMs)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  const started = Date.now()
  let res: Response
  try {
    res = await fetchImpl(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal,
      body: JSON.stringify({
        model: opts.model ?? ASSISTANT_MODEL,
        messages,
        format: schema,
        stream: false,
        think: false,
        keep_alive: '10m',
        options: { temperature: opts.temperature ?? 0, seed: opts.seed ?? 7, num_ctx: OLLAMA_LIMITS.numCtx, num_predict: OLLAMA_LIMITS.numPredict },
      }),
    })
  } catch {
    if (opts.signal?.aborted) return { ok: false, reason: 'cancelled' }
    return { ok: false, reason: timeout.aborted ? 'timeout' : 'unavailable' }
  }
  if (!res.ok) return { ok: false, reason: 'http-error' }
  let text: string | null
  try {
    text = await readText(res, OLLAMA_LIMITS.maxResponseBytes)
  } catch {
    return { ok: false, reason: opts.signal?.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'unavailable' }
  }
  if (text === null) return { ok: false, reason: 'too-large' }
  try {
    const j = JSON.parse(text) as { message?: { content?: unknown }; load_duration?: number; prompt_eval_count?: number; eval_count?: number; eval_duration?: number }
    if (typeof j.message?.content !== 'string') return { ok: false, reason: 'invalid-envelope' }
    return {
      ok: true,
      content: j.message.content,
      stats: {
        totalMs: Date.now() - started,
        loadMs: Math.round((j.load_duration ?? 0) / 1e6),
        promptTokens: j.prompt_eval_count ?? null,
        outputTokens: j.eval_count ?? null,
        tokensPerSecond: j.eval_count && j.eval_duration ? Math.round((j.eval_count / (j.eval_duration / 1e9)) * 10) / 10 : null,
      },
    }
  } catch {
    return { ok: false, reason: 'invalid-envelope' }
  }
}
