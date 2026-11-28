import type { RegionConfig } from '../regions.ts'
import type { AirportObservation, AlertsPayload, FeedEnvelope, FlightCategory, GeoFeatureCollection, Storm, WeatherAlert } from '../types.ts'
import { SOURCES } from '../sources/catalog.ts'
import { evaluate, levelChange, type LevelChange } from './engine.ts'
import { contentId } from './hash.ts'
import { ASSESSED_EVENTS, ALERT_RULES } from './rules.ts'
import type { AssessmentDomain, AssessmentLevel, AssessmentSet, EvaluationInput } from './types.ts'

// Hypothetical "What if" scenarios. Structured, validated assumptions are
// applied to a deep copy of the current input and run through the same rules.
// Nothing here touches live state: the input is cloned, and every injected
// record is marked hypothetical.

export type ScenarioAssumption =
  | { kind: 'alert'; event: string; ugc: string }
  | { kind: 'cone' }
  | { kind: 'airport-category'; icao: string; category: FlightCategory }
  | { kind: 'source-unavailable'; source: ScenarioSource }

export type ScenarioSource = 'alerts' | 'storms' | 'airports' | 'waterLevels'

export const SCENARIO_SOURCES: readonly ScenarioSource[] = ['alerts', 'storms', 'airports', 'waterLevels']
export const MAX_ASSUMPTIONS = 6
const CATEGORIES: readonly FlightCategory[] = ['VFR', 'MVFR', 'IFR', 'LIFR']

/** Reject anything that is not a known, in-scope structured assumption. */
export function validateAssumptions(list: unknown, region: RegionConfig): { ok: true; assumptions: ScenarioAssumption[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(list)) return { ok: false, errors: ['Assumptions must be a list.'] }
  if (list.length === 0) return { ok: false, errors: ['Add at least one assumption.'] }
  if (list.length > MAX_ASSUMPTIONS) return { ok: false, errors: [`At most ${MAX_ASSUMPTIONS} assumptions.`] }
  const errors: string[] = []
  list.forEach((a, i) => {
    const n = `Assumption ${i + 1}`
    if (typeof a !== 'object' || a === null) return errors.push(`${n} is not an object.`)
    const o = a as Record<string, unknown>
    switch (o.kind) {
      case 'alert':
        if (typeof o.event !== 'string' || !ASSESSED_EVENTS.includes(o.event)) errors.push(`${n}: unknown or unassessed alert event.`)
        if (typeof o.ugc !== 'string' || !region.alertUgc.includes(o.ugc)) errors.push(`${n}: zone is not in the region scope.`)
        break
      case 'cone':
        break
      case 'airport-category':
        if (typeof o.icao !== 'string' || !region.airports.some((x) => x.icao === o.icao)) errors.push(`${n}: airport is not configured.`)
        if (typeof o.category !== 'string' || !CATEGORIES.includes(o.category as FlightCategory)) errors.push(`${n}: unknown flight category.`)
        break
      case 'source-unavailable':
        if (typeof o.source !== 'string' || !SCENARIO_SOURCES.includes(o.source as ScenarioSource)) errors.push(`${n}: unknown source.`)
        break
      default:
        errors.push(`${n}: unknown assumption type.`)
    }
    const allowed: Record<string, string[]> = { alert: ['kind', 'event', 'ugc'], cone: ['kind'], 'airport-category': ['kind', 'icao', 'category'], 'source-unavailable': ['kind', 'source'] }
    const extra = Object.keys(o).filter((k) => !(allowed[o.kind as string] ?? []).includes(k))
    if (extra.length) errors.push(`${n}: unexpected fields ${extra.join(', ')}.`)
  })
  return errors.length ? { ok: false, errors } : { ok: true, assumptions: list as ScenarioAssumption[] }
}

function hypoEnvelope<T>(base: FeedEnvelope<T> | null, data: T, source: FeedEnvelope<T>['source'], kind: FeedEnvelope<T>['kind'], now: number): FeedEnvelope<T> {
  if (base) return { ...base, data }
  // No real data existed: the envelope holds only scenario records and is flagged incomplete by the caller.
  const t = new Date(now).toISOString()
  return { source, kind, origin: 'synthetic', servedFrom: 'fixture', retrievedAt: null, sourceTime: t, data, notes: ['hypothetical-scenario'] }
}

/** A rectangle slightly larger than the region box, standing in for a forecast cone over the region. */
function coneOver(region: RegionConfig): GeoFeatureCollection {
  const [w, s, e, n] = region.bounds
  const ring = [[w - 1, s - 1], [e + 1, s - 1], [e + 1, n + 1], [w - 1, n + 1], [w - 1, s - 1]]
  return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { kind: 'cone', hypothetical: true } }] }
}

