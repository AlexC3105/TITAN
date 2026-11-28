import { afterEach, describe, expect, it, vi } from 'vitest'
import { nwsForecastAdapter, nwsObservationAdapter } from './nwsWeather'
import { recordedUpstreams, stubLocalApi } from '../../../test/localApi'
import { jsonResponse, stubFetch, stubHangingFetch } from '../../../test/fetchStub'

afterEach(() => vi.useRealTimers())

describe('nwsObservationAdapter (through the local API)', () => {
  it('returns the station observation as an observation with its own time', async () => {
    const { appFetch, upstreamFetch } = stubLocalApi()
    const env = await nwsObservationAdapter.fetch('tampa-bay')
    expect(appFetch.mock.calls[0][0]).toBe('/api/v1/regions/tampa-bay/observation')
    expect(upstreamFetch.mock.calls[0][0]).toBe('https://api.weather.gov/stations/KTPA/observations/latest')
    expect(env).toMatchObject({ kind: 'observation', origin: 'upstream', servedFrom: 'network', sourceTime: '2026-11-28T02:15:00.000Z' })
  })

  it('rejects with the API message when the source fails, with no substitute data', async () => {
    stubLocalApi(recordedUpstreams(['observation']))
    await expect(nwsObservationAdapter.fetch('tampa-bay')).rejects.toThrow('The source returned an error')
  })

  it('rejects unknown regions instead of falling back to another region', async () => {
    stubLocalApi()
    await expect(nwsObservationAdapter.fetch('fl-gulf-coast')).rejects.toThrow('not configured')
  })

  it('rejects malformed envelopes, unreachable API and timeouts', async () => {
    stubFetch(() => jsonResponse({ data: {} }))
    await expect(nwsObservationAdapter.fetch('tampa-bay')).rejects.toThrow('Malformed')
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(nwsObservationAdapter.fetch('tampa-bay')).rejects.toThrow('Local API unreachable')
    vi.useFakeTimers()
    stubHangingFetch()
    const p = nwsObservationAdapter.fetch('tampa-bay')
    const check = expect(p).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(15_000)
    await check
  })

  it('rejects an envelope that claims to be demonstration data from the live API', async () => {
    const { deps } = stubLocalApi()
    void deps
    stubFetch(() => jsonResponse({ source: { attribution: 'x' }, kind: 'observation', origin: 'synthetic', servedFrom: 'network', data: { observedAt: 'x' } }))
    await expect(nwsObservationAdapter.fetch('tampa-bay')).rejects.toThrow('Malformed')
  })
})

describe('nwsForecastAdapter (through the local API)', () => {
  it('returns the gridpoint forecast labelled as a forecast with the update time', async () => {
    const { upstreamFetch } = stubLocalApi()
    const env = await nwsForecastAdapter.fetch('tampa-bay')
    expect(upstreamFetch.mock.calls[0][0]).toBe('https://api.weather.gov/gridpoints/TBW/71,98/forecast')
    expect(env).toMatchObject({ kind: 'forecast', sourceTime: '2026-11-27T18:57:29.000Z' })
    expect(env.data.periods.length).toBeGreaterThan(0)
  })
})
