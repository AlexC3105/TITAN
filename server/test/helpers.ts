import { vi } from 'vitest'
import { createDeps } from '../src/handler.ts'

export const T0 = Date.parse('2026-11-28T03:00:00Z')

export function upstreamJson(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

export function upstreamText(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/xml' } })
}

/** Deps with a fake clock and a stubbed upstream fetch. */
export function setup(route: (url: string) => Response | Promise<Response> = () => upstreamJson({}, 404)) {
  let t = T0
  const fetch = vi.fn(async (input: RequestInfo | URL) => route(String(input)))
  const deps = createDeps({ fetch: fetch as unknown as typeof globalThis.fetch, now: () => t })
  return { deps, fetch, advance: (ms: number) => (t += ms), now: () => t }
}

export function get(path: string, init: RequestInit & { host?: string } = {}): Request {
  const headers = new Headers(init.headers)
  headers.set('Host', init.host ?? '127.0.0.1:4173')
  return new Request(`http://${init.host ?? '127.0.0.1:4173'}${path}`, { ...init, headers })
}

export async function body(res: Response): Promise<any> {
  return res.json()
}