/** Apply assumptions to a deep copy of the input. The original is never modified. */
export function applyAssumptions(base: EvaluationInput, assumptions: readonly ScenarioAssumption[]): EvaluationInput {
  const input: EvaluationInput = structuredClone(base)
  const incomplete = new Set(input.incompleteInputs ?? [])
  const unavailable = new Set(input.hypotheticallyUnavailable ?? [])
  const now = input.now
  let n = 0
  for (const a of assumptions) {
    n++
    if (a.kind === 'source-unavailable') {
      input[a.source] = null
      if (a.source === 'storms') input.cones = {}
      unavailable.add(a.source)
    } else if (a.kind === 'alert') {
      const domainHigh = [...ALERT_RULES.weather.high, ...ALERT_RULES.coastal.high].includes(a.event)
      const alert: WeatherAlert = {
        id: `hypothetical:alert-${n}`,
        event: a.event,
        severity: domainHigh ? 'Severe' : 'Moderate',
        urgency: 'Expected',
        certainty: 'Likely',
        headline: `Hypothetical ${a.event} (scenario)`,
        areaDesc: `Hypothetical, zone ${a.ugc}`,
        matchedUgc: [a.ugc],
        sent: new Date(now).toISOString(),
        onset: new Date(now).toISOString(),
        expires: new Date(now + 6 * 3_600_000).toISOString(),
        ends: new Date(now + 6 * 3_600_000).toISOString(),
        url: null,
      }
      if (!input.alerts) incomplete.add('alerts')
      const payload: AlertsPayload = input.alerts
        ? { ...input.alerts.data, alerts: [...input.alerts.data.alerts, alert] }
        : { regionId: input.region.id, alerts: [alert], statewideCount: 0, supersededCount: 0, invalidCount: 0 }
      input.alerts = hypoEnvelope(input.alerts, payload, SOURCES.nwsAlerts, 'advisory', now)
    } else if (a.kind === 'cone') {
      const storm: Storm = {
        id: `hypothetical:storm-${n}`,
        name: 'Hypothetical system',
        classification: 'TS',
        coord: [input.region.center[0] - 3, input.region.center[1] - 3],
        intensityKt: null,
        pressureMb: null,
        movementDirDeg: null,
        movementSpeedMph: null,
        lastUpdate: new Date(now).toISOString(),
        advisoryNumber: 'H',
      }
      if (!input.storms) incomplete.add('storms')
      input.storms = hypoEnvelope(input.storms, [...(input.storms?.data ?? []), storm], SOURCES.nhc, 'advisory', now)
      input.cones = { ...input.cones, [storm.id]: { status: 'ok', geometry: { stormId: storm.id, advisoryNumber: 'H', issuance: null, track: null, cone: coneOver(input.region) } } }
    } else {
      const cfg = input.region.airports.find((x) => x.icao === a.icao)!
      const obs: AirportObservation = {
        icao: a.icao,
        name: cfg.name,
        coord: [cfg.coord[0], cfg.coord[1]],
        observedAt: new Date(now).toISOString(),
        flightCategory: a.category,
        visibility: null,
        windDirectionDeg: null,
        windSpeedKt: null,
        windGustKt: null,
        ceilingFt: null,
        rawMetar: `HYPOTHETICAL ${a.icao} ${a.category} (scenario)`,
        rawTaf: null,
        tafIssuedAt: null,
      }
      if (!input.airports) incomplete.add('airports')
      const list = (input.airports?.data ?? []).filter((x) => x.icao !== a.icao)
      input.airports = hypoEnvelope(input.airports, [...list, obs], SOURCES.awc, 'observation', now)
    }
  }
  input.incompleteInputs = [...incomplete]
  input.hypotheticallyUnavailable = [...unavailable]
  return input
}

export interface DomainChange {
  domain: AssessmentDomain
  baseline: AssessmentLevel
  hypothetical: AssessmentLevel
  direction: LevelChange
  newRules: string[]
}

export interface ScenarioResult {
  /** When the scenario was evaluated: the baseline is the snapshot taken at this time, not live data. */
  evaluatedAt: string
  /** Content identifier of the baseline assessment set used for this scenario. */
  baselineSnapshotId: string
  /** Content identifier of the input data (clock excluded), to tell whether live data has changed since. */
  inputDataId: string
  assumptions: ScenarioAssumption[]
  baseline: AssessmentSet
  hypothetical: AssessmentSet
  changes: DomainChange[]
}

/** Identifier of an input's data, ignoring the evaluation time. */
export function inputDataId(input: EvaluationInput): string {
  return contentId({ ...input, now: undefined })
}

/** Evaluate the current input and the same input with the assumptions applied. */
export function runScenario(base: EvaluationInput, assumptions: readonly ScenarioAssumption[]): ScenarioResult {
  const baseline = evaluate(base)
  const hypothetical = evaluate(applyAssumptions(base, assumptions), { hypothetical: true })
  const changes = (['weather', 'coastal', 'aviation'] as const).map((d) => {
    const b = baseline[d]
    const h = hypothetical[d]
    const before = new Set(b.triggeredRules.map((r) => r.ruleId))
    return {
      domain: d,
      baseline: b.level,
      hypothetical: h.level,
      direction: levelChange(b.level, h.level),
      newRules: [...new Set(h.triggeredRules.map((r) => r.ruleId))].filter((r) => !before.has(r)),
    } satisfies DomainChange
  })
  return { evaluatedAt: baseline.evaluatedAt, baselineSnapshotId: contentId(baseline), inputDataId: inputDataId(base), assumptions: [...assumptions], baseline, hypothetical, changes }
}
