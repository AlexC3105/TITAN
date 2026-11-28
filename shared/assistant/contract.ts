import type { AssessmentDomain } from '../intelligence/types.ts'
import { DOMAINS, type AssistantContext } from './context.ts'

// Request and response contract of the briefing assistant. The model never
// writes prose, numbers, ratings or links: it only selects identifiers and
// explanation categories, which are validated here and rendered
// deterministically elsewhere.

export const REQUEST_TYPES = ['summarize-region', 'explain-domain', 'key-evidence', 'prioritize-considerations', 'explain-gaps'] as const
export type RequestType = (typeof REQUEST_TYPES)[number]

export interface BriefingRequest {
  type: RequestType
  /** Required for explain-domain, optional for key-evidence. */
  domain?: AssessmentDomain
}

/** Fixed explanation categories. Each has a deterministic template and a support condition. */
export const EXPLANATIONS = [
  'warning-in-effect',
  'watch-or-advisory-in-effect',
  'alert-taking-effect-later',
  'forecast-cone-exposure',
  'airport-ifr-or-lifr',
  'airport-mvfr',
  'all-airports-vfr',
  'no-assessed-hazards',
  'tide-residual-context',
  'data-incomplete',
  'assessment-unknown',
  'demonstration-data',
] as const
export type Explanation = (typeof EXPLANATIONS)[number]

export interface Selection {
  requestType: RequestType
  snapshotId: string
  domains: AssessmentDomain[]
  evidenceIds: string[]
  considerationIds: string[]
  limitationIds: string[]
  explanations: Explanation[]
}

export const MAX_SELECTED = { domains: 3, evidenceIds: 8, considerationIds: 6, limitationIds: 9, explanations: 6 } as const
const KEYS = ['requestType', 'snapshotId', 'domains', 'evidenceIds', 'considerationIds', 'limitationIds', 'explanations'] as const

export function validateRequest(raw: unknown): { ok: true; request: BriefingRequest } | { ok: false; reason: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'invalid-request' }
  const o = raw as Record<string, unknown>
  if (Object.keys(o).some((k) => k !== 'type' && k !== 'domain')) return { ok: false, reason: 'unexpected-request-fields' }
  if (!(REQUEST_TYPES as readonly unknown[]).includes(o.type)) return { ok: false, reason: 'unsupported-request' }
  if (o.domain !== undefined && !(DOMAINS as readonly unknown[]).includes(o.domain)) return { ok: false, reason: 'unsupported-domain' }
  if (o.type === 'explain-domain' && o.domain === undefined) return { ok: false, reason: 'domain-required' }
  return { ok: true, request: { type: o.type as RequestType, ...(o.domain ? { domain: o.domain as AssessmentDomain } : {}) } }
}

/** JSON schema for Ollama structured output. Identifier enums come from the context, so valid ids are the only options. */
export function responseSchema(c: AssistantContext, request: BriefingRequest): Record<string, unknown> {
  const idEnum = (ids: string[]) => (ids.length ? { type: 'string', enum: ids } : { type: 'string', enum: ['__none__'] })
  return {
    type: 'object',
    additionalProperties: false,
    required: [...KEYS],
    properties: {
      requestType: { type: 'string', enum: [request.type] },
      snapshotId: { type: 'string', enum: [c.snapshotId] },
      domains: { type: 'array', items: { type: 'string', enum: requiredDomains(request) ?? [...DOMAINS] }, minItems: 1, maxItems: MAX_SELECTED.domains, uniqueItems: true },
      evidenceIds: { type: 'array', items: idEnum(c.evidence.map((e) => e.id)), maxItems: MAX_SELECTED.evidenceIds, uniqueItems: true },
      considerationIds: { type: 'array', items: idEnum(c.considerations.map((x) => x.id)), maxItems: MAX_SELECTED.considerationIds, uniqueItems: true },
      limitationIds: { type: 'array', items: idEnum(c.limitations.map((x) => x.id)), maxItems: MAX_SELECTED.limitationIds, uniqueItems: true },
      // Only categories the snapshot supports for the domains this request may cover (still re-validated per selection).
      explanations: { type: 'array', items: { type: 'string', enum: [...supportedExplanations(c, requiredDomains(request) ?? DOMAINS)] }, minItems: 1, maxItems: MAX_SELECTED.explanations, uniqueItems: true },
    },
  }
}

