import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fetchStormGeometry, nhcStormsAdapter } from './nhcStorms'
import { airportsAdapter, radarAdapter, waterLevelsAdapter } from './publicFeeds'
import { recordedUpstreams, stubLocalApi } from '../../../test/localApi'
import nhc from '../../../test/fixtures/nhc-current-storms.json'

const ARCHIVE = new Uint8Array(readFileSync(new URL('../../../test/fixtures/nhc-al082026-5day-008.zip', import.meta.url)))
const hanna = nhc.activeStorms[0]

describe('nhcStormsAdapter (through the local API)', () => {
  it('maps storms with explicit units', async () => {
    const { appFetch } = stubLocalApi()
    const env = await nhcStormsAdapter.fetch()
    expect(appFetch.mock.calls[0][0]).toBe('/api/v1/storms')
    expect(env).toMatchObject({ kind: 'advisory', origin: 'upstream' })
    expect(env.data[0]).toMatchObject({ id: hanna.id, coord: [hanna.longitudeNumeric, hanna.latitudeNumeric], intensityKt: Number(hanna.intensity) })
  })

  it('rejects with no data (never substitute storms) when NHC fails', async () => {
    stubLocalApi(recordedUpstreams(['storms']))
    await expect(nhcStormsAdapter.fetch()).rejects.toThrow()
  })
})

describe('fetchStormGeometry (through the local API)', () => {
  it('returns the official track and cone for an active storm', async () => {
    const base = recordedUpstreams()
    stubLocalApi((url) => (url === hanna.trackCone!.zipFile ? new Response(ARCHIVE) : base(url)))
    const g = await fetchStormGeometry(hanna.id)
    expect(g?.advisoryNumber).toBe(hanna.trackCone!.advNum)
    expect(g?.cone?.features[0].geometry.type).toBe('Polygon')
  })

  it('returns null for an inactive storm or an upstream error', async () => {
    stubLocalApi()
    expect(await fetchStormGeometry('al992026')).toBeNull()
    stubLocalApi(recordedUpstreams(['storms']))
    expect(await fetchStormGeometry(hanna.id)).toBeNull()
  })
})

describe('airport, water-level and radar adapters (through the local API)', () => {
  it('return observations and imagery envelopes', async () => {
    stubLocalApi()
    expect((await airportsAdapter.fetch('tampa-bay')).data.map((a) => a.icao)).toEqual(['KTPA', 'KPIE', 'KSPG', 'KTPF'])
    expect((await waterLevelsAdapter.fetch('tampa-bay')).data).toHaveLength(4)
    const radar = await radarAdapter.fetch()
    expect(radar.kind).toBe('imagery')
    expect(radar.data.tileTemplate.startsWith('https://opengeo.ncep.noaa.gov/')).toBe(true)
  })

  it('reject when their sources fail', async () => {
    stubLocalApi(recordedUpstreams(['airports', 'waterLevels', 'radar']))
    await expect(airportsAdapter.fetch('tampa-bay')).rejects.toThrow()
    await expect(waterLevelsAdapter.fetch('tampa-bay')).rejects.toThrow()
    await expect(radarAdapter.fetch()).rejects.toThrow()
  })
})
