import { vi } from 'vitest'
import { createDeps, handle } from '../server/src/handler.ts'
import { recordedUpstreams, type UpstreamRoute } from './recordedUpstreams.ts'

// Test-only: route the app's same-origin /api/v1 requests into the real local
// API handler, whose upstream fetch replays recorded public-data fixtures.
// Exercises adapter -> local API -> source normaliser end to end, offline.

export { recordedUpstreams }

export function stubLocalApi(upstream: UpstreamRoute = recordedUpstreams(), now: () => number = Date.now) {
  const upstreamFetch = vi.fn(async (input: RequestInfo | URL) => upstream(String(input)))
  const deps = createDeps({ fetch: upstreamFetch as unknown as typeof fetch, now })
  const appFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    if (!path.startsWith('/api/')) throw new TypeError(`Unexpected request from the app: ${path}`)
    return handle(new Request(`http://127.0.0.1${path}`, { ...init, headers: { Host: '127.0.0.1' } }), deps)
  })
  vi.stubGlobal('fetch', appFetch)
  return { appFetch, upstreamFetch, deps }
}
