import { describe, expect, it } from 'vitest'
import { nwsAlertsAdapter } from './nwsAlerts'
import { recordedUpstreams, stubLocalApi } from '../../../test/localApi'
import statewide from '../../../test/fixtures/nws-alerts-fl-statewide.json'

describe('nwsAlertsAdapter (through the local API)', () => {
  it('returns only in-scope alerts with the statewide count', async () => {
    const { appFetch, upstreamFetch } = stubLocalApi()
    const env = await nwsAlertsAdapter.fetch('tampa-bay')
    expect(appFetch.mock.calls[0][0]).toBe('/api/v1/regions/tampa-bay/alerts')
    expect(upstreamFetch.mock.calls[0][0]).toBe('https://api.weather.gov/alerts/active?area=FL')
    expect(env.kind).toBe('advisory')
    expect(env.data).toMatchObject({ regionId: 'tampa-bay', statewideCount: statewide.features.length })
    // None of the recorded statewide alerts cover Hillsborough, Pinellas, Pasco or Manatee.
    expect(env.data.alerts).toHaveLength(0)
  })

  it('rejects on failure and never returns an invented advisory', async () => {
    stubLocalApi(recordedUpstreams(['alerts']))
    await expect(nwsAlertsAdapter.fetch('tampa-bay')).rejects.toThrow()
  })
})
