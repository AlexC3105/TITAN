import type { AirportObservation, FeedEnvelope, Storm, WaterLevelReading, WeatherAlert } from '../types.ts'
import { SOURCES } from '../sources/catalog.ts'
import { alertTiming, itemFreshness } from '../freshness.ts'
import { coneIntersectsBox } from './geometry.ts'
import { ALERT_RULES, CONSIDERATIONS, INPUT_MAX_AGE_MS, LIMITATIONS, RULE_SET_VERSION } from './rules.ts'
import type {
  Assessment,
  AssessmentDomain,
  AssessmentLevel,
  AssessmentMode,
  AssessmentScope,
  AssessmentSet,
  Completeness,
  EvaluationInput,
  Evidence,
  MissingInput,
  RuleHit,
} from './types.ts'

// Deterministic rule evaluation (rule set TITAN-OI 1.0.0, docs/intelligence-rules.md).
// Pure: the same input always gives the same output. The clock is an input.

const RANK: Record<AssessmentLevel, number> = { unknown: 0, low: 1, elevated: 2, high: 3 }
const LEVEL_WORD: Record<AssessmentLevel, string> = { unknown: 'Unknown', low: 'Low', elevated: 'Elevated', high: 'High' }

export function maxLevel(levels: readonly AssessmentLevel[]): AssessmentLevel {
  return levels.reduce<AssessmentLevel>((m, l) => (RANK[l] > RANK[m] ? l : m), 'unknown')
}

/** Severity order of two known levels. Unknown is not a severity: use levelChange for transitions. */
export function compareLevels(a: Exclude<AssessmentLevel, 'unknown'>, b: Exclude<AssessmentLevel, 'unknown'>): number {
  return RANK[a] - RANK[b]
}

export type LevelChange = 'raised' | 'lowered' | 'unchanged' | 'became-unknown' | 'became-known'

/**
 * How a level changed. Unknown means "cannot assess", not "lower": High to
 * Unknown is reported as became-unknown, never as an improvement.
 */
export function levelChange(before: AssessmentLevel, after: AssessmentLevel): LevelChange {
  if (before === after) return 'unchanged'
  if (after === 'unknown') return 'became-unknown'
  if (before === 'unknown') return 'became-known'
  return RANK[after] > RANK[before] ? 'raised' : 'lowered'
}

/** Where the evaluated inputs came from. Mixed live and demonstration inputs are flagged, never blended silently. */
export function inputProvenance(input: EvaluationInput): AssessmentSet['provenance'] {
  const envs = [input.alerts, input.storms, input.airports, input.waterLevels].filter((e): e is FeedEnvelope<never> => e !== null)
  const real = envs.filter((e) => !(e.notes ?? []).includes('hypothetical-scenario'))
  if (real.length === 0) return 'empty'
  const live = real.some((e) => e.origin === 'upstream')
  const demo = real.some((e) => e.origin !== 'upstream')
  return live && demo ? 'mixed' : live ? 'live' : 'demonstration'
}

// --- Input usability ---------------------------------------------------------------

interface Usability {
  /** Data is present and may provide positive evidence. */
  present: boolean
  /** Present, current, complete and real: may support Low. */
  canEstablishLow: boolean
  missing: MissingInput[]
}

function referenceTime(env: FeedEnvelope<unknown>): string | null {
  return env.kind === 'advisory' ? (env.sourceTime ?? env.retrievedAt) : env.sourceTime
}

function usability(input: EvaluationInput, key: string, label: string, env: FeedEnvelope<unknown> | null, maxAgeMs: number): Usability {
  if (!env) {
    const hypo = input.hypotheticallyUnavailable?.includes(key)
    return {
      present: false,
      canEstablishLow: false,
      missing: [{ input: label, reason: hypo ? 'hypothetically-unavailable' : 'unavailable', detail: hypo ? 'Made unavailable by the scenario.' : 'No data could be retrieved.' }],
    }
  }
  const missing: MissingInput[] = []
  const fresh = itemFreshness(referenceTime(env), maxAgeMs, input.now)
  if (fresh === 'missing') missing.push({ input: label, reason: 'no-timestamp', detail: 'The data carries no usable time.' })
  if (fresh === 'stale') missing.push({ input: label, reason: 'stale', detail: `Older than ${Math.round(maxAgeMs / 60_000)} minutes.` })
  if ((env.invalidRecords ?? 0) > 0) missing.push({ input: label, reason: 'invalid', detail: `${env.invalidRecords} records could not be read.` })
  if (input.incompleteInputs?.includes(key)) missing.push({ input: label, reason: 'unavailable', detail: 'The real data was unavailable. Only scenario changes are present.' })
  return { present: true, canEstablishLow: missing.length === 0, missing }
}

