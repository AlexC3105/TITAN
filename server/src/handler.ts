import { findRegion, REGIONS, type RegionConfig } from '../../shared/regions.ts'
import { SOURCES } from '../../shared/sources/catalog.ts'
import type { FeedEnvelope, ProductKind, SourceInfo, Storm } from '../../shared/types.ts'
import { FeedCache, DEFAULT_COOLDOWN_MS } from './cache.ts'
import type { Built } from './feed.ts'
import { buildAlerts, buildForecast, buildObservation } from './sources/nws.ts'
import { buildAirports } from './sources/awc.ts'
import { buildWaterLevels } from './sources/coops.ts'
import { buildRadar } from './sources/radar.ts'
import { fetchStorms, type StormDTO, type StormProduct } from './sources/nhc.ts'
import { MAX_ARCHIVE_BYTES, isAllowedProductUrl, parseForecastArchive } from './sources/nhcGis.ts'
import { fetchUpstreamBytes, type UpstreamFailure } from './upstream.ts'
import { ASSISTANT_LIMITS, assistantStatus, createAssistantDeps, createBriefing, type AssistantDeps } from './assistant/service.ts'

// TITAN's local API. Fixed routes only: a region id from the server-side
// allowlist is the only client input, and there are no query parameters. It
// serves the app from the same origin, so it sends no CORS headers, and it
// refuses requests whose Host header is not a loopback name (DNS rebinding).

const MIN = 60_000
const HOUR = 60 * MIN

/** Cache lifetime per feed. Never shorter than the source's own update cadence warrants. */
export const TTL_MS = {
  observation: 5 * MIN,
  forecast: 15 * MIN,
  alerts: 1 * MIN,
  airports: 5 * MIN,
  waterLevels: 3 * MIN,
  radar: 2 * MIN,
  storms: 5 * MIN,
  geometry: 6 * HOUR,
} as const

/** How long a last good copy may be served, marked stale, after upstream failures. */
export const MAX_STALE_MS = 24 * HOUR

export interface Deps {
  fetch: typeof fetch
  now: () => number
  cache: FeedCache
  /** Hostnames accepted in the Host header (port ignored). */
  allowedHosts: readonly string[]
  /** Local assistant (fixed loopback Ollama endpoint). */
  assistant: AssistantDeps
}

export const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'] as const

export function createDeps(opts: { fetch?: typeof fetch; now?: () => number; allowedHosts?: readonly string[]; assistantFetch?: typeof fetch } = {}): Deps {
  const now = opts.now ?? Date.now
  return {
    fetch: opts.fetch ?? fetch,
    now,
    cache: new FeedCache(now),
    allowedHosts: opts.allowedHosts ?? LOOPBACK_HOSTS,
    assistant: createAssistantDeps({ fetch: opts.assistantFetch, now }),
  }
}

const ERRORS: Record<UpstreamFailure | 'cooling_down', [number, string]> = {
  timeout: [504, 'The source did not respond in time'],
  rate_limited: [503, 'The source is rate limiting requests'],
  unavailable: [503, 'The source is temporarily unavailable'],
  cooling_down: [503, 'Waiting before retrying the source'],
  http: [502, 'The source returned an error'],
  network: [502, 'The source could not be reached'],
  invalid: [502, 'The source returned an unexpected response'],
  too_large: [502, 'The source response was too large'],
  not_allowed: [500, 'Refused a request to a host that is not allowlisted'],
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...extra,
    },
  })
}

function error(status: number, code: string, message: string, extra: Record<string, string> = {}): Response {
  return json(status, { error: code, message }, extra)
}

interface FeedSpec<T> {
  key: string
  source: SourceInfo
  kind: ProductKind
  ttlMs: number
  build: () => Promise<Built<T>>
}

/**
 * Serve a feed envelope: fresh cache, else one shared upstream call, else a
 * marked stale copy, else an error. Failures are never cached.
 */
