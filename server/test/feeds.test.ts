import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { handle, MAX_STALE_MS, TTL_MS } from '../src/handler.ts'
import { ceilingFt, metarUrl, normalizeMetars, normalizeTafs, tafUrl } from '../src/sources/awc.ts'
import { coopsTime, latestUrl, parseLatest, predictionAt, predictionsUrl } from '../src/sources/coops.ts'
import { CAPABILITIES_URL, latestFrameTime, tileTemplate } from '../src/sources/radar.ts'
import { TAMPA_BAY } from '../../shared/regions.ts'
import { body as readBody, get, setup, T0, upstreamJson, upstreamText } from './helpers.ts'
import observation from '../../test/fixtures/nws-observation-ktpa.json'
import forecast from '../../test/fixtures/nws-forecast-tbw.json'
import alerts from '../../test/fixtures/nws-alerts-fl-statewide.json'
import metar from '../../test/fixtures/awc-metar-tampa.json'
import taf from '../../test/fixtures/awc-taf-tampa.json'
import waterLevel from '../../test/fixtures/coops-water-level-8726520.json'
import predictions from '../../test/fixtures/coops-predictions-8726520.json'

const capabilities = readFileSync(new URL('../../test/fixtures/ncep-radar-capabilities.xml', import.meta.url), 'utf8')
const OBS = '/api/v1/regions/tampa-bay/observation'

describe('NWS routes', () => {
  it('serve the observation as an observation with its own time, separate from retrieval time', async () => {
    const { deps, fetch } = setup(() => upstreamJson(observation))
    const env = await readBody(await handle(get(OBS), deps))
    expect(env).toMatchObject({ kind: 'observation', sourceTime: '2026-11-28T02:15:00.000Z', retrievedAt: new Date(T0).toISOString() })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.weather.gov/stations/KTPA/observations/latest')
    expect((init.headers as Record<string, string>).Accept).toBe('application/geo+json')
    expect((init.headers as Record<string, string>)['User-Agent']).toMatch(/^TITAN-Ops-Monitor/)
  })

  it('serve the forecast labelled as a forecast with the forecaster update time', async () => {
    const { deps } = setup(() => upstreamJson(forecast))
    const env = await readBody(await handle(get('/api/v1/regions/tampa-bay/forecast'), deps))
    expect(env).toMatchObject({ kind: 'forecast', sourceTime: '2026-11-27T18:57:29.000Z' })
  })

  it('report unreadable alert records in the envelope instead of returning a clean empty list', async () => {
    const broken = { ...alerts, features: [...alerts.features, { properties: { status: 'Actual', event: 'Tornado Warning' } }, null] }
    const { deps } = setup(() => upstreamJson(broken))
    const env = await readBody(await handle(get('/api/v1/regions/tampa-bay/alerts'), deps))
    expect(env.invalidRecords).toBe(2)
    expect(env.data.invalidCount).toBe(2)
  })

  it('report unreadable storm entries in the envelope', async () => {
    const { deps } = setup(() => upstreamJson({ activeStorms: [{ id: 'al012026', name: 'Ok', latitudeNumeric: 20, longitudeNumeric: -60 }, { name: 'no id' }] }))
    const env = await readBody(await handle(get('/api/v1/storms'), deps))
    expect(env.data).toHaveLength(1)
    expect(env.invalidRecords).toBe(1)
  })

  it('serve alerts filtered to the region scope with the statewide count', async () => {
    const { deps } = setup(() => upstreamJson(alerts))
    const env = await readBody(await handle(get('/api/v1/regions/tampa-bay/alerts'), deps))
    expect(env.data).toMatchObject({ regionId: 'tampa-bay', statewideCount: 9 })
    expect(env.data.alerts).toEqual([])
  })
})