// --- Evidence ----------------------------------------------------------------------

const hypothetical = (ref: string) => ref.startsWith('hypothetical:')

function provenance(env: FeedEnvelope<unknown>, ref: string): Pick<Evidence, 'retrievedAt' | 'servedFrom' | 'origin'> {
  if (hypothetical(ref)) return { retrievedAt: null, servedFrom: 'hypothetical', origin: 'hypothetical' }
  return { retrievedAt: env.retrievedAt, servedFrom: env.servedFrom, origin: env.origin }
}

function alertEvidence(env: FeedEnvelope<unknown>, a: WeatherAlert): Evidence {
  const until = a.ends ?? a.expires
  return {
    fact: { type: 'alert', event: a.event, zones: [...a.matchedUgc], onset: a.onset, until },
    sourceId: SOURCES.nwsAlerts.id,
    sourceName: SOURCES.nwsAlerts.name,
    attribution: SOURCES.nwsAlerts.attribution,
    kind: hypothetical(a.id) ? 'hypothetical' : 'official-advisory',
    ref: a.id,
    label: `${a.event} (${a.matchedUgc.join(', ')})`,
    productTime: a.sent,
    ...provenance(env, a.id),
    detail: [a.onset ? `Onset ${a.onset}` : null, until ? `until ${until}` : 'no valid end time'].filter(Boolean).join(', '),
  }
}

function stormEvidence(env: FeedEnvelope<unknown>, s: Storm, advisory: string | null): Evidence {
  return {
    fact: { type: 'cone', stormId: s.id, stormName: s.name, classification: s.classification, advisory: advisory ?? s.advisoryNumber },
    sourceId: SOURCES.nhc.id,
    sourceName: SOURCES.nhc.name,
    attribution: SOURCES.nhc.attribution,
    kind: hypothetical(s.id) ? 'hypothetical' : 'official-forecast',
    ref: s.id,
    label: `${s.classification} ${s.name}: 5-day forecast cone intersects the region boundary box`,
    productTime: s.lastUpdate,
    ...provenance(env, s.id),
    detail: `Advisory ${advisory ?? s.advisoryNumber ?? 'n/a'}. Compared with a box around the four counties, not exact county outlines. The cone is the probable track of the center, not the storm size or its impacts.`,
  }
}

function airportEvidence(env: FeedEnvelope<unknown>, a: AirportObservation): Evidence {
  const ref = a.icao
  // Scenario records are marked in their raw text; real records keep their envelope provenance.
  const hypo = (a.rawMetar ?? '').startsWith('HYPOTHETICAL ')
  return {
    fact: { type: 'airport', icao: a.icao, category: a.flightCategory },
    sourceId: SOURCES.awc.id,
    sourceName: SOURCES.awc.name,
    attribution: SOURCES.awc.attribution,
    kind: hypo ? 'hypothetical' : 'official-observation',
    ref,
    label: `${a.icao} flight category ${a.flightCategory ?? 'not reported'}`,
    productTime: a.observedAt,
    ...(hypo ? { retrievedAt: null, servedFrom: 'hypothetical' as const, origin: 'hypothetical' as const } : provenance(env, ref)),
    detail: a.rawMetar ?? undefined,
  }
}

function residualEvidence(env: FeedEnvelope<unknown>, w: WaterLevelReading): Evidence {
  const sign = (w.anomalyFt ?? 0) > 0 ? '+' : ''
  return {
    fact: { type: 'tide', stationId: w.stationId, observedFt: w.observedFt ?? NaN, predictedFt: w.predictedFt ?? NaN, residualFt: w.anomalyFt ?? NaN, preliminary: w.quality === 'p' },
    sourceId: SOURCES.coops.id,
    sourceName: SOURCES.coops.name,
    attribution: SOURCES.coops.attribution,
    kind: 'derived',
    ref: w.stationId,
    label: `${w.stationName}: observed minus predicted tide ${sign}${w.anomalyFt?.toFixed(3)} ft`,
    productTime: w.observedAt,
    ...provenance(env, w.stationId),
    detail: `Observed ${w.observedFt} ft, predicted ${w.predictedFt} ft above MLLW${w.quality === 'p' ? ', preliminary' : ''}. Context only, not a flood criterion.`,
  }
}

// --- Shared assembly ------------------------------------------------------------------

