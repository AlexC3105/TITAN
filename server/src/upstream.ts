// The only place the local backend makes outbound requests. Every URL must be
// https on an allowlisted official host; clients never supply URLs. Requests
// have a timeout and a hard response-size limit, and rate-limit responses are
// reported distinctly so callers can back off.

export const UPSTREAM_TIMEOUT_MS = 8_000
export const MAX_JSON_BYTES = 2_000_000
export const USER_AGENT = 'TITAN-Ops-Monitor/0.2 (local decision-support prototype)'

export const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'api.weather.gov',
  'www.nhc.noaa.gov',
  'aviationweather.gov',
  'api.tidesandcurrents.noaa.gov',
  'opengeo.ncep.noaa.gov',
])

export type UpstreamFailure = 'timeout' | 'rate_limited' | 'unavailable' | 'http' | 'network' | 'invalid' | 'too_large' | 'not_allowed'

export type Upstream<T> = { ok: true; body: T } | { ok: false; kind: UpstreamFailure; status?: number; retryAfterMs?: number }

/** True only for plain https URLs on an allowlisted host with no credentials or custom port. */
export function isAllowedUpstream(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  return url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === '' && ALLOWED_HOSTS.has(url.hostname)
}

/** Retry-After in ms (seconds or HTTP date), bounded to [1 s, 1 h]. */
export function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (!value) return undefined
  const secs = Number(value)
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(value) - now
  return Number.isFinite(ms) ? Math.min(3_600_000, Math.max(1_000, ms)) : undefined
}

/** Read a body, aborting as soon as it exceeds maxBytes (also when no Content-Length is sent). */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('Content-Length'))
  if (Number.isFinite(declared) && declared > maxBytes) return null
  if (!res.body) return new Uint8Array()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.byteLength
  }
  return out
}

export interface FetchOptions {
  accept?: string
  maxBytes?: number
  timeoutMs?: number
  now?: () => number
}

export async function fetchUpstreamBytes(url: string, fetchImpl: typeof fetch, opts: FetchOptions = {}): Promise<Upstream<Uint8Array>> {
  if (!isAllowedUpstream(url)) return { ok: false, kind: 'not_allowed' }
  const now = opts.now ?? Date.now
  let res: Response
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, ...(opts.accept ? { Accept: opts.accept } : {}) },
      redirect: 'error',
      signal: AbortSignal.timeout(opts.timeoutMs ?? UPSTREAM_TIMEOUT_MS),
    })
  } catch (err) {
    const name = (err as { name?: string } | null)?.name
    return { ok: false, kind: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' }
  }
  if (res.status === 429 || res.status === 503) {
    const kind = res.status === 429 ? 'rate_limited' : 'unavailable'
    return { ok: false, kind, status: res.status, retryAfterMs: parseRetryAfter(res.headers.get('Retry-After'), now()) }
  }
  if (!res.ok) return { ok: false, kind: 'http', status: res.status }
  try {
    const bytes = await readCapped(res, opts.maxBytes ?? MAX_JSON_BYTES)
    return bytes === null ? { ok: false, kind: 'too_large' } : { ok: true, body: bytes }
  } catch (err) {
    const name = (err as { name?: string } | null)?.name
    return { ok: false, kind: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' }
  }
}

export async function fetchUpstreamText(url: string, fetchImpl: typeof fetch, opts: FetchOptions = {}): Promise<Upstream<string>> {
  const r = await fetchUpstreamBytes(url, fetchImpl, opts)
  return r.ok ? { ok: true, body: new TextDecoder().decode(r.body) } : r
}

export async function fetchUpstreamJson(url: string, fetchImpl: typeof fetch, opts: FetchOptions = {}): Promise<Upstream<unknown>> {
  const r = await fetchUpstreamText(url, fetchImpl, { accept: 'application/json', ...opts })
  if (!r.ok) return r
  try {
    return { ok: true, body: JSON.parse(r.body) }
  } catch {
    return { ok: false, kind: 'invalid' }
  }
}
