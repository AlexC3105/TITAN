import type { AssessmentDomain } from '../intelligence/types.ts'
import { DOMAINS, type AssistantContext, type ContextEvidence } from './context.ts'
import { EXPLANATIONS, MAX_SELECTED, requiredDomains, requiredExplanations, supportedExplanations, type BriefingRequest, type Explanation, type Selection } from './contract.ts'

// Deterministic rendering. Every sentence comes from a fixed template filled
// with values from the validated snapshot context. Nothing the model wrote is
// displayed: it only chose which identifiers and categories to show, and in
// what order.

const DOMAIN_NAME: Record<AssessmentDomain, string> = { weather: 'Regional weather', coastal: 'Coastal', aviation: 'Aviation weather' }
const LEVEL_NAME = { unknown: 'Unknown', low: 'Low', elevated: 'Elevated', high: 'High' } as const
const RANK = { high: 0, elevated: 1, low: 2, unknown: 3 } as const
const BASIS_RANK = { current: 0, forecast: 1, context: 2 } as const

export interface BriefingStatement {
  category: Explanation
  text: string
  evidenceIds: string[]
  /** True when TITAN's rules added this statement because the model selection left it out. */
  addedByRules?: boolean
}

export interface BriefingEvidence {
  id: string
  label: string
  source: string
  kind: ContextEvidence['kind']
  productTime: string | null
  retrievedAt: string | null
  provenance: ContextEvidence['provenance']
}

export interface BriefingView {
  /** model: model-assisted selection that passed validation. fallback: deterministic selection. */
  source: 'model' | 'fallback'
  /** Why the fallback was used (unavailable, timeout, rejected, ...). Never the raw model output. */
  fallbackReason?: string
  model?: string
  requestType: BriefingRequest['type']
  snapshotId: string
  evaluatedAt: string
  ruleSetVersion: string
  mode: AssistantContext['mode']
  provenance: AssistantContext['provenance']
  /** Shown on every demonstration briefing. */
  demonstrationNotice: string | null
  domains: { domain: AssessmentDomain; name: string; level: string; mode: string; completeness: string }[]
  statements: BriefingStatement[]
  evidence: BriefingEvidence[]
  considerations: string[]
  limitations: string[]
}