function completeness(required: number, missing: MissingInput[]): Completeness {
  const affected = new Set(missing.map((m) => m.input)).size
  const usable = Math.max(0, required - affected)
  return { status: affected === 0 ? 'complete' : usable === 0 ? 'insufficient' : 'partial', required, usable, missing }
}

function modeFor(hits: RuleHit[], level: AssessmentLevel, demo: boolean, hypo: boolean): AssessmentMode {
  if (hypo) return 'hypothetical'
  if (demo) return 'demonstration'
  const deciding = hits.filter((h) => h.level === level)
  return deciding.length > 0 && deciding.every((h) => h.basis === 'forecast') ? 'forecast' : 'current'
}

function isDemo(...envs: (FeedEnvelope<unknown> | null)[]): boolean {
  return envs.some((e) => e !== null && e.origin !== 'upstream' && !(e.notes ?? []).includes('hypothetical-scenario'))
}

function considerationsFor(hits: RuleHit[], domain: AssessmentDomain): string[] {
  const out: string[] = []
  for (const h of hits) {
    const key = domain === 'aviation' ? (h.level === 'high' ? 'A-HIGH' : h.level === 'elevated' ? 'A-ELEVATED' : '') : h.ruleId
    for (const c of CONSIDERATIONS[key] ?? []) if (!out.includes(c)) out.push(c)
  }
  return out
}

function assemble(
  domain: AssessmentDomain,
  scope: AssessmentScope,
  input: EvaluationInput,
  hits: RuleHit[],
  lowAllowed: boolean,
  required: number,
  missing: MissingInput[],
  context: Evidence[],
  demo: boolean,
  hypo: boolean,
  lowReason: string,
): Assessment {
  const raised = hits.filter((h) => h.level !== 'low')
  const top = maxLevel(raised.map((h) => h.level))
  const level: AssessmentLevel = top !== 'unknown' ? top : lowAllowed ? 'low' : 'unknown'
  const comp = completeness(required, missing)
  const evidence = hits.flatMap((h) => h.evidence)
  let rationale: string
  if (level === 'unknown') {
    rationale = `Unknown: ${missing.map((m) => `${m.input} ${m.reason.replaceAll('-', ' ')}`).join(', ') || 'no usable evidence'}. Exposure cannot be assessed, and missing data is never treated as Low.`
  } else if (level === 'low') {
    rationale = `Low: ${lowReason}`
  } else {
    const deciding = raised.filter((h) => h.level === level)
    rationale = `${LEVEL_WORD[level]}: ${deciding.map((h) => `${h.summary} (${h.ruleId})`).join('. ')}.`
  }
  if (level !== 'unknown' && comp.status !== 'complete') {
    rationale += ` Assessment is incomplete: ${comp.missing.map((m) => `${m.input} ${m.reason.replaceAll('-', ' ')}`).join(', ')}.`
  }
  return {
    domain,
    scope,
    level,
    mode: modeFor(hits, level, demo, hypo),
    evaluatedAt: new Date(input.now).toISOString(),
    ruleSetVersion: RULE_SET_VERSION,
    triggeredRules: hits,
    evidence,
    context,
    rationale,
    completeness: comp,
    limitations: [...LIMITATIONS[domain]],
    considerations: considerationsFor(raised, domain),
  }
}

function regionScope(input: EvaluationInput): AssessmentScope {
  return { regionId: input.region.id, regionName: input.region.name, kind: 'region' }
}

/** In-scope alerts whose event is in one of the given lists, grouped by timing (G-SCOPE, G-ACTIVE, G-ONSET, G-TIMING). */
function matchingAlerts(input: EvaluationInput, list: readonly string[]) {
  const scope = new Set(input.region.alertUgc)
  const out = { active: [] as WeatherAlert[], pending: [] as WeatherAlert[], invalid: [] as WeatherAlert[] }
  for (const a of input.alerts?.data.alerts ?? []) {
    if (!list.includes(a.event) || !a.matchedUgc.some((u) => scope.has(u))) continue
    const t = alertTiming(a, input.now)
    if (t === 'active') out.active.push(a)
    else if (t === 'pending') out.pending.push(a)
    else if (t === 'invalid-timing') out.invalid.push(a)
  }
  return out
}

const eventNames = (list: WeatherAlert[]) => [...new Set(list.map((a) => a.event))].join(', ')

