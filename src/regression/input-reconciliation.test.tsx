// @vitest-environment jsdom
//
// Input reconciliation checks: the data states and freshness rules the
// intelligence engine relies on.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
import { HOUR, MIN, airports, alert, alerts, envelope } from '../../test/intelInput'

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

  it('marks an individual stale airport even when the feed itself is fresh', () => {
    const env = airports()
    env.data[1] = { ...env.data[1], observedAt: new Date(Date.now() - 3 * HOUR).toISOString() }
    useFeedStore.setState({ results: { ...useFeedStore.getState().results, airports: { ...envelope(env.data, { kind: 'observation', source: SOURCES.awc, sourceTime: new Date(Date.now() - 20 * MIN).toISOString() }), regionId: 'tampa-bay' } } })
    render(<AirportsPanel />)
    // Both layouts (table for wider screens, cards for narrow ones) mark the stale airport, and only it.
    const [row, card] = [screen.getAllByText('KPIE').find((e) => e.closest('tr'))!.closest('tr')!, screen.getAllByText('KPIE').find((e) => e.closest('li'))!.closest('li')!]
    expect(row.textContent).toContain('(stale)')
    expect(card.textContent).toContain('(stale)')
    for (const el of screen.getAllByText('KTPA')) expect((el.closest('tr') ?? el.closest('li'))!.textContent).not.toContain('(stale)')
  })
})