async function serveFeed<T>(deps: Deps, spec: FeedSpec<T>): Promise<Response> {
  const hit = deps.cache.fresh(spec.key)
  if (hit) return json(200, hit.body, { 'X-Titan-Cache': 'HIT' })

  const outcome = await deps.cache.singleFlight(spec.key, async () => {
    const result = await spec.build()
    if (result.ok) {
      const env: FeedEnvelope<T> = {
        source: spec.source,
        kind: spec.kind,
        origin: 'upstream',
        servedFrom: 'network',
        retrievedAt: new Date(deps.now()).toISOString(),
        sourceTime: result.sourceTime,
        data: result.data,
        ...(result.notes ? { notes: result.notes } : {}),
        ...(result.invalidRecords ? { invalidRecords: result.invalidRecords } : {}),
      }
      const body = JSON.stringify(env)
      deps.cache.put(spec.key, body, spec.ttlMs)
      return { ok: true as const, body }
    }
    if ((result.kind === 'rate_limited' || result.kind === 'unavailable') && result.host) {
      deps.cache.coolDown(result.host, result.retryAfterMs ?? DEFAULT_COOLDOWN_MS)
    }
    return { ok: false as const, kind: result.kind }
  })

  if (outcome.ok) return json(200, outcome.body, { 'X-Titan-Cache': 'MISS' })
  return staleOrError(deps, spec.key, outcome.kind)
}

function staleOrError(deps: Deps, key: string, kind: UpstreamFailure | 'cooling_down'): Response {
  const [status, message] = ERRORS[kind]
  const stale = deps.cache.stale(key, MAX_STALE_MS)
  if (stale) {
    const env = JSON.parse(stale.body) as FeedEnvelope<unknown>
    return json(200, { ...env, servedFrom: 'stale-cache', upstreamError: message }, { 'X-Titan-Cache': 'STALE' })
  }
  return error(status, kind, message, { 'X-Titan-Cache': 'MISS' })
}

/** Skip the upstream entirely while its host is cooling down after a rate limit. */
function cooling(deps: Deps, key: string, host: string): Response | null {
  return deps.cache.coolingDown(host) ? staleOrError(deps, key, 'cooling_down') : null
}

// --- NHC (storm list + server-only index of forecast archive URLs) ------------

type StormIndex = { ok: true; storms: Storm[]; products: Record<string, StormProduct>; invalid: number } | { ok: false; kind: UpstreamFailure }

function toStorm(s: StormDTO): Storm {
  return {
    id: s.id,
    name: s.name,
    classification: s.classification,
    coord: [s.lon, s.lat],
    intensityKt: s.intensity,
    pressureMb: s.pressure,
    movementDirDeg: s.movementDir,
    movementSpeedMph: s.movementSpeed,
    lastUpdate: s.lastUpdate,
    advisoryNumber: s.advisoryNumber,
  }
}

const PRODUCTS_KEY = 'nhc:products'

async function stormIndex(deps: Deps): Promise<StormIndex> {
  const hit = deps.cache.fresh(PRODUCTS_KEY)
  if (hit) return JSON.parse(hit.body) as StormIndex
  return deps.cache.singleFlight(PRODUCTS_KEY, async () => {
    const r = await fetchStorms(deps.fetch)
    if (!r.ok) return r
    const index: StormIndex = { ok: true, storms: r.storms.map(toStorm), products: r.products, invalid: r.invalid }
    deps.cache.put(PRODUCTS_KEY, JSON.stringify(index), TTL_MS.storms)
    return index
  })
}

function storms(deps: Deps): Response | Promise<Response> {
  return (
    cooling(deps, 'nhc:storms', 'www.nhc.noaa.gov') ??
    serveFeed(deps, {
      key: 'nhc:storms',
      source: SOURCES.nhc,
      kind: 'advisory',
      ttlMs: TTL_MS.storms,
      build: async () => {
        const index = await stormIndex(deps)
        if (!index.ok) return { ok: false, kind: index.kind, host: 'www.nhc.noaa.gov' }
        // The active-storm list is "as of" retrieval; each storm carries NHC's own update time.
        return { ok: true, data: index.storms, sourceTime: new Date(deps.now()).toISOString(), ...(index.invalid ? { invalidRecords: index.invalid } : {}) }
      },
    })
  )
}