function list(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

const feet = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(3)} ft`

export function evidenceLabel(e: ContextEvidence): string {
  const f = e.fact
  switch (f.type) {
    case 'alert':
      return `${f.event} for ${list(f.zones)}`
    case 'cone':
      return `NHC forecast cone, ${f.classification} ${f.storm}${f.advisory ? `, advisory ${f.advisory}` : ''}`
    case 'airport':
      return `${f.icao} flight category ${f.category ?? 'not reported'}`
    case 'tide':
      return `${f.stationName} tide station, difference from predicted tide ${feet(f.residualFt)}`
  }
}

/** Evidence ranked by rule level, then current before forecast before context. */
function ranked(c: AssistantContext, domains: readonly AssessmentDomain[]): ContextEvidence[] {
  return c.evidence
    .filter((e) => domains.includes(e.domain))
    .sort((a, b) => RANK[a.ruleLevel ?? 'unknown'] - RANK[b.ruleLevel ?? 'unknown'] || BASIS_RANK[a.basis] - BASIS_RANK[b.basis])
}

/** The deterministic selection used when no valid model selection is available. */
export function fallbackSelection(c: AssistantContext, request: BriefingRequest): Selection {
  const domains = requiredDomains(request) ?? [...DOMAINS]
  const supported = supportedExplanations(c, domains)
  const required = requiredExplanations(c, domains)
  const explanations = [...required, ...EXPLANATIONS.filter((x) => supported.has(x) && !required.includes(x))]
  const limit = request.type === 'key-evidence' ? MAX_SELECTED.evidenceIds : 5
  return {
    requestType: request.type,
    snapshotId: c.snapshotId,
    domains,
    evidenceIds: ranked(c, domains).slice(0, limit).map((e) => e.id),
    considerationIds: c.considerations.filter((x) => domains.includes(x.domain)).slice(0, MAX_SELECTED.considerationIds).map((x) => x.id),
    limitationIds: c.limitations.filter((l) => l.mandatory && domains.includes(l.domain)).map((l) => l.id),
    explanations: [...required, ...explanations.slice(required.length).slice(0, Math.max(0, MAX_SELECTED.explanations - required.length))],
  }
}

function statementsFor(x: Explanation, c: AssistantContext, sel: Selection): BriefingStatement[] {
  const inDomains = c.evidence.filter((e) => sel.domains.includes(e.domain))
  const chosen = (pred: (e: ContextEvidence) => boolean) => {
    const picked = inDomains.filter((e) => sel.evidenceIds.includes(e.id) && pred(e))
    return picked.length ? picked : inDomains.filter(pred)
  }
  const one = (text: string, ids: string[] = []): BriefingStatement[] => [{ category: x, text, evidenceIds: ids }]
  switch (x) {
    case 'warning-in-effect':
    case 'watch-or-advisory-in-effect':
    case 'alert-taking-effect-later': {
      const level = x === 'warning-in-effect' ? 'high' : 'elevated'
      const basis = x === 'alert-taking-effect-later' ? 'forecast' : 'current'
      return chosen((e) => e.fact.type === 'alert' && e.basis === basis && (x === 'alert-taking-effect-later' || e.ruleLevel === level)).map((e) => {
        const f = e.fact as Extract<ContextEvidence['fact'], { type: 'alert' }>
        const text =
          x === 'alert-taking-effect-later'
            ? `Official NWS ${f.event} issued for ${list(f.zones)}, taking effect ${f.onset ?? 'at a later time'}. This is forecast exposure, not current conditions.`
            : `Official NWS ${f.event} in effect for ${list(f.zones)}${f.until ? ` until ${f.until}` : ''}.`
        return { category: x, text, evidenceIds: [e.id] }
      })
    }
    case 'forecast-cone-exposure':
      return chosen((e) => e.fact.type === 'cone').map((e) => {
        const f = e.fact as Extract<ContextEvidence['fact'], { type: 'cone' }>
        return {
          category: x,
          text: `The NHC 5-day forecast cone for ${f.classification} ${f.storm} intersects the region boundary box (an approximation of the four counties). This is forecast exposure, not a confirmed local impact.`,
          evidenceIds: [e.id],
        }
      })
    case 'airport-ifr-or-lifr':
    case 'airport-mvfr': {
      const cats = x === 'airport-mvfr' ? ['MVFR'] : ['IFR', 'LIFR']
      return chosen((e) => e.fact.type === 'airport' && cats.includes(e.fact.category ?? '')).map((e) => {
        const f = e.fact as Extract<ContextEvidence['fact'], { type: 'airport' }>
        return { category: x, text: `${f.icao} reports ${f.category} (official AWC flight category). TITAN does not infer delays, cancellations or closures.`, evidenceIds: [e.id] }
      })
    }
    case 'all-airports-vfr':
      return one('Every configured airport reports VFR in a current observation.')
    case 'no-assessed-hazards':
      // Low says what supports it. It claims that every input is current only when the assessment is complete.
      return sel.domains
        .filter((d) => c.domains[d].level === 'low')
        .map((d) => ({
          category: x,
          text:
            c.domains[d].completeness === 'complete'
              ? `${DOMAIN_NAME[d]} exposure is Low: no assessed rule above Low fired and every input is current.`
              : `${DOMAIN_NAME[d]} exposure is Low: no assessed rule above Low fired in the inputs that are current. Some inputs are missing or stale, so the assessment is incomplete.`,
          evidenceIds: [],
        }))
    case 'tide-residual-context':
      return chosen((e) => e.fact.type === 'tide').map((e) => {
        const f = e.fact as Extract<ContextEvidence['fact'], { type: 'tide' }>
        return {
          category: x,
          text: `${f.stationName}: observed ${f.observedFt.toFixed(3)} ft and predicted ${f.predictedFt.toFixed(3)} ft above MLLW, a difference of ${feet(f.residualFt)}${f.preliminary ? ' (preliminary)' : ''}. Context only, not a flood criterion.`,
          evidenceIds: [e.id],
        }
      })
    case 'data-incomplete':
      return sel.domains
        .filter((d) => c.domains[d].completeness !== 'complete')
        .map((d) => {
          const gaps = c.missing.filter((m) => m.domain === d).map((m) => `${m.input} (${m.reason.replaceAll('-', ' ')})`)
          return { category: x, text: `${DOMAIN_NAME[d]} data is ${c.domains[d].completeness}${gaps.length ? `: ${list(gaps.slice(0, 6))}` : ''}.`, evidenceIds: [] }
        })
    case 'assessment-unknown':
      return sel.domains.filter((d) => c.domains[d].level === 'unknown').map((d) => ({ category: x, text: `${DOMAIN_NAME[d]} exposure is Unknown because the available evidence cannot support an assessment. Unknown is not the same as Low.`, evidenceIds: [] }))
    case 'demonstration-data':
      return one('These are recorded demonstration samples, not current conditions.')
  }
}

/** Render a validated selection (model or fallback) into display text, using only snapshot values. */
export function renderBriefing(c: AssistantContext, sel: Selection, source: BriefingView['source'], extra: { model?: string; fallbackReason?: string; addedExplanations?: Explanation[] } = {}): BriefingView {
  const added = new Set(extra.addedExplanations ?? [])
  const ev = new Map(c.evidence.map((e) => [e.id, e]))
  return {
    source,
    ...(extra.fallbackReason ? { fallbackReason: extra.fallbackReason } : {}),
    ...(extra.model ? { model: extra.model } : {}),
    requestType: sel.requestType,
    snapshotId: c.snapshotId,
    evaluatedAt: c.evaluatedAt,
    ruleSetVersion: c.ruleSetVersion,
    mode: c.mode,
    provenance: c.provenance,
    demonstrationNotice: c.mode === 'demonstration' ? 'Demonstration mode: recorded samples, not current conditions.' : null,
    domains: sel.domains.map((d) => ({ domain: d, name: DOMAIN_NAME[d], level: LEVEL_NAME[c.domains[d].level], mode: c.domains[d].mode, completeness: c.domains[d].completeness })),
    statements: sel.explanations.flatMap((x) => statementsFor(x, c, sel).map((s) => (added.has(x) ? { ...s, addedByRules: true } : s))),
    evidence: sel.evidenceIds.map((id) => ev.get(id)!).map((e) => ({ id: e.id, label: evidenceLabel(e), source: e.source, kind: e.kind, productTime: e.productTime, retrievedAt: e.retrievedAt, provenance: e.provenance })),
    considerations: sel.considerationIds.map((id) => c.considerations.find((x) => x.id === id)!.text),
    limitations: sel.limitationIds.map((id) => c.limitations.find((x) => x.id === id)!.text),
  }
}
