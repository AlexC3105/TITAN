// @vitest-environment jsdom
//
// Input reconciliation checks: the data states and freshness rules the
// intelligence engine relies on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { dataState } from '@/services/dataState'
import { useFeedStore } from '@/stores/useFeedStore'
import { useAppStore } from '@/stores/useAppStore'
import { FeedHealthPanel } from '@/components/FeedHealthPanel'
import { AlertsPanel } from '@/components/AlertsPanel'
import { AirportsPanel } from '@/components/AirportsPanel'
import { normalizeAlerts } from '@shared/sources/nws.ts'
import { TAMPA_BAY } from '@shared/regions.ts'
import { SOURCES } from '@shared/sources/catalog.ts'
import { HOUR, MIN, NOW, airports, alert, alerts, envelope } from '../../test/intelInput'

beforeEach(() => {
  useFeedStore.setState(useFeedStore.getInitialState(), true)
  useAppStore.setState(useAppStore.getInitialState(), true)
})
afterEach(cleanup)

describe('timestamps: a recent retrieval never makes an old product look current', () => {
  const now = Date.now()
  it('an observation or forecast without its own time is stale, however recently retrieved', () => {
    for (const kind of ['observation', 'forecast', 'imagery'] as const) {
      expect(dataState(envelope(1, { kind, sourceTime: null, retrievedAt: new Date(now).toISOString() }), 2 * HOUR, now), kind).toBe('stale')
    }
  })
  it('an advisory list is "as of" its retrieval', () => {
    expect(dataState(envelope(1, { kind: 'advisory', sourceTime: null, retrievedAt: new Date(now - MIN).toISOString() }), 15 * MIN, now)).toBe('live')
  })
})

describe('malformed or partial responses are never read as "no hazards"', () => {
  it('counts unreadable actual alerts instead of dropping them silently, and ignores cancellations', () => {
    const base = { properties: { id: 'urn:oid:x', status: 'Actual', event: 'Tornado Warning', geocode: { UGC: ['FLZ151'] }, ends: '2099-01-01T00:00:00Z' } }
    const body = {
      features: [
        null,
        { nope: true },
        { properties: { status: 'Actual', event: 'Tornado Warning', geocode: { UGC: ['FLZ151'] } } },
        { properties: { id: 'urn:oid:y', status: 'Actual', event: 'Tornado Warning' } },
        { properties: { ...base.properties, id: 'urn:oid:z', messageType: 'Cancel' } },
        base,
      ],
    }
    const r = normalizeAlerts(body, TAMPA_BAY, Date.parse('2026-11-28T00:00:00Z'))!
    expect(r.invalidCount).toBe(4)
    expect(r.alerts.map((a) => a.id)).toEqual(['urn:oid:x'])
  })
})

describe('demonstration data never shows an operational health status', () => {
  it('feed health shows Demo sample, not Responding (formerly Healthy), for historical samples', () => {
    const t = Date.now()
    const recs = useFeedStore.getState().records
    useFeedStore.setState({
      records: { ...recs, alerts: { ...recs.alerts, lastAttemptAt: t, lastSuccessAt: t } },
      results: { ...useFeedStore.getState().results, alerts: { ...alerts([], { origin: 'historical', servedFrom: 'fixture', retrievedAt: null }), regionId: 'tampa-bay' } },
    })
    render(<FeedHealthPanel />)
    const row = screen.getByText('NWS alerts').closest('li')!
    expect(row.textContent).toContain('Demo sample')
    expect(row.textContent).not.toMatch(/Healthy|Responding/)
  })
})

describe('per-item freshness and alert expiry at display time', () => {
  it('a cached alert list never shows an alert that has since ended', () => {
    const t = Date.now()
    const ended = alert('Tornado Warning', ['FLZ151'], { ends: new Date(t - MIN).toISOString(), expires: new Date(t - MIN).toISOString() })
    const active = alert('Flood Watch', ['FLZ151'], { ends: new Date(t + HOUR).toISOString() })
    useFeedStore.setState({ results: { ...useFeedStore.getState().results, alerts: { ...alerts([ended, active], { retrievedAt: new Date(t - 5 * MIN).toISOString(), sourceTime: new Date(t - 5 * MIN).toISOString() }), regionId: 'tampa-bay' } } })
    render(<AlertsPanel />)
    expect(screen.queryByText('Tornado Warning')).toBeNull()
    expect(screen.getByText('Flood Watch')).toBeTruthy()
    expect(document.body.textContent).toMatch(/1 expired since retrieval/)
  })

  // The airport fixtures are anchored to the recorded timestamp NOW, so the clock is pinned
  // relative to NOW (only Date is faked, and real timers are restored after each case).
  const renderAirportsAt = (clock: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(clock)
    const env = airports()
    env.data[1] = { ...env.data[1], observedAt: new Date(clock - 3 * HOUR).toISOString() }
    useFeedStore.setState({ results: { ...useFeedStore.getState().results, airports: { ...envelope(env.data, { kind: 'observation', source: SOURCES.awc, sourceTime: new Date(clock - 20 * MIN).toISOString() }), regionId: 'tampa-bay' } } })
    render(<AirportsPanel />)
    const layouts = (icao: string) => screen.getAllByText(icao).map((el) => (el.closest('tr') ?? el.closest('li'))!)
    return { kpie: layouts('KPIE'), ktpa: layouts('KTPA') }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('marks an individual stale airport even when the feed itself is fresh', () => {
    // Several pinned clock values, so the result never depends on the real system date.
    for (const clock of [NOW, NOW + 30 * MIN, NOW + 90 * MIN]) {
      const { kpie, ktpa } = renderAirportsAt(clock)
      // Both layouts (table for wider screens, cards for narrow ones) mark the stale airport, and only it.
      expect(kpie).toHaveLength(2)
      for (const el of kpie) expect(el.textContent).toContain('(stale)')
      for (const el of ktpa) expect(el.textContent).not.toContain('(stale)')
      cleanup()
    }
    // The two-hour limit is unchanged: KTPA, observed 20 minutes before NOW, is 2 h 1 min old here.
    const late = renderAirportsAt(NOW + 101 * MIN)
    for (const el of [...late.kpie, ...late.ktpa]) expect(el.textContent).toContain('(stale)')
  })
})
