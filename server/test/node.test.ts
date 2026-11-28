import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { CSP, resolveStatic, startServer } from '../src/node.ts'
import { createDeps } from '../src/handler.ts'

// Real HTTP against the standalone server on an ephemeral loopback port.
// Upstream fetch is stubbed: nothing leaves the machine.

const root = mkdtempSync(path.join(os.tmpdir(), 'titan-static-'))
mkdirSync(path.join(root, 'assets'))
writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>TITAN</title>')
writeFileSync(path.join(root, 'assets', 'app.js'), 'console.log(1)')
writeFileSync(path.join(root, 'assets', 'worker.mjs'), 'self.onmessage = () => {}')
writeFileSync(path.join(root, '.env'), 'SHOULD_NEVER_BE_SERVED=1')
const secret = path.join(path.dirname(root), `titan-outside-${process.pid}.txt`)
writeFileSync(secret, 'outside the static root')

let server: Server
let port: number

beforeAll(async () => {
  const deps = createDeps({ fetch: (async () => new Response('{}', { status: 404 })) as typeof fetch })
  server = await startServer({ port: 0, staticRoot: root, deps })
  port = (server.address() as AddressInfo).port
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

function call(pathname: string, opts: { host?: string; method?: string } = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: pathname, method: opts.method ?? 'GET', headers: { Host: opts.host ?? `127.0.0.1:${port}` } }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

describe('standalone local server', () => {
  it('listens on the IPv4 loopback address only', () => {
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1')
  })

  it('serves the app with a Content Security Policy and security headers', async () => {
    const res = await call('/')
    expect(res.status).toBe(200)
    expect(res.body).toContain('<title>TITAN</title>')
    expect(res.headers['content-security-policy']).toBe(CSP)
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['referrer-policy']).toBe('no-referrer')
    expect(CSP).toContain("default-src 'self'")
    expect(CSP).not.toMatch(/script-src[^;]*unsafe/)
  })

  it('falls back to index.html for app routes, but 404s unknown files', async () => {
    expect((await call('/world')).body).toContain('<title>TITAN</title>')
    expect((await call('/assets/missing.js')).status).toBe(404)
    expect((await call('/assets/app.js')).headers['content-type']).toMatch(/text\/javascript/)
    // MapLibre's module worker is refused by browsers unless served as JavaScript.
    expect((await call('/assets/worker.mjs')).headers['content-type']).toMatch(/text\/javascript/)
  })

  it('never serves files outside the static root or dot-files', async () => {
    for (const p of ['/../' + path.basename(secret), '/%2e%2e/' + path.basename(secret), '/.env', '/assets/../.env', '/%2e%65nv']) {
      const res = await call(p)
      expect(res.body, p).not.toContain('outside the static root')
      expect(res.body, p).not.toContain('SHOULD_NEVER_BE_SERVED')
    }
    expect(resolveStatic(root, '/../etc/passwd')).toBe(path.join(root, 'etc', 'passwd'))
    expect(resolveStatic(root, '/.env')).toBeNull()
    expect(resolveStatic(root, '/a%00b')).toBeNull()
    expect(resolveStatic(root, '/%E0%A4%A')).toBeNull()
  })

  it('routes /api/v1 to the API, including the loopback Host check', async () => {
    const health = await call('/api/v1/health')
    expect(health.status).toBe(200)
    expect(JSON.parse(health.body)).toMatchObject({ ok: true })
    expect((await call('/api/v1/health', { host: 'attacker.example' })).status).toBe(403)
  })

  it('refuses methods other than GET and HEAD for static files', async () => {
    expect((await call('/', { method: 'POST' })).status).toBe(405)
  })
})

describe('Content Security Policy on every production-build server', () => {
  it('vite preview sends the same policy as npm start (the dev server has none, by design)', async () => {
    const config = (await import('../../vite.config.ts')).default as { preview?: { headers?: Record<string, string> }; server?: { headers?: unknown } }
    expect(config.preview?.headers?.['Content-Security-Policy']).toBe(CSP)
    expect(config.server?.headers).toBeUndefined()
  })
})

describe('static asset compression and caching', () => {
  const big = 'export const x = "' + 'TITAN '.repeat(4000) + '"\n'
  writeFileSync(path.join(root, 'assets', 'big-abc123.js'), big)

  function raw(pathname: string, encoding: string): Promise<{ headers: Record<string, string | string[] | undefined>; body: Buffer }> {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: pathname, headers: { Host: `127.0.0.1:${port}`, 'Accept-Encoding': encoding } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }))
      })
      req.on('error', reject)
      req.end()
    })
  }

  it('serves Brotli or gzip when accepted, identical after decoding, and plain otherwise', async () => {
    const { brotliDecompressSync, gunzipSync } = await import('node:zlib')
    const br = await raw('/assets/big-abc123.js', 'gzip, deflate, br')
    expect(br.headers['content-encoding']).toBe('br')
    expect(br.headers.vary).toBe('Accept-Encoding')
    expect(br.body.length).toBeLessThan(big.length / 10)
    expect(brotliDecompressSync(br.body).toString()).toBe(big)
    const gz = await raw('/assets/big-abc123.js', 'gzip')
    expect(gz.headers['content-encoding']).toBe('gzip')
    expect(gunzipSync(gz.body).toString()).toBe(big)
    const plain = await raw('/assets/big-abc123.js', 'identity')
    expect(plain.headers['content-encoding']).toBeUndefined()
    expect(plain.body.toString()).toBe(big)
  })

  it('caches hashed assets for a year, and always revalidates the page', async () => {
    expect((await call('/assets/big-abc123.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect((await call('/')).headers['cache-control']).toBe('no-cache')
  })
})
