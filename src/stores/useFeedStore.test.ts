import { beforeEach, describe, expect, it } from 'vitest'
import { useFeedStore } from './useFeedStore'
import type { AlertsPayload, FeedEnvelope } from '@/types'
import { SOURCES } from '@shared/sources/catalog.ts'

const payload = (n: number): AlertsPayload => ({ regionId: 'tampa-bay', alerts: [], statewideCount: n, supersededCount: 0, invalidCount: 0 })
const env = (n: number, origin: FeedEnvelope<AlertsPayload>['origin'] = 'upstream'): FeedEnvelope<AlertsPayload> => ({
  source: SOURCES.nwsAlerts,
  kind: 'advisory',
  origin,
  servedFrom: origin === 'upstream' ? 'network' : 'fixture',
  retrievedAt: '2026-11-28T02:00:00.000Z',
  sourceTime: '2026-11-28T02:00:00.000Z',
  data: payload(n),
})

beforeEach(() => {
  useFeedStore.setState(useFeedStore.getInitialState(), true)
})

describe('useFeedStore retention rule', () => {
  it('stores successful results with their region', () => {
    useFeedStore.getState().applySuccess('alerts', 'tampa-bay', env(3))
    expect(useFeedStore.getState().results.alerts).toMatchObject({ regionId: 'tampa-bay', servedFrom: 'network', data: { statewideCount: 3 } })
  })

  it('keeps the last good copy on failure, marked cached with its original times', () => {
    const s = useFeedStore.getState()
    s.applySuccess('alerts', 'tampa-bay', env(3))
    s.applyFailure('alerts', 'tampa-bay', 'HTTP 503')
    expect(useFeedStore.getState().results.alerts).toMatchObject({
      servedFrom: 'stale-cache',
      upstreamError: 'HTTP 503',
      sourceTime: '2026-11-28T02:00:00.000Z',
      data: { statewideCount: 3 },
    })
  })

  it('holds nothing after a failure when no good copy exists (no substitute data)', () => {
    useFeedStore.getState().applyFailure('alerts', 'tampa-bay', 'HTTP 503')
    expect(useFeedStore.getState().results.alerts).toBeNull()
  })

  it('never carries demonstration data over into a failed live refresh', () => {
    const s = useFeedStore.getState()
    s.applySuccess('alerts', 'tampa-bay', env(3, 'historical'))
    s.applyFailure('alerts', 'tampa-bay', 'HTTP 503')
    expect(useFeedStore.getState().results.alerts).toBeNull()
  })

  it('does not keep a copy for a different region', () => {
    const s = useFeedStore.getState()
    s.applySuccess('alerts', 'tampa-bay', env(3))
    s.applyFailure('alerts', 'other-region', 'HTTP 503')
    expect(useFeedStore.getState().results.alerts).toBeNull()
  })
})