describe('caching, stale copies and rate limits', () => {
  it('serves a fresh copy from cache, then refetches after the TTL', async () => {
    const { deps, fetch, advance } = setup(() => upstreamJson(observation))
    expect((await handle(get(OBS), deps)).headers.get('X-Titan-Cache')).toBe('MISS')
    expect((await handle(get(OBS), deps)).headers.get('X-Titan-Cache')).toBe('HIT')
    advance(TTL_MS.observation + 1)
    expect((await handle(get(OBS), deps)).headers.get('X-Titan-Cache')).toBe('MISS')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('shares one upstream call between concurrent requests', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { deps, fetch } = setup(async () => {
      await gate
      return upstreamJson(observation)
    })
    const pending = Promise.all([handle(get(OBS), deps), handle(get(OBS), deps), handle(get(OBS), deps)])
    release()
    const responses = await pending
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('after an upstream failure, serves the last good copy marked stale-cache with its original times', async () => {
    let fail = false
    const { deps, advance } = setup(() => (fail ? upstreamJson({}, 500) : upstreamJson(observation)))
    const first = await readBody(await handle(get(OBS), deps))
    fail = true
    advance(TTL_MS.observation + 1)
    const res = await handle(get(OBS), deps)
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Titan-Cache')).toBe('STALE')
    const env = await readBody(res)
    expect(env).toMatchObject({ servedFrom: 'stale-cache', sourceTime: first.sourceTime, retrievedAt: first.retrievedAt, upstreamError: expect.any(String) })
  })

  it('returns an error, not data, once the last good copy is too old', async () => {
    let fail = false
    const { deps, advance } = setup(() => (fail ? upstreamJson({}, 500) : upstreamJson(observation)))
    await handle(get(OBS), deps)
    fail = true
    advance(MAX_STALE_MS + 1)
    const res = await handle(get(OBS), deps)
    expect(res.status).toBe(502)
    expect(await readBody(res)).toMatchObject({ error: 'http', message: expect.any(String) })
  })

  it('never caches failures', async () => {
    let fail = true
    const { deps, fetch } = setup(() => (fail ? upstreamJson({}, 500) : upstreamJson(observation)))
    expect((await handle(get(OBS), deps)).status).toBe(502)
    fail = false
    expect((await handle(get(OBS), deps)).status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('honours Retry-After: no request reaches a rate-limited host until its cooldown ends', async () => {
    let limited = true
    const { deps, fetch, advance } = setup((url) =>
      limited && url.includes('api.weather.gov') ? upstreamJson({}, 429, { 'Retry-After': '120' }) : upstreamJson(url.includes('forecast') ? forecast : observation),
    )
    expect((await handle(get(OBS), deps)).status).toBe(503)
    limited = false
    advance(60_000)
    // Same host, different feed: still cooling down, no upstream call.
    const cooling = await handle(get('/api/v1/regions/tampa-bay/forecast'), deps)
    expect(cooling.status).toBe(503)
    expect((await readBody(cooling)).error).toBe('cooling_down')
    expect(fetch).toHaveBeenCalledTimes(1)
    advance(61_000)
    expect((await handle(get(OBS), deps)).status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('AWC airports', () => {
  it('queries only the configured airports', () => {
    expect(metarUrl(TAMPA_BAY)).toBe('https://aviationweather.gov/api/data/metar?ids=KTPA,KPIE,KSPG,KTPF&format=json')
    expect(tafUrl(TAMPA_BAY)).toBe('https://aviationweather.gov/api/data/taf?ids=KTPA,KPIE,KSPG,KTPF&format=json')
  })

  it('maps recorded METARs with the published flight category and attaches TAF text', () => {
    const rows = normalizeMetars(metar, TAMPA_BAY, normalizeTafs(taf))!
    expect(rows.map((r) => r.icao)).toEqual(['KTPA', 'KPIE', 'KSPG', 'KTPF'])
    expect(rows[0]).toMatchObject({ icao: 'KTPA', flightCategory: 'VFR', observedAt: expect.any(String), rawMetar: expect.stringMatching(/^METAR KTPA|^KTPA/) })
    expect(rows[0].rawTaf).toMatch(/KTPA/)
    expect(rows.find((r) => r.icao === 'KSPG')?.rawTaf).toBeNull()
  })

  it('computes the ceiling from broken or overcast layers only', () => {
    expect(ceilingFt([{ cover: 'FEW', base: 1500 }, { cover: 'BKN', base: 3000 }, { cover: 'OVC', base: 2500 }])).toBe(2500)
    expect(ceilingFt([{ cover: 'SCT', base: 1500 }])).toBeNull()
    expect(ceilingFt(undefined)).toBeNull()
  })

  it('reports airports without a METAR as not reported, never invented', () => {
    const rows = normalizeMetars([], TAMPA_BAY, new Map())!
    expect(rows.every((r) => r.observedAt === null && r.flightCategory === null)).toBe(true)
  })

  it('still serves METARs when the TAF request fails, with a note', async () => {
    const { deps } = setup((url) => (url.includes('/taf') ? upstreamJson({}, 500) : upstreamJson(metar)))
    const env = await readBody(await handle(get('/api/v1/regions/tampa-bay/airports'), deps))
    expect(env.kind).toBe('observation')
    expect(env.notes[0]).toMatch(/TAF/)
    expect(env.data.every((a: { rawTaf: unknown }) => a.rawTaf === null)).toBe(true)
  })
})

describe('CO-OPS water levels', () => {
  it('builds fixed datagetter URLs for configured stations only', () => {
    expect(latestUrl('8726520')).toMatch(/^https:\/\/api\.tidesandcurrents\.noaa\.gov\/api\/prod\/datagetter\?.*date=latest&product=water_level&station=8726520$/)
    expect(predictionsUrl('8726520', T0)).toMatch(/begin_date=20261127&end_date=20261128$/)
  })

  it('parses the latest reading and the matching prediction', () => {
    const row = waterLevel.data[0]
    const obs = parseLatest(waterLevel)!
    expect(obs).toMatchObject({ t: row.t, iso: `${row.t.replace(' ', 'T')}:00.000Z`, ft: Number(row.v), quality: row.q })
    expect(coopsTime('2026-11-28 02:36')).toBe('2026-11-28T02:36:00.000Z')
    expect(predictionAt(predictions, obs.t)).toEqual(expect.any(Number))
    expect(parseLatest({ error: { message: 'No data was found' } })).toBeNull()
  })

  it('serves partial results with a note when some stations fail, and an error when all fail', async () => {
    const ok = setup((url) => (url.includes('8726520') ? upstreamJson(url.includes('predictions') ? predictions : waterLevel) : upstreamJson({ error: { message: 'No data was found' } })))
    const env = await readBody(await handle(get('/api/v1/regions/tampa-bay/water-levels'), ok.deps))
    expect(env.data).toHaveLength(4)
    expect(env.data[0]).toMatchObject({ stationId: '8726520', observedFt: Number(waterLevel.data[0].v), anomalyFt: expect.any(Number) })
    expect(env.data[1]).toMatchObject({ observedFt: null, anomalyFt: null })
    expect(env.notes.join(' ')).toMatch(/No current reading from Clearwater Beach/)

    const down = setup(() => upstreamJson({}, 500))
    expect((await handle(get('/api/v1/regions/tampa-bay/water-levels'), down.deps)).status).toBe(502)
  })

  it('reuses cached tide predictions instead of refetching them every refresh', async () => {
    const { deps, fetch, advance } = setup((url) => upstreamJson(url.includes('predictions') ? predictions : waterLevel))
    await handle(get('/api/v1/regions/tampa-bay/water-levels'), deps)
    advance(TTL_MS.waterLevels + 1)
    await handle(get('/api/v1/regions/tampa-bay/water-levels'), deps)
    const predictionCalls = fetch.mock.calls.filter((c) => String(c[0]).includes('predictions')).length
    expect(predictionCalls).toBe(4)
  })
})

describe('NOAA MRMS radar', () => {
  it('reads the latest frame time from the WMS time dimension', () => {
    expect(latestFrameTime(capabilities)).toMatch(/^2026-11-28T\d{2}:\d{2}:\d{2}\.000Z$/)
    expect(latestFrameTime('<Dimension name="time">2026-11-28T00:00:00Z/2026-11-28T03:00:00Z/PT2M</Dimension>')).toBe('2026-11-28T03:00:00.000Z')
    expect(latestFrameTime('<WMS_Capabilities/>')).toBeNull()
  })

  it('returns a tile template on the fixed official host, pinned to that frame', async () => {
    const { deps, fetch } = setup(() => upstreamText(capabilities))
    const env = await readBody(await handle(get('/api/v1/radar'), deps))
    expect(fetch.mock.calls[0][0]).toBe(CAPABILITIES_URL)
    expect(env).toMatchObject({ kind: 'imagery', sourceTime: env.data.frameTime })
    expect(env.data.tileTemplate).toBe(tileTemplate(env.data.frameTime))
    expect(env.data.tileTemplate.startsWith('https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows?')).toBe(true)
    expect(env.data.tileTemplate).toContain('{bbox-epsg-3857}')
  })
})
