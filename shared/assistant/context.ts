import { findRegion, type RegionConfig } from '../regions.ts'
import { SOURCES } from '../sources/catalog.ts'
import { ASSESSED_EVENTS, CONSIDERATIONS, LIMITATIONS, RULE_LEVELS, RULE_TABLE } from '../intelligence/rules.ts'
import { alertTiming } from '../freshness.ts'
import { contentId } from '../intelligence/hash.ts'
import { supportedExplanations } from './contract.ts'
import type { AssessmentDomain } from '../intelligence/types.ts'

// Bounded, allowlisted model context built from a read-only intelligence
// snapshot. Only structured values that pass validation are copied: no free
// text from upstream sources (alert headlines or descriptions, raw METARs, HTML,
// URLs) can reach the model. Every element gets a short identifier that the
// model may reference and the validator can check.

export const DOMAINS: readonly AssessmentDomain[] = ['weather', 'coastal', 'aviation']
const LEVELS = ['unknown', 'low', 'elevated', 'high'] as const
const MODES = ['current', 'forecast', 'demonstration', 'hypothetical'] as const
const PROVENANCES = ['live', 'demonstration', 'mixed', 'empty'] as const
const COMPLETENESS = ['complete', 'partial', 'insufficient'] as const
const KINDS = ['official-advisory', 'official-forecast', 'official-observation', 'derived'] as const
const REASONS = ['unavailable', 'stale', 'invalid', 'no-timestamp', 'not-evaluated'] as const
const RULE_ID = /^[ACGW]-[A-Z]{2,8}$/
const MAX_EVIDENCE = 24
const MAX_MISSING = 20
/** Hard cap on the serialised context sent to the model. */
export const MAX_CONTEXT_CHARS = 14_000

type Level = (typeof LEVELS)[number]

export type ContextFact =
  | { type: 'alert'; event: string; zones: string[]; onset: string | null; until: string | null }
  | { type: 'cone'; storm: string; classification: string; advisory: string | null }
  | { type: 'airport'; icao: string; category: 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | null }
  | { type: 'tide'; stationId: string; stationName: string; observedFt: number; predictedFt: number; residualFt: number; preliminary: boolean }

export interface ContextEvidence {
  id: string
  domain: AssessmentDomain
  kind: (typeof KINDS)[number]
  /** Source attribution taken from TITAN's own catalog, never from the snapshot. */
  source: string
  fact: ContextFact
  productTime: string | null
  retrievedAt: string | null
  provenance: 'live' | 'cached' | 'demonstration'
  /** Rule that cited this evidence, if any (context-only evidence has none). */
  ruleId: string | null
  ruleLevel: Level | null
  basis: 'current' | 'forecast' | 'context'
}

export interface ContextItem {
  id: string
  domain: AssessmentDomain
  text: string
}

export interface ContextLimitation extends ContextItem {
  /** Must be selected whenever its domain is selected. */
  mandatory: boolean
}

export interface ContextMissing {
  id: string
  domain: AssessmentDomain
  input: string
  reason: (typeof REASONS)[number]
}

export interface ContextDomain {
  level: Level
  mode: (typeof MODES)[number]
  completeness: (typeof COMPLETENESS)[number]
  ruleIds: string[]
  evidenceIds: string[]
  considerationIds: string[]
  limitationIds: string[]
  missingIds: string[]
  airports?: { icao: string; level: Level }[]
  /** Explanation categories the snapshot supports for this domain (a hint for the model, re-validated anyway). */
  supportedExplanations?: string[]
}

export interface AssistantContext {
  snapshotId: string
  region: { id: string; name: string }
  evaluatedAt: string
  ruleSetVersion: string
  mode: (typeof MODES)[number]
  provenance: (typeof PROVENANCES)[number]
  domains: Record<AssessmentDomain, ContextDomain>
  evidence: ContextEvidence[]
  considerations: ContextItem[]
  limitations: ContextLimitation[]
  missing: ContextMissing[]
}

export type ContextResult = { ok: true; context: AssistantContext } | { ok: false; reason: string }

// --- validation helpers -------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)
function iso(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}
const num = (v: unknown, lim: number): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v * 1000) / 1000 : null)
/**
 * Short labels from the snapshot are reduced to the shapes NHC actually uses, so they cannot carry phrases or
 * instructions into the briefing: a storm name is one capitalised word ("Hanna", "Nine"), a classification is a
 * known NHC code and an advisory is a number with an optional letter ("12A"). Anything else becomes a generic label.
 */
