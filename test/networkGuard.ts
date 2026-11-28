// Test-only network guard. Installed for every Vitest file (setupFiles) and in
// the browser-check server's recorded and failing modes. It refuses, at the
// socket level, every connection to the Ollama port (11434) and to any host
// other than loopback, before any DNS lookup or packet is sent. Node's fetch,
// http and net all connect through net.Socket, so nothing can bypass it from
// JavaScript. Attempts are recorded, and appended as JSON lines to
// TITAN_NET_LOG when that variable is set.
import fs from 'node:fs'
import net from 'node:net'

export const BLOCKED_CODE = 'ETITAN_NETWORK_BLOCKED'
export const OLLAMA_PORT = 11434

export interface BlockedAttempt {
  host: string
  port: number
  origin: string | null
}

const KEY = Symbol.for('titan.networkGuard')
type Guarded = { attempts: BlockedAttempt[] }

function target(args: unknown[]): { host: string; port: number } | null {
  let a: unknown = args[0]
  if (Array.isArray(a)) a = a[0] // net.connect() passes normalised arguments
  if (typeof a === 'number' || (typeof a === 'string' && /^\d+$/.test(a))) return { port: Number(a), host: typeof args[1] === 'string' ? args[1] : 'localhost' }
  if (a && typeof a === 'object') {
    const o = a as { port?: unknown; host?: unknown; path?: unknown }
    if (o.path !== undefined && o.port === undefined) return null // Unix socket or pipe
    if (o.port !== undefined) return { port: Number(o.port), host: typeof o.host === 'string' ? o.host : 'localhost' }
  }
  return null
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** The test file (or script) that made the attempt, from the stack. */
function origin(): string | null {
  // Inside Vitest, the worker knows which test file is running (async stacks lose it).
  const w = (globalThis as unknown as { __vitest_worker__?: { filepath?: string; current?: { file?: { filepath?: string } } } }).__vitest_worker__
  const file = w?.filepath ?? w?.current?.file?.filepath
  if (file) return file.split('/').slice(-3).join('/')
  const line = new Error().stack?.split('\n').find((l) => /\.test\.tsx?|scripts\/e2e/.test(l))
  const m = line?.match(/([\w./-]+\.(?:test\.tsx?|ts|mjs))/)
  return m ? m[1].split('/').slice(-3).join('/') : null
}

export function installNetworkGuard(): BlockedAttempt[] {
  const g = globalThis as unknown as Record<symbol, Guarded | undefined>
  if (g[KEY]) return g[KEY]!.attempts
  const state: Guarded = { attempts: [] }
  g[KEY] = state
  const original = net.Socket.prototype.connect
  net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
    const t = target(args)
    if (t && (t.port === OLLAMA_PORT || !LOOPBACK.has(t.host))) {
      const attempt = { host: t.host, port: t.port, origin: origin() }
      state.attempts.push(attempt)
      if (process.env.TITAN_NET_LOG) fs.appendFileSync(process.env.TITAN_NET_LOG, `${JSON.stringify(attempt)}\n`)
      const err = Object.assign(new Error(`Test network guard refused a connection to ${t.host}:${t.port}`), { code: BLOCKED_CODE })
      process.nextTick(() => this.destroy(err))
      return this
    }
    return (original as (...a: unknown[]) => net.Socket).apply(this, args)
  } as typeof net.Socket.prototype.connect
  return state.attempts
}

export function blockedAttempts(): BlockedAttempt[] {
  return (globalThis as unknown as Record<symbol, Guarded | undefined>)[KEY]?.attempts ?? []
}
