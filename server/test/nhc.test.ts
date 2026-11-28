import { describe, expect, it } from 'vitest'
import { handle, TTL_MS } from '../src/handler.ts'
import { NHC_CURRENT_STORMS_URL, normalizeStorms } from '../src/sources/nhc.ts'
import { body as readBody, get, setup, upstreamJson } from './helpers.ts'
import nhc from '../../test/fixtures/nhc-current-storms.json'

const nhcRoute = () => upstreamJson(nhc)

describe('GET /api/v1/storms', () => {
  it('serves an envelope of normalised active storms from the fixed NHC upstream', async () => {
    const { deps, fetch } = setup(nhcRoute)
    const res = await handle(get('/api/v1/storms'), deps)
    expect(res.status).toBe(200)
    const env = await readBody(res)
    const first = nhc.activeStorms[0]
    expect(env).toMatchObject({ kind: 'advisory', origin: 'upstream', servedFrom: 'network', source: { id: 'nhc-storms' } })
    expect(env.data[0]).toEqual({
      id: first.id,
      name: first.name,
      classification: first.classification,
      coord: [first.longitudeNumeric, first.latitudeNumeric],
      intensityKt: Number(first.intensity),
      pressureMb: Number(first.pressure),
      movementDirDeg: first.movementDir,
      movementSpeedMph: first.movementSpeed,
      lastUpdate: first.lastUpdate,
      advisoryNumber: first.publicAdvisory.advNum,
    })
    expect(fetch.mock.calls[0][0]).toBe(NHC_CURRENT_STORMS_URL)
  })

  it('treats an empty active-storm list as a valid response', async () => {
    const { deps } = setup(() => upstreamJson({ activeStorms: [] }))
    const res = await handle(get('/api/v1/storms'), deps)
    expect(res.status).toBe(200)
    expect((await readBody(res)).data).toEqual([])
  })

  it('maps a response without activeStorms to 502', async () => {
    const { deps } = setup(() => upstreamJson({ nope: true }))
    const res = await handle(get('/api/v1/storms'), deps)
    expect(res.status).toBe(502)
    expect((await readBody(res)).error).toBe('invalid')
  })

  it(`caches successes for ${TTL_MS.storms / 1000}s`, async () => {
    const { deps, fetch, advance } = setup(nhcRoute)
    await handle(get('/api/v1/storms'), deps)
    advance(TTL_MS.storms - 1)
    expect((await handle(get('/api/v1/storms'), deps)).headers.get('X-Titan-Cache')).toBe('HIT')
    advance(2)
    expect((await handle(get('/api/v1/storms'), deps)).headers.get('X-Titan-Cache')).toBe('MISS')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('normalizeStorms', () => {
  it('skips entries without an id or numeric position and tolerates missing fields', () => {
    const storms = normalizeStorms([
      null,
      { name: 'No id', latitudeNumeric: 1, longitudeNumeric: 2 },
      { id: 'x1', latitudeNumeric: 'n/a', longitudeNumeric: 2 },
      { id: 'x2', latitudeNumeric: 10, longitudeNumeric: -50, intensity: 'n/a' },
    ])
    expect(storms).toEqual([
      {
        id: 'x2', name: 'x2', classification: '', lat: 10, lon: -50,
        intensity: null, pressure: null, movementDir: null, movementSpeed: null,
        lastUpdate: null, advisoryNumber: null,
      },
    ])
  })
})