const NHC_CLASSIFICATIONS = ['TD', 'TS', 'HU', 'MH', 'STD', 'STS', 'PTC', 'TC', 'LO', 'EX', 'DB', 'WV'] as const
const stormName = (v: unknown): string | null => (typeof v === 'string' && /^[A-Z][a-z]{1,14}$/.test(v) ? v : null)
const classification = (v: unknown): string | null => (oneOf(NHC_CLASSIFICATIONS, v) ? v : null)
const advisoryNumber = (v: unknown): string | null => (typeof v === 'string' && /^\d{1,3}[A-Z]?$/.test(v) ? v : null)

const SOURCE_BY_ID: Record<string, string> = Object.fromEntries(Object.values(SOURCES).map((s) => [s.id, s.attribution]))
const APPROVED_CONSIDERATIONS = new Set(Object.values(CONSIDERATIONS).flat())

/**
 * Missing-input labels are produced by the engine from a few templates. Only
 * those shapes, with values from TITAN's own configuration and allowlists, are
 * passed on. Anything else (for example an upstream id carrying text) becomes
 * a generic label.
 */
function missingLabel(raw: unknown, region: RegionConfig): string {
  if (typeof raw !== 'string') return 'An input'
  const fixed = ['NWS alert list', 'NHC active storm list', 'CO-OPS water levels']
  if (fixed.includes(raw)) return raw
  const metar = /^(K[A-Z]{3}) METAR$/.exec(raw)
  if (metar && region.airports.some((a) => a.icao === metar[1])) return raw
  const tide = /^Tide station (.{1,40})$/.exec(raw)
  if (tide && region.waterStations.some((w) => w.name === tide[1])) return raw
  const cone = /^NHC forecast cone for (.{1,40})$/.exec(raw)
  if (cone) return `NHC forecast cone for ${stormName(cone[1]) ?? 'an active system'}`
  const alert = /^NWS (.{1,60}) \(/.exec(raw)
  if (alert && oneOf(ASSESSED_EVENTS, alert[1])) return `NWS ${alert[1]} alert timing`
  return 'An input'
}

function fact(raw: unknown, region: RegionConfig): ContextFact | null {
  if (!isObj(raw)) return null
  switch (raw.type) {
    case 'alert': {
      if (!oneOf(ASSESSED_EVENTS, raw.event) || !Array.isArray(raw.zones)) return null
      const zones = raw.zones.filter((z): z is string => oneOf(region.alertUgc, z))
      return zones.length ? { type: 'alert', event: raw.event, zones, onset: iso(raw.onset), until: iso(raw.until) } : null
    }
    case 'cone':
      return { type: 'cone', storm: stormName(raw.stormName) ?? 'Unnamed system', classification: classification(raw.classification) ?? 'n/a', advisory: advisoryNumber(raw.advisory) }
    case 'airport': {
      const ap = region.airports.find((a) => a.icao === raw.icao)
      if (!ap) return null
      return { type: 'airport', icao: ap.icao, category: oneOf(['VFR', 'MVFR', 'IFR', 'LIFR'] as const, raw.category) ? raw.category : null }
    }
    case 'tide': {
      const st = region.waterStations.find((w) => w.id === raw.stationId)
      const o = num(raw.observedFt, 50)
      const p = num(raw.predictedFt, 50)
      const r = num(raw.residualFt, 50)
      if (!st || o === null || p === null || r === null) return null
      return { type: 'tide', stationId: st.id, stationName: st.name, observedFt: o, predictedFt: p, residualFt: r, preliminary: raw.preliminary === true }
    }
    default:
      return null
  }
}

/**
 * Build the model context from a snapshot (the JSON of IntelligenceSnapshot).
 * Refuses hypothetical, mixed-provenance and malformed snapshots. Anything not
 * explicitly allowlisted is dropped.
 */
/** Clock tolerance for timestamps, and the age after which a snapshot is too old to brief. */
export const SNAPSHOT_LIMITS = { clockSkewMs: 10 * 60_000, maxAgeMs: 30 * 60_000, tideToleranceFt: 0.0015 } as const

const LEVEL_RANK = { unknown: 0, low: 1, elevated: 2, high: 3 } as const

/**
 * One evidence item against the canonical rule table: the rule belongs to this domain, the fact is the kind of
 * evidence the rule uses, an alert's event supports the rule, its timing matches the basis (current means in
 * effect at the evaluation time, forecast means taking effect later), and an airport's category supports the rule.
 */
function evidenceMatchesRule(e: Record<string, unknown>, rule: Record<string, unknown>, domain: AssessmentDomain, evalMs: number): boolean {
  const spec = RULE_TABLE[rule.ruleId as string]
  const f = isObj(e.fact) ? e.fact : null
  if (!spec || !f || spec.domain !== domain || f.type !== spec.evidence) return false
  if (rule.basis !== 'current' && rule.basis !== 'forecast') return false
  if (spec.evidence === 'alert') {
    if (typeof f.event !== 'string' || !spec.events?.includes(f.event)) return false
    const timing = alertTiming({ onset: typeof f.onset === 'string' ? f.onset : null, ends: typeof f.until === 'string' ? f.until : null, expires: typeof f.until === 'string' ? f.until : null }, evalMs)
    return timing === (rule.basis === 'current' ? 'active' : 'pending')
  }
  if (spec.evidence === 'cone') return rule.basis === 'forecast'
  return f.category === spec.category && rule.basis === 'current'
}

/** A tide comparison must name a configured station and its difference must equal observed minus predicted. */
function tideConsistent(f: Record<string, unknown>, region: RegionConfig): boolean {
  if (!region.waterStations.some((w) => w.id === f.stationId)) return false
  const [o, p, r] = [f.observedFt, f.predictedFt, f.residualFt]
  if (typeof o !== 'number' || typeof p !== 'number' || typeof r !== 'number') return true // incomplete readings are dropped later, never shown
  return Math.abs(r - (o - p)) <= SNAPSHOT_LIMITS.tideToleranceFt + 1e-9
}

/**
 * Internal consistency of a snapshot. The backend cannot verify that the facts
 * came from NOAA (it does not re-fetch or re-evaluate them), but it can refuse a
 * snapshot that contradicts itself or TITAN's rule table. A fabricated snapshot
 * that is consistent with both still passes. Returns a reason, or null.
 */
function inconsistency(snapshot: Record<string, unknown>, evaluatedAt: string, now: number | undefined, region: RegionConfig): 'inconsistent-snapshot' | 'stale-snapshot' | 'mixed-provenance' | null {
  const evalMs = Date.parse(evaluatedAt)
  if (now !== undefined) {
    if (evalMs > now + SNAPSHOT_LIMITS.clockSkewMs) return 'inconsistent-snapshot'
    if (evalMs < now - SNAPSHOT_LIMITS.maxAgeMs) return 'stale-snapshot'
  }
  const domains = snapshot.domains as Record<string, Record<string, unknown>>
  let liveItems = 0
  let demoItems = 0
  for (const d of DOMAINS) {
    const b = domains[d]
    const ids = Array.isArray(b.triggeredRuleIds) ? b.triggeredRuleIds : []
    if (ids.some((r) => typeof r !== 'string' || !(r in RULE_LEVELS))) return 'inconsistent-snapshot'
    const raised: number[] = []
    for (const list of [b.evidence, b.context]) {
      for (const e of Array.isArray(list) ? list : []) {
        if (!isObj(e)) continue
        if (e.origin === 'upstream') liveItems++
        else demoItems++
        for (const t of [e.productTime, e.retrievedAt]) {
          const ms = typeof t === 'string' ? Date.parse(t) : NaN
          if (Number.isFinite(ms) && ms > evalMs + SNAPSHOT_LIMITS.clockSkewMs) return 'inconsistent-snapshot'
        }
        if (list !== b.evidence) {
          if (isObj(e.fact) && e.fact.type === 'tide' && !tideConsistent(e.fact, region)) return 'inconsistent-snapshot'
          continue
        }
        const rule = isObj(e.rule) ? e.rule : null
        if (!rule || typeof rule.ruleId !== 'string' || !(rule.ruleId in RULE_LEVELS) || RULE_LEVELS[rule.ruleId] !== rule.level || !ids.includes(rule.ruleId)) return 'inconsistent-snapshot'
        if (!evidenceMatchesRule(e, rule, d, evalMs)) return 'inconsistent-snapshot'
        if (rule.level !== 'low') raised.push(LEVEL_RANK[rule.level as 'elevated' | 'high'])
      }
    }
    // The level must be the highest raised rule level, and Low or Unknown only when no rule above Low fired.
    const top = raised.length ? Math.max(...raised) : 0
    const level = LEVEL_RANK[b.level as Level]
    if (level >= LEVEL_RANK.elevated ? level !== top : top !== 0) return 'inconsistent-snapshot'
    if (snapshot.provenance === 'live' && b.mode === 'demonstration') return 'mixed-provenance'
  }
  if (snapshot.provenance === 'live' && demoItems > 0) return 'mixed-provenance'
  if (snapshot.provenance === 'demonstration' && liveItems > 0) return 'mixed-provenance'
  if (snapshot.mode === 'demonstration' && snapshot.provenance === 'live') return 'mixed-provenance'
  return null
}

export function buildContext(snapshot: unknown, opts: { now?: number } = {}): ContextResult {
  if (!isObj(snapshot) || snapshot.readApiVersion !== 1) return { ok: false, reason: 'invalid-snapshot' }
  const region = typeof snapshot.regionId === 'string' ? findRegion(snapshot.regionId) : undefined
  if (!region) return { ok: false, reason: 'invalid-snapshot' }
  if (!oneOf(MODES, snapshot.mode) || !oneOf(PROVENANCES, snapshot.provenance)) return { ok: false, reason: 'invalid-snapshot' }
  if (snapshot.mode === 'hypothetical') return { ok: false, reason: 'hypothetical-snapshot' }
  if (snapshot.provenance === 'mixed') return { ok: false, reason: 'mixed-provenance' }
  const evaluatedAt = iso(snapshot.evaluatedAt)
  const ruleSetVersion = typeof snapshot.ruleSetVersion === 'string' && /^TITAN-OI \d+\.\d+\.\d+$/.test(snapshot.ruleSetVersion) ? snapshot.ruleSetVersion : null
  if (!evaluatedAt || !ruleSetVersion || !isObj(snapshot.domains)) return { ok: false, reason: 'invalid-snapshot' }
  for (const d of DOMAINS) {
    const b = snapshot.domains[d]
    if (!isObj(b) || !oneOf(LEVELS, b.level) || !oneOf(MODES, b.mode) || !oneOf(COMPLETENESS, b.completeness)) return { ok: false, reason: 'invalid-snapshot' }
  }
  const bad = inconsistency(snapshot, evaluatedAt, opts.now, region)
  if (bad) return { ok: false, reason: bad }

  const evidence: ContextEvidence[] = []
  const considerations: ContextItem[] = []
  const limitations: ContextLimitation[] = []
  const missing: ContextMissing[] = []
  const domains = {} as Record<AssessmentDomain, ContextDomain>

  for (const d of DOMAINS) {
    const b = snapshot.domains[d]
    if (!isObj(b) || !oneOf(LEVELS, b.level) || !oneOf(MODES, b.mode) || !oneOf(COMPLETENESS, b.completeness)) return { ok: false, reason: 'invalid-snapshot' }
    const dom: ContextDomain = {
      level: b.level,
      mode: b.mode,
      completeness: b.completeness,
      ruleIds: (Array.isArray(b.triggeredRuleIds) ? b.triggeredRuleIds : []).filter((r): r is string => typeof r === 'string' && RULE_ID.test(r)).slice(0, 8),
      evidenceIds: [],
      considerationIds: [],
      limitationIds: [],
      missingIds: [],
    }
    if (d === 'aviation' && Array.isArray(b.airports)) {
      dom.airports = b.airports
        .filter((a): a is Record<string, unknown> => isObj(a) && region.airports.some((x) => x.icao === a.icao) && oneOf(LEVELS, a.level))
        .map((a) => ({ icao: a.icao as string, level: a.level as Level }))
    }
    const addEvidence = (list: unknown, basisFallback: 'context' | null) => {
      if (!Array.isArray(list)) return
      for (const e of list) {
        if (evidence.length >= MAX_EVIDENCE || !isObj(e) || !oneOf(KINDS, e.kind)) continue
        const f = fact(e.fact, region)
        const source = typeof e.sourceId === 'string' ? SOURCE_BY_ID[e.sourceId] : undefined
        if (!f || !source) continue
        const id = `E${evidence.length + 1}`
        const rule = isObj(e.rule) ? e.rule : null
        evidence.push({
          id,
          domain: d,
          kind: e.kind,
          source,
          fact: f,
          productTime: iso(e.productTime),
          retrievedAt: iso(e.retrievedAt),
          provenance: e.origin === 'upstream' ? (e.servedFrom === 'stale-cache' ? 'cached' : 'live') : 'demonstration',
          ruleId: rule && typeof rule.ruleId === 'string' && RULE_ID.test(rule.ruleId) ? rule.ruleId : null,
          ruleLevel: rule && oneOf(LEVELS, rule.level) ? rule.level : null,
          basis: basisFallback ?? (rule && rule.basis === 'forecast' ? 'forecast' : 'current'),
        })
        dom.evidenceIds.push(id)
      }
    }
    addEvidence(b.evidence, null)
    addEvidence(b.context, 'context')
    for (const c of Array.isArray(b.considerations) ? b.considerations : []) {
      if (typeof c === 'string' && APPROVED_CONSIDERATIONS.has(c) && !considerations.some((x) => x.text === c)) {
        const id = `C${considerations.length + 1}`
        considerations.push({ id, domain: d, text: c })
        dom.considerationIds.push(id)
      }
    }
    LIMITATIONS[d].forEach((text, i) => {
      // Approved limitations come from TITAN's rule table, not from the snapshot.
      const id = `L${limitations.length + 1}`
      limitations.push({ id, domain: d, text, mandatory: i === 0 })
      dom.limitationIds.push(id)
    })
    for (const m of Array.isArray(b.missing) ? b.missing : []) {
      if (missing.length >= MAX_MISSING || !isObj(m) || !oneOf(REASONS, m.reason)) continue
      const input = missingLabel(m.input, region)
      const id = `M${missing.length + 1}`
      missing.push({ id, domain: d, input, reason: m.reason })
      dom.missingIds.push(id)
    }
    domains[d] = dom
  }

  // Present evidence most important first (rule level, then current before forecast before context) and number it in that order.
  const rank = { high: 0, elevated: 1, low: 2, unknown: 3 } as const
  const basisRank = { current: 0, forecast: 1, context: 2 } as const
  const order = [...evidence].sort((a, b) => rank[a.ruleLevel ?? 'unknown'] - rank[b.ruleLevel ?? 'unknown'] || basisRank[a.basis] - basisRank[b.basis])
  const renumber = new Map(order.map((e, i) => [e.id, `E${i + 1}`]))
  const sorted = order.map((e) => ({ ...e, id: renumber.get(e.id)! }))
  for (const d of DOMAINS) domains[d].evidenceIds = domains[d].evidenceIds.map((id) => renumber.get(id)!).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))

  const base = { region: { id: region.id, name: region.name }, evaluatedAt, ruleSetVersion, mode: snapshot.mode, provenance: snapshot.provenance, domains, evidence: sorted, considerations, limitations, missing }
  const context: AssistantContext = { snapshotId: snapshotIdOf(snapshot), ...base }
  for (const d of DOMAINS) context.domains[d].supportedExplanations = [...supportedExplanations(context, [d])]
  if (JSON.stringify(modelView(context)).length > MAX_CONTEXT_CHARS) return { ok: false, reason: 'context-too-large' }
  return { ok: true, context }
}

/** Identifier of a snapshot's content ignoring evaluation times: changes only when the data or levels change. */
export function snapshotDataId(snapshot: unknown): string {
  const strip = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'evaluatedAt').map(([k, x]) => [k, strip(x)])) : v
  return contentId(strip(snapshot))
}

/** Identifier of a snapshot: the browser and the backend compute the same value. */
export function snapshotIdOf(snapshot: unknown): string {
  return contentId(snapshot)
}

/** The exact, compact view given to the model (no limitation texts needed beyond ids and short labels). */
export function modelView(c: AssistantContext) {
  return {
    snapshotId: c.snapshotId,
    region: c.region.name,
    evaluatedAt: c.evaluatedAt,
    mode: c.mode,
    domains: c.domains,
    evidence: c.evidence.map((e) => ({ id: e.id, domain: e.domain, kind: e.kind, rule: e.ruleId, level: e.ruleLevel, basis: e.basis, provenance: e.provenance, productTime: e.productTime, fact: e.fact })),
    considerations: c.considerations,
    limitations: c.limitations.map((l) => ({ id: l.id, domain: l.domain, mandatory: l.mandatory, text: l.text })),
    missing: c.missing,
  }
}