/** Alert rule hits, plus in-scope alerts whose timing cannot be trusted (reported as invalid inputs). */
function alertHits(input: EvaluationInput, domain: 'weather' | 'coastal'): { hits: RuleHit[]; invalid: MissingInput[] } {
  const env = input.alerts
  if (!env) return { hits: [], invalid: [] }
  const prefix = domain === 'weather' ? 'W' : 'C'
  const hits: RuleHit[] = []
  const warn = matchingAlerts(input, ALERT_RULES[domain].high)
  const watch = matchingAlerts(input, ALERT_RULES[domain].elevated)
  const groups = [[`${prefix}-WARN`, 'high', warn], [`${prefix}-WATCH`, 'elevated', watch]] as const
  for (const [ruleId, level, m] of groups) {
    if (m.active.length) hits.push({ ruleId, level, basis: 'current', summary: `${eventNames(m.active)} in effect for the region`, evidence: m.active.map((a) => alertEvidence(env, a)) })
    // G-ONSET: issued now but taking effect later. Official, but forecast exposure rather than current conditions.
    if (m.pending.length) hits.push({ ruleId, level, basis: 'forecast', summary: `${eventNames(m.pending)} issued for the region, taking effect later`, evidence: m.pending.map((a) => alertEvidence(env, a)) })
  }
  const invalid: MissingInput[] = [...warn.invalid, ...watch.invalid].map((a) => ({
    input: `NWS ${a.event} (${a.id})`,
    reason: 'invalid',
    detail: 'No valid end or expiry time, so it is not counted as in effect.',
  }))
  return { hits, invalid }
}

// --- Domains -----------------------------------------------------------------------

export function evaluateWeather(input: EvaluationInput, hypo = false): Assessment {
  const alerts = usability(input, 'alerts', 'NWS alert list', input.alerts, INPUT_MAX_AGE_MS.alertList)
  const storms = usability(input, 'storms', 'NHC active storm list', input.storms, INPUT_MAX_AGE_MS.stormList)
  const { hits, invalid } = alertHits(input, 'weather')
  const missing = [...alerts.missing, ...storms.missing, ...invalid]

  let required = 2
  let conesComplete = true
  const coneEvidence: Evidence[] = []
  const stormEnv = input.storms
  for (const s of stormEnv?.data ?? []) {
    required++
    const label = `NHC forecast cone for ${s.name}`
    if (itemFreshness(s.lastUpdate, INPUT_MAX_AGE_MS.stormAdvisory, input.now) !== 'fresh') {
      missing.push({ input: label, reason: 'stale', detail: 'The NHC advisory is older than 8 hours or has no time.' })
      conesComplete = false
      continue
    }
    const cone = input.cones[s.id]
    if (!cone || cone.status === 'unavailable') {
      missing.push({ input: label, reason: 'not-evaluated', detail: 'The forecast cone could not be retrieved.' })
      conesComplete = false
      continue
    }
    if (cone.status === 'ok' && cone.geometry && coneIntersectsBox(cone.geometry.cone, input.region.bounds)) {
      coneEvidence.push(stormEvidence(stormEnv as FeedEnvelope<unknown>, s, cone.geometry.advisoryNumber))
    }
  }
  if (coneEvidence.length) {
    hits.push({ ruleId: 'W-CONE', level: 'elevated', basis: 'forecast', summary: 'An NHC forecast cone intersects the region boundary box, an approximation of the four counties (forecast exposure, not confirmed local impact)', evidence: coneEvidence })
  }

  const lowAllowed = alerts.canEstablishLow && storms.canEstablishLow && conesComplete && invalid.length === 0
  return assemble('weather', regionScope(input), input, hits, lowAllowed, required, missing, [], isDemo(input.alerts, input.storms), hypo,
    'no assessed NWS weather alert is in effect for the region and no active NHC forecast cone intersects it. All required inputs are current.')
}

