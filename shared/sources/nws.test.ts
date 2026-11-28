import { describe, expect, it } from 'vitest'
import { alertsUrl, forecastUrl, normalizeAlerts, normalizeForecast, normalizeObservation, observationUrl } from './nws.ts'
import { TAMPA_BAY } from '../regions.ts'
import observation from '../../test/fixtures/nws-observation-ktpa.json'
import forecast from '../../test/fixtures/nws-forecast-tbw.json'
import statewide from '../../test/fixtures/nws-alerts-fl-statewide.json'

// Recorded 2026-11-28 02:4x UTC.
const RECORDED = Date.parse('2026-11-28T02:45:00Z')

/** Test-only alert built from a recorded one, re-scoped to the given UGC codes. */
function alertWith(id: string, ugc: string[], over: Record<string, unknown> = {}) {
  const base = statewide.features[0]
  return { ...base, id, properties: { ...base.properties, id, geocode: { UGC: ugc, SAME: [] }, references: [], ...over } }
}
const fc = (...features: unknown[]) => ({ type: 'FeatureCollection', features })

describe('NWS URLs come only from region configuration', () => {
  it('builds fixed api.weather.gov URLs', () => {
    expect(observationUrl(TAMPA_BAY)).toBe('https://api.weather.gov/stations/KTPA/observations/latest')
    expect(forecastUrl(TAMPA_BAY)).toBe('https://api.weather.gov/gridpoints/TBW/71,98/forecast')
    expect(alertsUrl(TAMPA_BAY)).toBe('https://api.weather.gov/alerts/active?area=FL')
  })
})

describe('normalizeObservation', () => {
  it('maps a recorded station observation with its own observation time', () => {
    const o = normalizeObservation(observation)!
    expect(o).toMatchObject({ stationId: 'KTPA', observedAt: '2026-11-28T02:15:00.000Z', description: 'Clear', temperatureC: 16 })
  })

  it('rejects values in an unexpected unit instead of misreading them', () => {
    const body = structuredClone(observation)
    body.properties.temperature = { unitCode: 'wmoUnit:degF', value: 61, qualityControl: 'V' }
    expect(normalizeObservation(body)!.temperatureC).toBeNull()
  })

  it('returns null for malformed or timestamp-less payloads', () => {
    expect(normalizeObservation(null)).toBeNull()
    expect(normalizeObservation({ properties: { stationId: 'KTPA' } })).toBeNull()
    expect(normalizeObservation({ properties: { stationId: 'KTPA', timestamp: 'not a date' } })).toBeNull()
  })
})

describe('normalizeForecast', () => {
  it('keeps the forecaster update time and the period validity, so it reads as a forecast', () => {
    const f = normalizeForecast(forecast, 'TBW')!
    expect(f.updatedAt).toBe('2026-11-27T18:57:29.000Z')
    expect(f.periods).toHaveLength(4)
    expect(f.periods[0]).toMatchObject({ name: expect.any(String), startTime: expect.any(String), endTime: expect.any(String) })
  })

  it('skips malformed periods and returns null when none are usable', () => {
    expect(normalizeForecast({ properties: { periods: [{ name: 'x' }] } }, 'TBW')).toBeNull()
    expect(normalizeForecast({ properties: {} }, 'TBW')).toBeNull()
  })
})

describe('normalizeAlerts geographic scope', () => {
  it('drops the recorded statewide alerts, none of which cover the four counties', () => {
    const r = normalizeAlerts(statewide, TAMPA_BAY, RECORDED)!
    expect(r.statewideCount).toBe(9)
    expect(r.alerts).toEqual([])
  })

  it('keeps alerts whose county or zone codes are in scope and reports which matched', () => {
    const r = normalizeAlerts(
      fc(alertWith('urn:oid:a', ['FLZ151', 'FLZ999']), alertWith('urn:oid:b', ['FLC103']), alertWith('urn:oid:c', ['FLC069'])),
      TAMPA_BAY,
      RECORDED,
    )!
    expect(r.alerts.map((a) => [a.id, a.matchedUgc])).toEqual(
      expect.arrayContaining([['urn:oid:a', ['FLZ151']], ['urn:oid:b', ['FLC103']]]),
    )
    expect(r.alerts).toHaveLength(2)
    expect(r.statewideCount).toBe(3)
  })

  it('drops superseded, ended, test and exercise messages', () => {
    const r = normalizeAlerts(
      fc(
        alertWith('urn:oid:old', ['FLZ151']),
        alertWith('urn:oid:new', ['FLZ151'], { references: [{ identifier: 'urn:oid:old', '@id': 'https://api.weather.gov/alerts/urn:oid:old' }] }),
        alertWith('urn:oid:ended', ['FLZ151'], { ends: '2026-11-28T01:00:00Z', expires: '2026-11-28T01:00:00Z' }),
        alertWith('urn:oid:test', ['FLZ151'], { status: 'Test' }),
        alertWith('urn:oid:exercise', ['FLZ151'], { status: 'Exercise' }),
      ),
      TAMPA_BAY,
      RECORDED,
    )!
    expect(r.alerts.map((a) => a.id)).toEqual(['urn:oid:new'])
    expect(r.supersededCount).toBe(1)
  })

  it('sorts most severe first and links to the NWS record', () => {
    const r = normalizeAlerts(
      fc(alertWith('urn:oid:minor', ['FLZ050'], { severity: 'Minor' }), alertWith('urn:oid:extreme', ['FLZ050'], { severity: 'Extreme' })),
      TAMPA_BAY,
      RECORDED,
    )!
    expect(r.alerts.map((a) => a.severity)).toEqual(['Extreme', 'Minor'])
    expect(r.alerts[0].url).toBe('https://api.weather.gov/alerts/urn:oid:extreme')
  })

  it('returns null for a payload that is not a feature collection', () => {
    expect(normalizeAlerts({ title: 'error' }, TAMPA_BAY, RECORDED)).toBeNull()
    expect(normalizeAlerts('<html>', TAMPA_BAY, RECORDED)).toBeNull()
  })
})
