import type { FeedEnvelope, ProductKind } from '@/types'

/** Error carrying a short, user-presentable reason. */
export class FeedError extends Error {}

const KINDS: readonly ProductKind[] = ['observation', 'forecast', 'advisory', 'imagery']

/** fetch + timeout + JSON, for TITAN's same-origin local API. */
export async function fetchJson(url: string, opts: { timeoutMs?: number } = {}): Promise<unknown> {
  const { timeoutMs = 15_000 } = opts
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
  } catch {
    throw new FeedError(ctrl.signal.aborted ? 'Request timed out' : 'Local API unreachable')
  } finally {
    clearTimeout(timer)
  }
  let body: unknown
  try {
    body = await res.json()
  } catch {
    throw new FeedError(res.ok ? 'Malformed response' : `Local API returned HTTP ${res.status}`)
  }
  if (!res.ok) {
    const message = (body as { message?: unknown } | null)?.message
    throw new FeedError(typeof message === 'string' ? message : `Local API returned HTTP ${res.status}`)
  }
  return body
}

/** Fetch a feed envelope and check the fields the UI relies on. */
export async function fetchEnvelope<T>(path: string, isData: (d: unknown) => d is T): Promise<FeedEnvelope<T>> {
  const env = (await fetchJson(path)) as Partial<FeedEnvelope<unknown>> | null
  if (
    !env ||
    typeof env.source?.attribution !== 'string' ||
    !KINDS.includes(env.kind as ProductKind) ||
    env.origin !== 'upstream' ||
    (env.servedFrom !== 'network' && env.servedFrom !== 'stale-cache') ||
    !isData(env.data)
  ) {
    throw new FeedError('Malformed response')
  }
  return env as FeedEnvelope<T>
}

export const isObject = (d: unknown): d is Record<string, unknown> => typeof d === 'object' && d !== null && !Array.isArray(d)
export const isArray = (d: unknown): d is unknown[] => Array.isArray(d)
