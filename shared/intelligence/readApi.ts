import type { Assessment, AssessmentDomain, AssessmentSet, Evidence, MissingInput, RuleHit } from './types.ts'

/** Evidence plus the rule that cited it, so a reader never has to infer the link. */
export type CitedEvidence = Evidence & { rule: Pick<RuleHit, 'ruleId' | 'level' | 'basis'> }

// Read-only interface used by the optional local AI assistant.
//
// The assistant may only read what the deterministic engine produced. It
// receives deep-frozen copies, so it cannot change assessments, levels or
// evidence, and it is given no functions that fetch data, run tools or write
// state. Hypothetical scenario results are never mixed into it.

export const READ_API_VERSION = 1

/** One domain as the assistant sees it: level, why, and what it rests on. */
export interface AssessmentBrief {
  domain: AssessmentDomain
  level: Assessment['level']
  mode: Assessment['mode']
  ruleSetVersion: string
  evaluatedAt: string
  rationale: string
  triggeredRuleIds: string[]
  evidence: CitedEvidence[]
  context: Evidence[]
  completeness: Assessment['completeness']['status']
  missing: MissingInput[]
  limitations: string[]
  considerations: string[]
  airports?: { icao: string; level: Assessment['level']; rationale: string }[]
}

export interface IntelligenceSnapshot {
  readApiVersion: number
  regionId: string
  evaluatedAt: string
  ruleSetVersion: string
  /** 'demonstration' when the app shows recorded samples. The assistant must say so. */
  mode: AssessmentSet['mode']
  /** live, demonstration, empty or mixed. A mixed snapshot (mode transition) must not be interpreted. */
  provenance: AssessmentSet['provenance']
  domains: Record<AssessmentDomain, AssessmentBrief>
}

/** The complete, closed set of operations the assistant may call. All are read-only. */
export interface IntelligenceReadApi {
  getSnapshot(): IntelligenceSnapshot
  getAssessment(domain: AssessmentDomain): AssessmentBrief
  getEvidence(domain: AssessmentDomain): readonly Evidence[]
  getMissingInputs(): readonly MissingInput[]
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v)
  }
  return value
}

function brief(a: Assessment): AssessmentBrief {
  return {
    domain: a.domain,
    level: a.level,
    mode: a.mode,
    ruleSetVersion: a.ruleSetVersion,
    evaluatedAt: a.evaluatedAt,
    rationale: a.rationale,
    triggeredRuleIds: [...new Set(a.triggeredRules.map((r) => r.ruleId))],
    evidence: a.triggeredRules.flatMap((r) => r.evidence.map((e) => ({ ...e, rule: { ruleId: r.ruleId, level: r.level, basis: r.basis } }))),
    context: a.context,
    completeness: a.completeness.status,
    missing: a.completeness.missing,
    limitations: a.limitations,
    considerations: a.considerations,
    ...(a.children ? { airports: a.children.map((c) => ({ icao: c.scope.airportIcao ?? '', level: c.level, rationale: c.rationale })) } : {}),
  }
}

/** Build a frozen snapshot from a current (never hypothetical) assessment set. */
export function toSnapshot(set: AssessmentSet): IntelligenceSnapshot {
  if (set.mode === 'hypothetical') throw new Error('Hypothetical results are not exposed to the assistant.')
  const copy: AssessmentSet = structuredClone(set)
  return deepFreeze({
    readApiVersion: READ_API_VERSION,
    regionId: copy.regionId,
    evaluatedAt: copy.evaluatedAt,
    ruleSetVersion: copy.ruleSetVersion,
    mode: copy.mode,
    provenance: copy.provenance,
    domains: { weather: brief(copy.weather), coastal: brief(copy.coastal), aviation: brief(copy.aviation) },
  })
}

/** Read-only API over whatever the app currently holds. `current` is called on every read. */
export function createReadApi(current: () => AssessmentSet): IntelligenceReadApi {
  const snap = () => toSnapshot(current())
  return {
    getSnapshot: snap,
    getAssessment: (d) => snap().domains[d],
    getEvidence: (d) => snap().domains[d].evidence,
    getMissingInputs: () => {
      const s = snap()
      return deepFreeze([...s.domains.weather.missing, ...s.domains.coastal.missing, ...s.domains.aviation.missing])
    },
  }
}