/** Which explanation categories the snapshot supports for the selected domains. */
export function supportedExplanations(c: AssistantContext, domains: readonly AssessmentDomain[]): Set<Explanation> {
  const out = new Set<Explanation>()
  const ev = c.evidence.filter((e) => domains.includes(e.domain))
  const alertsFor = (level: string, basis: string) => ev.some((e) => e.fact.type === 'alert' && e.ruleLevel === level && e.basis === basis)
  if (alertsFor('high', 'current')) out.add('warning-in-effect')
  if (alertsFor('elevated', 'current')) out.add('watch-or-advisory-in-effect')
  if (ev.some((e) => e.fact.type === 'alert' && e.basis === 'forecast')) out.add('alert-taking-effect-later')
  if (ev.some((e) => e.fact.type === 'cone')) out.add('forecast-cone-exposure')
  if (ev.some((e) => e.fact.type === 'airport' && (e.fact.category === 'IFR' || e.fact.category === 'LIFR'))) out.add('airport-ifr-or-lifr')
  if (ev.some((e) => e.fact.type === 'airport' && e.fact.category === 'MVFR')) out.add('airport-mvfr')
  if (domains.includes('aviation') && c.domains.aviation.level === 'low') out.add('all-airports-vfr')
  if (domains.some((d) => c.domains[d].level === 'low')) out.add('no-assessed-hazards')
  if (ev.some((e) => e.fact.type === 'tide')) out.add('tide-residual-context')
  if (domains.some((d) => c.domains[d].completeness !== 'complete')) out.add('data-incomplete')
  if (domains.some((d) => c.domains[d].level === 'unknown')) out.add('assessment-unknown')
  if (c.mode === 'demonstration') out.add('demonstration-data')
  return out
}

/**
 * Statements TITAN always shows for the chosen domains, whatever the model
 * selects: what explains each level, data gaps, and demonstration mode.
 */
export function requiredExplanations(c: AssistantContext, domains: readonly AssessmentDomain[]): Explanation[] {
  const out: Explanation[] = []
  const push = (x: Explanation) => out.includes(x) || out.push(x)
  if (c.mode === 'demonstration') push('demonstration-data')
  for (const d of domains) {
    const s = supportedExplanations(c, [d])
    const level = c.domains[d].level
    if (level === 'unknown') push('assessment-unknown')
    else if (level === 'low') push(d === 'aviation' && s.has('all-airports-vfr') ? 'all-airports-vfr' : 'no-assessed-hazards')
    else for (const x of ['warning-in-effect', 'watch-or-advisory-in-effect', 'alert-taking-effect-later', 'forecast-cone-exposure', 'airport-ifr-or-lifr', 'airport-mvfr'] as const) if (s.has(x)) push(x)
    if (c.domains[d].completeness !== 'complete') push('data-incomplete')
  }
  return out
}

export function requiredDomains(request: BriefingRequest): AssessmentDomain[] | null {
  if (request.type === 'explain-domain') return [request.domain as AssessmentDomain]
  if (request.type === 'key-evidence' && request.domain) return [request.domain]
  return null
}

export type ValidationResult = { ok: true; selection: Selection; addedExplanations: Explanation[] } | { ok: false; reasons: string[] }

/**
 * Independent validation of a model response against the context and request.
 * Does not trust the JSON schema: every rule is re-checked here.
 */
