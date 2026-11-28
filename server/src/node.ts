import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib'
import { API_PREFIX, createDeps, handle, type Deps } from './handler.ts'

// Node adapters for the local API: a Connect-style middleware (used by the Vite
// dev and preview servers) and a small standalone server that also serves the
// built app from dist/. Both bind to loopback by default.

export const DEFAULT_HOST = '127.0.0.1'

/** Content Security Policy for the built app: only the official tile and radar hosts are contacted directly. */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://basemap.nationalmap.gov https://opengeo.ncep.noaa.gov https://tiles.openfreemap.org",
  "connect-src 'self' https://tiles.openfreemap.org https://opengeo.ncep.noaa.gov",
  "worker-src 'self' blob:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ')

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
}

/** Request bodies are accepted only on the assistant POST route, and only up to this size. */
export const MAX_BODY_BYTES = 96_000

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (c: Buffer) => {
      total += c.length
      if (total > MAX_BODY_BYTES) {
        reject(new BodyTooLarge())
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function toRequest(req: IncomingMessage, signal: AbortSignal): Promise<Request> {
  const host = req.headers.host ?? 'invalid.invalid'
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers.set(k, v)
  }
  const body = req.method === 'POST' && req.url === `${API_PREFIX}/assistant/briefing` ? await readBody(req) : undefined
  return new Request(`http://${host}${req.url ?? '/'}`, { method: req.method, headers, signal, ...(body ? { body: new Uint8Array(body) } : {}) })
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = { ...SECURITY_HEADERS }
  response.headers.forEach((v, k) => (headers[k] = v))
  res.writeHead(response.status, headers)
  res.end(Buffer.from(await response.arrayBuffer()))
}

/** Connect-style middleware: answers /api/v1/*, passes everything else on. */
export function apiMiddleware(deps: Deps = createDeps()) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith(`${API_PREFIX}/`) && req.url !== API_PREFIX) return next()
    // If the browser goes away (cancel, navigation), abort the work, including a local model request.
    const ctrl = new AbortController()
    res.on('close', () => {
      if (!res.writableEnded) ctrl.abort()
    })
    toRequest(req, ctrl.signal)
      .then((r) => handle(r, deps))
      .then((r) => (ctrl.signal.aborted ? undefined : send(res, r)))
      .catch((err) => {
        if (res.headersSent || ctrl.signal.aborted) return
        const tooLarge = err instanceof BodyTooLarge
        res.writeHead(tooLarge ? 413 : 500, { 'Content-Type': 'application/json', ...SECURITY_HEADERS })
        res.end(JSON.stringify(tooLarge ? { error: 'too_large', message: 'Request too large' } : { error: 'internal_error', message: 'Unexpected server error' }))
      })
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

/**
 * Resolve a URL path to a file inside root, or null. Rejects traversal,
 * encoded separators, NUL bytes and dot-files.
 */
export function resolveStatic(root: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0])
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null
  const rel = path.posix.normalize(decoded).replace(/^\/+/, '')
  if (rel.split('/').some((seg) => seg.startsWith('.'))) return null
  const full = path.resolve(root, rel)
  const base = path.resolve(root)
  return full === base || full.startsWith(base + path.sep) ? full : null
}

async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', ...SECURITY_HEADERS })
    res.end()
    return
  }
  let file = resolveStatic(root, req.url ?? '/')
  let isFile = false
  if (file) {
    try {
      isFile = (await stat(file)).isFile()
    } catch {
      isFile = false
    }
  }
  // Single-page app: unknown paths without an extension get index.html.
  if (!isFile) {
    if (file && path.extname(file) !== '') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
      res.end('Not found')
      return
    }
    file = path.join(root, 'index.html')
  }
  const raw = await readFile(file as string)
  const ext = path.extname(file as string)
  const { body, encoding } = compressed(file as string, ext, raw, String(req.headers['accept-encoding'] ?? ''))
  res.writeHead(200, {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': cacheControl(root, file as string, ext),
    'Content-Security-Policy': CSP,
    ...(COMPRESSIBLE.has(ext) ? { Vary: 'Accept-Encoding' } : {}),
    ...(encoding ? { 'Content-Encoding': encoding } : {}),
    ...SECURITY_HEADERS,
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/** Hashed build assets never change, so they can be cached for a year. The page and service worker are always revalidated. */
export function cacheControl(root: string, file: string, ext: string): string {
  if (ext === '.html' || file.endsWith('sw.js') || ext === '.webmanifest') return 'no-cache'
  return path.relative(root, file).startsWith(`assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
}

const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.html', '.json', '.svg', '.webmanifest'])
const compressedCache = new Map<string, Buffer>()

/** Brotli or gzip for text assets, compressed once per file and kept in memory. */
export function compressed(file: string, ext: string, raw: Buffer, acceptEncoding: string): { body: Buffer; encoding: 'br' | 'gzip' | null } {
  if (!COMPRESSIBLE.has(ext) || raw.length < 1024) return { body: raw, encoding: null }
  const encoding = /\bbr\b/.test(acceptEncoding) ? 'br' : /\bgzip\b/.test(acceptEncoding) ? 'gzip' : null
  if (!encoding) return { body: raw, encoding: null }
  const key = `${encoding}:${file}:${raw.length}`
  let body = compressedCache.get(key)
  if (!body) {
    body = encoding === 'br' ? brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } }) : gzipSync(raw, { level: 9 })
    compressedCache.set(key, body)
  }
  return { body, encoding }
}

export interface ServerOptions {
  port: number
  host?: string
  /** Directory with the built app; omit to serve only the API. */
  staticRoot?: string
  deps?: Deps
}

/** Start the standalone local server. Resolves once it is listening. */
export function startServer(opts: ServerOptions): Promise<Server> {
  const api = apiMiddleware(opts.deps)
  const server = createServer((req, res) => {
    api(req, res, () => {
      if (!opts.staticRoot) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
        res.end('Not found')
        return
      }
      serveStatic(opts.staticRoot, req, res).catch(() => {
        res.writeHead(500, SECURITY_HEADERS)
        res.end()
      })
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, opts.host ?? DEFAULT_HOST, () => resolve(server))
  })
}
