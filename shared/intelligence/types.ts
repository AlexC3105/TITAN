import type { RegionConfig } from '../regions.ts'
import type {
  AirportObservation,
  AlertsPayload,
  DataOrigin,
  FeedEnvelope,
  ServedFrom,
  Storm,
  StormGeometry,
  WaterLevelReading,
} from '../types.ts'

// Contracts of the deterministic intelligence engine. Framework independent:
// used by the app, by tests and (later, read-only) by a local AI assistant.

export type AssessmentDomain = 'weather' | 'coastal' | 'aviation'
export type AssessmentLevel = 'unknown' | 'low' | 'elevated' | 'high'
export type AssessmentMode = 'current' | 'forecast' | 'demonstration' | 'hypothetical'

/** What kind of fact a piece of evidence is. Official products keep their original meaning. */
export type EvidenceKind = 'official-advisory' | 'official-forecast' | 'official-observation' | 'derived' | 'hypothetical'

/** Structured facts behind an evidence record, so consumers never parse display text. */
export type EvidenceFact =
  | { type: 'alert'; event: string; zones: string[]; onset: string | null; until: string | null }
  | { type: 'cone'; stormId: string; stormName: string; classification: string; advisory: string | null }
  | { type: 'airport'; icao: string; category: string | null }
  | { type: 'tide'; stationId: string; observedFt: number; predictedFt: number; residualFt: number; preliminary: boolean }

export interface Evidence {
  /** Structured facts (see EvidenceFact). */
  fact: EvidenceFact
  sourceId: string
  sourceName: string
  attribution: string
  kind: EvidenceKind
  /** Identifier within the source: alert id, storm id, ICAO code, station id. */
  ref: string
  label: string
  /** The product's own time (alert sent, NHC update, observation time), or null if not given. */
  productTime: string | null
  /** When TITAN retrieved it, or null for demonstration or hypothetical inputs. */
  retrievedAt: string | null
  servedFrom: ServedFrom | 'hypothetical'
  origin: DataOrigin | 'hypothetical'
  detail?: string
}

export interface RuleHit {
  ruleId: string
  level: Exclude<AssessmentLevel, 'unknown'>
  /** Whether this rule rests on current evidence or on an official forecast. */
  basis: 'current' | 'forecast'
  summary: string
  evidence: Evidence[]
}

export type MissingReason = 'unavailable' | 'stale' | 'invalid' | 'no-timestamp' | 'not-evaluated' | 'hypothetically-unavailable'

export interface MissingInput {
  input: string
  reason: MissingReason
  detail: string
}

export interface Completeness {
  status: 'complete' | 'partial' | 'insufficient'
  required: number
  usable: number
  missing: MissingInput[]
}

export interface AssessmentScope {
  regionId: string
  regionName: string
  kind: 'region' | 'airport'
  airportIcao?: string
  airportName?: string
}

export interface Assessment {
  domain: AssessmentDomain
  scope: AssessmentScope
  level: AssessmentLevel
  mode: AssessmentMode
  evaluatedAt: string
  ruleSetVersion: string
  triggeredRules: RuleHit[]
  /** Every source record the level rests on (union of the evidence of the triggered rules). */
  evidence: Evidence[]
  /** Contextual facts that inform but never change the level (for example tide residuals). */
  context: Evidence[]
  rationale: string
  completeness: Completeness
  limitations: string[]
  considerations: string[]
  /** Per-airport assessments for the aviation domain. */
  children?: Assessment[]
}

export interface AssessmentSet {
  regionId: string
  evaluatedAt: string
  ruleSetVersion: string
  mode: AssessmentMode
  /** Origin of the inputs: live, demonstration, empty, or mixed (a transition; never treated as either). */
  provenance: 'live' | 'demonstration' | 'mixed' | 'empty'
  weather: Assessment
  coastal: Assessment
  aviation: Assessment
}

/** Forecast cone of one active storm, as far as TITAN could retrieve it. */
export interface ConeInput {
  /** ok: geometry retrieved. no-product: NHC published none. unavailable: retrieval failed. */
  status: 'ok' | 'no-product' | 'unavailable'
  geometry: StormGeometry | null
}

/** Everything the engine evaluates. Built from the feed store, demonstration data or a scenario. */
export interface EvaluationInput {
  region: RegionConfig
  /** Evaluation time (ms). Passed in, never read from the clock, so results are repeatable. */
  now: number
  alerts: FeedEnvelope<AlertsPayload> | null
  storms: FeedEnvelope<Storm[]> | null
  cones: Readonly<Record<string, ConeInput>>
  airports: FeedEnvelope<AirportObservation[]> | null
  waterLevels: FeedEnvelope<WaterLevelReading[]> | null
  /** Inputs a scenario changed whose real baseline was missing: never usable to establish Low. */
  incompleteInputs?: readonly string[]
  /** Inputs a scenario made unavailable on purpose. */
  hypotheticallyUnavailable?: readonly string[]
}