export function validateSelection(raw: unknown, c: AssistantContext, request: BriefingRequest): ValidationResult {
  const reasons: string[] = []
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reasons: ['not-an-object'] }
  const o = raw as Record<string, unknown>
  const extra = Object.keys(o).filter((k) => !(KEYS as readonly string[]).includes(k))
  if (extra.length) reasons.push(`unauthorized-fields:${extra.join(',')}`)
  for (const k of KEYS.slice(2)) if (!Array.isArray(o[k]) || !(o[k] as unknown[]).every((x) => typeof x === 'string')) reasons.push(`invalid-${k}`)
  if (o.requestType !== request.type) reasons.push('request-type-mismatch')
  if (o.snapshotId !== c.snapshotId) reasons.push('snapshot-mismatch')
  if (reasons.length) return { ok: false, reasons }
  // Exact repeats of an already selected value are removed (order of first occurrence kept). They add nothing and
  // carry no content. Every other check below applies to the de-duplicated selection.
  const uniq = (a: unknown[]) => [...new Set(a as string[])]
  const sel = {
    requestType: o.requestType,
    snapshotId: o.snapshotId,
    domains: uniq(o.domains as unknown[]),
    evidenceIds: uniq(o.evidenceIds as unknown[]),
    considerationIds: uniq(o.considerationIds as unknown[]),
    limitationIds: uniq(o.limitationIds as unknown[]),
    explanations: uniq(o.explanations as unknown[]),
  } as Selection
  for (const k of ['domains', 'evidenceIds', 'considerationIds', 'limitationIds', 'explanations'] as const) {
    if ((o[k] as unknown[]).length > MAX_SELECTED[k] * 2 || sel[k].length > MAX_SELECTED[k]) reasons.push(`too-many-${k}`)
  }
  if (sel.domains.length === 0 || sel.domains.some((d) => !(DOMAINS as readonly string[]).includes(d))) reasons.push('invalid-domains')
  const req = requiredDomains(request)
  if (req && (sel.domains.length !== req.length || sel.domains.some((d) => !req.includes(d)))) reasons.push('domain-not-requested')
  // Stop here on any structural problem: everything below reads domain-specific context and assumes valid domains.
  if (reasons.length) return { ok: false, reasons }
  const ev = new Map(c.evidence.map((e) => [e.id, e]))
  for (const id of sel.evidenceIds) {
    const e = ev.get(id)
    if (!e) reasons.push(`unknown-evidence:${id}`)
    else if (!sel.domains.includes(e.domain)) reasons.push(`evidence-outside-domains:${id}`)
  }
  const cons = new Map(c.considerations.map((x) => [x.id, x]))
  for (const id of sel.considerationIds) {
    const x = cons.get(id)
    if (!x) reasons.push(`unknown-consideration:${id}`)
    else if (!sel.domains.includes(x.domain)) reasons.push(`consideration-outside-domains:${id}`)
  }
  const lims = new Map(c.limitations.map((x) => [x.id, x]))
  for (const id of sel.limitationIds) if (!lims.has(id)) reasons.push(`unknown-limitation:${id}`)
  for (const l of c.limitations) if (l.mandatory && sel.domains.includes(l.domain) && !sel.limitationIds.includes(l.id)) reasons.push(`missing-mandatory-limitation:${l.id}`)
  const supported = supportedExplanations(c, sel.domains)
  for (const x of sel.explanations) {
    if (!(EXPLANATIONS as readonly string[]).includes(x)) reasons.push(`unknown-explanation:${x}`)
    else if (!supported.has(x)) reasons.push(`unsupported-explanation:${x}`)
  }
  if (sel.explanations.length === 0) reasons.push('no-explanations')
  if (request.type === 'prioritize-considerations' && sel.considerationIds.length === 0 && c.considerations.some((x) => sel.domains.includes(x.domain))) reasons.push('no-considerations-prioritized')
  if (reasons.length) return { ok: false, reasons }
  // Required statements the model left out are added by TITAN's rules (and labelled as such when shown).
  const addedExplanations = requiredExplanations(c, sel.domains).filter((x) => !sel.explanations.includes(x))
  return { ok: true, selection: { ...sel, explanations: [...sel.explanations, ...addedExplanations] }, addedExplanations }
}
