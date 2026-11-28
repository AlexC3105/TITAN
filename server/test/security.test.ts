import { describe, expect, it } from 'vitest'
import { handle, hostAllowed } from '../src/handler.ts'
import { ALLOWED_HOSTS, fetchUpstreamJson, isAllowedUpstream, MAX_JSON_BYTES } from '../src/upstream.ts'
import { body as readBody, get, setup, upstreamJson } from './helpers.ts'

describe('local API security boundaries', () => {
  it('refuses requests addressed to a non-loopback host name (DNS rebinding)', async () => {
    const { deps, fetch } = setup()
    for (const host of ['evil.example', 'evil.example:4173', '192.168.1.20:4173', 'localhost.evil.example']) {
      const res = await handle(get('/api/v1/storms', { host }), deps)
      expect(res.status, host).toBe(403)
    }
    expect(fetch).not.toHaveBeenCalled()
    expect(hostAllowed('localhost:5173', ['localhost'])).toBe(true)
    expect(hostAllowed('[::1]:5173', ['[::1]'])).toBe(true)
    expect(hostAllowed(null, ['localhost'])).toBe(false)
  })

  it('answers GET only, and sends no CORS headers', async () => {
    const { deps } = setup(() => upstreamJson({ activeStorms: [] }))
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
      const res = await handle(get('/api/v1/storms', { method }), deps)
      expect(res.status, method).toBe(405)
      expect(res.headers.get('Allow')).toBe('GET')
    }
    const ok = await handle(get('/api/v1/storms', { headers: { Origin: 'https://evil.example' } }), deps)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(ok.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(ok.headers.get('Cache-Control')).toBe('no-store')
  })

  it('accepts no query parameters, so clients cannot steer upstream requests', async () => {
    const { deps, fetch } = setup()
    for (const q of ['?url=https://evil.example', '?station=KXYZ', '?bbox=1,2,3,4', '?region=miami']) {
      const res = await handle(get(`/api/v1/regions/tampa-bay/observation${q}`), deps)
      expect(res.status, q).toBe(400)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('serves only configured regions and known feeds', async () => {
    const { deps, fetch } = setup()
    expect((await handle(get('/api/v1/regions/miami/alerts'), deps)).status).toBe(404)
    expect((await handle(get('/api/v1/regions/tampa-bay/flights'), deps)).status).toBe(404)
    expect((await handle(get('/api/v1/regions/tampa-bay/__proto__'), deps)).status).toBe(404)
    expect((await handle(get('/api/v1/regions/tampa-bay/constructor'), deps)).status).toBe(404)
    expect((await handle(get('/api/v1/../../etc/passwd'), deps)).status).toBe(404)
    expect((await handle(get('/api/v2/storms'), deps)).status).toBe(404)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports health without contacting any upstream', async () => {
    const { deps, fetch } = setup()
    const res = await handle(get('/api/v1/health'), deps)
    expect(await readBody(res)).toEqual({ ok: true, regions: [{ id: 'tampa-bay', name: 'Tampa Bay, FL' }] })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('upstream allowlist and limits', () => {
  it('allows only https on the official hosts, without credentials or custom ports', () => {
    expect([...ALLOWED_HOSTS].sort()).toEqual(
      ['api.tidesandcurrents.noaa.gov', 'api.weather.gov', 'aviationweather.gov', 'opengeo.ncep.noaa.gov', 'www.nhc.noaa.gov'].sort(),
    )
    expect(isAllowedUpstream('https://api.weather.gov/alerts/active?area=FL')).toBe(true)
    for (const bad of [
      'http://api.weather.gov/x',
      'https://api.weather.gov:8443/x',
      'https://user:pw@api.weather.gov/x',
      'https://api.weather.gov.evil.example/x',
      'https://evil.example/?https://api.weather.gov',
      'file:///etc/passwd',
      'not a url',
    ]) {
      expect(isAllowedUpstream(bad), bad).toBe(false)
    }
  })

  it('never calls fetch for a disallowed URL', async () => {
    const { fetch } = setup()
    const r = await fetchUpstreamJson('https://evil.example/data.json', fetch as unknown as typeof globalThis.fetch)
    expect(r).toEqual({ ok: false, kind: 'not_allowed' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses redirects, so an allowed host cannot bounce a request elsewhere', async () => {
    const { fetch } = setup(() => upstreamJson({}))
    await fetchUpstreamJson('https://api.weather.gov/x', fetch as unknown as typeof globalThis.fetch)
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].redirect).toBe('error')
  })

  it('rejects oversized bodies by Content-Length and while streaming', async () => {
    const big = 'x'.repeat(MAX_JSON_BYTES + 10)
    const declared = setup(() => new Response('{}', { headers: { 'Content-Length': String(MAX_JSON_BYTES + 1) } }))
    expect(await fetchUpstreamJson('https://api.weather.gov/x', declared.fetch as unknown as typeof globalThis.fetch)).toEqual({ ok: false, kind: 'too_large' })
    const streamed = setup(
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(big))
              c.close()
            },
          }),
        ),
    )
    expect(await fetchUpstreamJson('https://api.weather.gov/x', streamed.fetch as unknown as typeof globalThis.fetch)).toEqual({ ok: false, kind: 'too_large' })
  })

  it('maps timeouts, network errors, HTTP errors and malformed JSON to distinct failures', async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })), 'timeout'],
      [() => Promise.reject(new TypeError('fetch failed')), 'network'],
      [() => upstreamJson({}, 500), 'http'],
      [() => new Response('<html>'), 'invalid'],
      [() => upstreamJson({}, 429, { 'Retry-After': '120' }), 'rate_limited'],
      [() => upstreamJson({}, 503), 'unavailable'],
    ]
    for (const [route, kind] of cases) {
      const { fetch } = setup(route)
      const r = await fetchUpstreamJson('https://api.weather.gov/x', fetch as unknown as typeof globalThis.fetch)
      expect(r, kind).toMatchObject({ ok: false, kind })
    }
  })
})