export function evaluateCoastal(input: EvaluationInput, hypo = false): Assessment {
  const alerts = usability(input, 'alerts', 'NWS alert list', input.alerts, INPUT_MAX_AGE_MS.alertList)
  const { hits, invalid } = alertHits(input, 'coastal')
  const missing = [...alerts.missing, ...invalid]
  const context: Evidence[] = []
  const wlEnv = input.waterLevels
  const stations = input.region.waterStations
  if (!wlEnv) {
    missing.push(...usability(input, 'waterLevels', 'CO-OPS water levels', null, INPUT_MAX_AGE_MS.waterLevel).missing)
  } else {
    for (const st of stations) {
      const w = wlEnv.data.find((x) => x.stationId === st.id)
      const label = `Tide station ${st.name}`
      // Valid comparison: same station, both values, a residual computed for the same timestamp, and a current reading.
      const fresh = itemFreshness(w?.observedAt, INPUT_MAX_AGE_MS.waterLevel, input.now)
      if (!w || w.observedFt === null || w.predictedFt === null || w.anomalyFt === null) {
        missing.push({ input: label, reason: 'unavailable', detail: 'No valid observed and predicted pair.' })
      } else if (fresh !== 'fresh') {
        missing.push({ input: label, reason: fresh === 'stale' ? 'stale' : 'no-timestamp', detail: 'The reading is older than 30 minutes or has no time.' })
      } else {
        context.push(residualEvidence(wlEnv, w))
      }
    }
  }
  return assemble('coastal', regionScope(input), input, hits, alerts.canEstablishLow && invalid.length === 0, 1 + stations.length, missing, context, isDemo(input.alerts, input.waterLevels), hypo,
    'no assessed NWS coastal alert is in effect for the region and the alert list is current. Tide residuals are shown as context only.')
}

function airportAssessment(input: EvaluationInput, icao: string, name: string, demo: boolean, hypo: boolean): Assessment {
  const env = input.airports
  const scope: AssessmentScope = { regionId: input.region.id, regionName: input.region.name, kind: 'airport', airportIcao: icao, airportName: name }
  const a = env?.data.find((x) => x.icao === icao)
  const missing: MissingInput[] = []
  const hits: RuleHit[] = []
  const label = `${icao} METAR`
  if (!env) {
    missing.push(...usability(input, 'airports', label, null, INPUT_MAX_AGE_MS.airportObservation).missing)
  } else if (!a || a.observedAt === null) {
    missing.push({ input: label, reason: 'unavailable', detail: 'No observation reported.' })
  } else {
    const fresh = itemFreshness(a.observedAt, INPUT_MAX_AGE_MS.airportObservation, input.now)
    if (fresh !== 'fresh') missing.push({ input: label, reason: fresh === 'stale' ? 'stale' : 'no-timestamp', detail: 'The observation is older than 2 hours or has no time.' })
    else if (!a.flightCategory) missing.push({ input: label, reason: 'invalid', detail: 'No recognised flight category.' })
    else {
      const ev = airportEvidence(env, a)
      const c = a.flightCategory
      if (c === 'LIFR' || c === 'IFR') hits.push({ ruleId: `A-${c}`, level: 'high', basis: 'current', summary: `${icao} reports ${c}`, evidence: [ev] })
      else if (c === 'MVFR') hits.push({ ruleId: 'A-MVFR', level: 'elevated', basis: 'current', summary: `${icao} reports MVFR`, evidence: [ev] })
      else hits.push({ ruleId: 'A-VFR', level: 'low', basis: 'current', summary: `${icao} reports VFR`, evidence: [ev] })
    }
  }
  const lowAllowed = hits.some((h) => h.ruleId === 'A-VFR')
  return assemble('aviation', scope, input, hits, lowAllowed, 1, missing, [], demo, hypo, `${icao} reports VFR in a current observation.`)
}

export function evaluateAviation(input: EvaluationInput, hypo = false): Assessment {
  const demo = isDemo(input.airports)
  const children = input.region.airports.map((a) => airportAssessment(input, a.icao, a.name, demo, hypo))
  const hits = children.flatMap((c) => c.triggeredRules)
  const missing = children.flatMap((c) => c.completeness.missing)
  // A-REGION: Low only when every configured airport is a valid VFR report.
  const lowAllowed = children.every((c) => c.level === 'low')
  const region = assemble('aviation', regionScope(input), input, hits, lowAllowed, children.length, missing, [], demo, hypo,
    'every configured airport reports VFR in a current observation.')
  return { ...region, children }
}

/** Evaluate every domain. Pure and repeatable. */
export function evaluate(input: EvaluationInput, opts: { hypothetical?: boolean } = {}): AssessmentSet {
  const hypo = opts.hypothetical === true
  const weather = evaluateWeather(input, hypo)
  const coastal = evaluateCoastal(input, hypo)
  const aviation = evaluateAviation(input, hypo)
  const modes = [weather.mode, coastal.mode, aviation.mode]
  const mode: AssessmentMode = hypo ? 'hypothetical' : modes.includes('demonstration') ? 'demonstration' : 'current'
  return { regionId: input.region.id, evaluatedAt: new Date(input.now).toISOString(), ruleSetVersion: RULE_SET_VERSION, mode, provenance: inputProvenance(input), weather, coastal, aviation }
}