const STORM_ID = /^[a-z]{2}\d{6}$/

async function stormGeometry(deps: Deps, stormId: string): Promise<Response> {
  if (!STORM_ID.test(stormId)) return error(400, 'invalid_storm_id', 'Storm ids look like al082026')
  const index = await stormIndex(deps)
  if (!index.ok) {
    const [status, message] = ERRORS[index.kind]
    return error(status, index.kind, message)
  }
  const product = Object.prototype.hasOwnProperty.call(index.products, stormId) ? index.products[stormId] : undefined
  if (!product) return error(404, 'unknown_storm', 'That storm is not currently active')
  const archiveUrl = product.archiveUrl
  if (!archiveUrl || !isAllowedProductUrl(archiveUrl)) {
    return json(200, { stormId, advisoryNumber: product.advisoryNumber, issuance: null, track: null, cone: null, reason: 'product_unavailable' })
  }
  const key = `nhc:geometry:${stormId}:${product.advisoryNumber ?? 'none'}`
  const hit = deps.cache.fresh(key)
  if (hit) return json(200, hit.body, { 'X-Titan-Cache': 'HIT' })
  const outcome = await deps.cache.singleFlight(key, async () => {
    const archive = await fetchUpstreamBytes(archiveUrl, deps.fetch, { maxBytes: MAX_ARCHIVE_BYTES })
    if (!archive.ok) return { ok: false as const, kind: archive.kind }
    try {
      const geometry = await parseForecastArchive(archive.body)
      const body = JSON.stringify({
        stormId,
        advisoryNumber: product.advisoryNumber,
        source: SOURCES.nhc.attribution,
        retrievedAt: new Date(deps.now()).toISOString(),
        ...geometry,
      })
      deps.cache.put(key, body, TTL_MS.geometry)
      return { ok: true as const, body }
    } catch {
      return { ok: false as const, kind: 'invalid' as const }
    }
  })
  if (outcome.ok) return json(200, outcome.body, { 'X-Titan-Cache': 'MISS' })
  const [status, message] = ERRORS[outcome.kind]
  return error(status, outcome.kind, message)
}

// --- Region feeds --------------------------------------------------------------

type RegionFeed = (deps: Deps, region: RegionConfig) => Response | Promise<Response>

const REGION_FEEDS: Record<string, RegionFeed> = {
  observation: (deps, region) =>
    cooling(deps, `nws:obs:${region.id}`, 'api.weather.gov') ??
    serveFeed(deps, { key: `nws:obs:${region.id}`, source: SOURCES.nwsObservation, kind: 'observation', ttlMs: TTL_MS.observation, build: () => buildObservation(region, deps.fetch) }),
  forecast: (deps, region) =>
    cooling(deps, `nws:forecast:${region.id}`, 'api.weather.gov') ??
    serveFeed(deps, { key: `nws:forecast:${region.id}`, source: SOURCES.nwsForecast, kind: 'forecast', ttlMs: TTL_MS.forecast, build: () => buildForecast(region, deps.fetch) }),
  alerts: (deps, region) =>
    cooling(deps, `nws:alerts:${region.id}`, 'api.weather.gov') ??
    serveFeed(deps, { key: `nws:alerts:${region.id}`, source: SOURCES.nwsAlerts, kind: 'advisory', ttlMs: TTL_MS.alerts, build: () => buildAlerts(region, deps.fetch, deps.now()) }),
  airports: (deps, region) =>
    cooling(deps, `awc:${region.id}`, 'aviationweather.gov') ??
    serveFeed(deps, { key: `awc:${region.id}`, source: SOURCES.awc, kind: 'observation', ttlMs: TTL_MS.airports, build: () => buildAirports(region, deps.fetch) }),
  'water-levels': (deps, region) =>
    cooling(deps, `coops:${region.id}`, 'api.tidesandcurrents.noaa.gov') ??
    serveFeed(deps, { key: `coops:${region.id}`, source: SOURCES.coops, kind: 'observation', ttlMs: TTL_MS.waterLevels, build: () => buildWaterLevels(region, deps.fetch, deps.cache, deps.now()) }),
}

function radar(deps: Deps): Response | Promise<Response> {
  return (
    cooling(deps, 'radar', 'opengeo.ncep.noaa.gov') ??
    serveFeed(deps, { key: 'radar', source: SOURCES.radar, kind: 'imagery', ttlMs: TTL_MS.radar, build: () => buildRadar(deps.fetch) })
  )
}

// --- Routing -------------------------------------------------------------------

export const API_PREFIX = '/api/v1'
const REGION_ROUTE = /^\/api\/v1\/regions\/([a-z0-9-]{1,40})\/([a-z-]{1,20})$/
const GEOMETRY_ROUTE = /^\/api\/v1\/storms\/([^/]{1,40})\/geometry$/

export function hostAllowed(hostHeader: string | null, allowed: readonly string[]): boolean {
  if (!hostHeader) return false
  const host = hostHeader.startsWith('[') ? hostHeader.slice(0, hostHeader.indexOf(']') + 1) : hostHeader.split(':')[0]
  return allowed.includes(host.toLowerCase())
}

/**
 * The only POST route. Same-origin only: the Origin header must name this
 * loopback host, and the body must be JSON within the size limit. The request
 * carries a briefing type and a snapshot, never a URL, model, prompt or tool.
 */
async function briefing(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return error(405, 'method_not_allowed', 'Only POST is supported', { Allow: 'POST' })
  const host = req.headers.get('Host')
  const origin = req.headers.get('Origin')
  if (!origin || !host || origin !== `http://${host}`) return error(403, 'cross_origin', 'Briefings can only be requested by the TITAN page itself')
  if (req.headers.get('Sec-Fetch-Site') && req.headers.get('Sec-Fetch-Site') !== 'same-origin') return error(403, 'cross_origin', 'Briefings can only be requested by the TITAN page itself')
  if (!(req.headers.get('Content-Type') ?? '').startsWith('application/json')) return error(415, 'unsupported_media_type', 'Expected application/json')
  const text = await req.text()
  if (text.length > ASSISTANT_LIMITS.maxBodyBytes) return error(413, 'too_large', 'Request too large')
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return error(400, 'invalid_json', 'Request body is not JSON')
  }
  const out = await createBriefing(body, deps.assistant, req.signal)
  if (out.error) return error(out.status, out.error.code, out.error.message)
  return json(200, { briefing: out.view })
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url)
  if (!hostAllowed(req.headers.get('Host') ?? url.host, deps.allowedHosts)) {
    return error(403, 'host_not_allowed', 'This local API only answers requests addressed to localhost')
  }
  const path = url.pathname
  if (url.search !== '') return error(400, 'invalid_parameters', 'This API takes no query parameters')
  if (path === `${API_PREFIX}/assistant/briefing`) return briefing(req, deps)
  if (req.method !== 'GET') return error(405, 'method_not_allowed', 'Only GET is supported', { Allow: 'GET' })
  if (path === `${API_PREFIX}/assistant/status`) return json(200, await assistantStatus(deps.assistant))

  if (path === `${API_PREFIX}/health`) {
    return json(200, { ok: true, regions: REGIONS.map((r) => ({ id: r.id, name: r.name })) })
  }
  if (path === `${API_PREFIX}/storms`) return storms(deps)
  if (path === `${API_PREFIX}/radar`) return radar(deps)

  const geometry = GEOMETRY_ROUTE.exec(path)
  if (geometry) return stormGeometry(deps, geometry[1])

  const regionRoute = REGION_ROUTE.exec(path)
  if (regionRoute) {
    const region = findRegion(regionRoute[1])
    if (!region) return error(404, 'unknown_region', 'That region is not configured')
    const feed = Object.prototype.hasOwnProperty.call(REGION_FEEDS, regionRoute[2]) ? REGION_FEEDS[regionRoute[2]] : undefined
    if (!feed) return error(404, 'not_found', 'Unknown feed')
    return feed(deps, region)
  }
  return error(404, 'not_found', 'Unknown route')
}
